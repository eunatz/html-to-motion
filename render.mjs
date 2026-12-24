// Eunatz HTML to Video — render engine
// Captures an HTML animation frame-by-frame with headless Chrome virtual time,
// so CSS animations, requestAnimationFrame and timers advance deterministically.
import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/opt/meta-chromium/chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function scanHeadlessShell() {
  const roots = [
    path.join(os.homedir(), 'workspace/tools/remotion-threejs/node_modules/.remotion/chrome-headless-shell'),
    path.join(os.homedir(), '.cache/ms-playwright'),
    path.join(os.homedir(), '.cache/puppeteer'),
  ];
  for (const root of roots) {
    try {
      const stack = [root];
      while (stack.length) {
        const dir = stack.pop();
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) stack.push(full);
          else if (e.name === 'chrome-headless-shell' || e.name === 'headless_shell') return full;
        }
      }
    } catch { /* not installed there */ }
  }
  return null;
}

export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  return scanHeadlessShell() || CHROME_CANDIDATES.find(p => existsSync(p)) || null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        this.listeners.get(msg.method).forEach(fn => fn(msg.params));
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  once(method) {
    return new Promise(resolve => {
      const arr = this.listeners.get(method) || [];
      arr.push(p => resolve(p));
      this.listeners.set(method, arr);
    });
  }
}

async function launchChrome(width, height) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome/Chromium tidak ditemukan. Set CHROME_PATH.');
  const port = 9300 + Math.floor(Math.random() * 500);
  const userDir = path.join(os.tmpdir(), `ehtv-${Date.now()}-${port}`);
  await mkdir(userDir, { recursive: true });
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--force-device-scale-factor=1', `--window-size=${width},${height}`,
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
    } catch { await sleep(250); }
  }
  if (!wsUrl) { proc.kill(); throw new Error('Chrome headless gagal start'); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  return { proc, cdp: new CDP(ws), userDir };
}

/**
 * Render one HTML string to a video file.
 * opts: { html, width, height, fps, duration, transparent, format: 'mp4'|'mov'|'webm',
 *         outFile, onProgress(done,total) }
 */
export async function renderHtml(opts) {
  const { html, width, height, fps, duration, transparent, format, outFile, onProgress } = opts;
  const totalFrames = Math.max(1, Math.round(fps * duration));
  const frameDir = path.join(os.tmpdir(), `ehtv-frames-${Date.now()}-${Math.floor(Math.random() * 1e6)}`);
  await mkdir(frameDir, { recursive: true });
  const { proc, cdp, userDir } = await launchChrome(width, height);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: false });
    if (transparent) {
      await cdp.send('Emulation.setDefaultBackgroundColorOverride',
        { color: { r: 0, g: 0, b: 0, a: 0 } });
    }
    // Freeze virtual time before the page loads so frame 0 is exact.
    await cdp.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
    await cdp.send('Page.navigate',
      { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
    const frameMs = 1000 / fps;
    for (let f = 0; f < totalFrames; f++) {
      // Advance virtual time before every capture (also the first, 1ms,
      // so the page loads and produces a surface to screenshot).
      const expired = cdp.once('Emulation.virtualTimeBudgetExpired');
      await cdp.send('Emulation.setVirtualTimePolicy',
        { policy: 'advance', budget: f === 0 ? 1 : frameMs });
      await Promise.race([expired, sleep(10000)]);
      await sleep(5); // let the compositor present the frame

      const shot = await cdp.send('Page.captureScreenshot',
        { format: 'png', captureBeyondViewport: false, fromSurface: true });
      await writeFile(path.join(frameDir, `f${String(f).padStart(6, '0')}.png`),
        Buffer.from(shot.data, 'base64'));
      onProgress?.(f + 1, totalFrames);
    }
  } finally {
    proc.kill();
    rm(userDir, { recursive: true, force: true }).catch(() => {});
  }
  // Encode with ffmpeg
  await mkdir(path.dirname(outFile), { recursive: true });
  const args = ['-y', '-framerate', String(fps), '-i', path.join(frameDir, 'f%06d.png'), '-an'];
  if (format === 'mov' && transparent) {
    args.push('-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le');
  } else if (format === 'mov') {
    args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le');
  } else if (format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-pix_fmt', transparent ? 'yuva420p' : 'yuv420p',
      '-b:v', '0', '-crf', '18');
  } else {
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16',
      '-preset', 'medium', '-movflags', '+faststart');
  }
  args.push(outFile);
  await new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    ff.stderr.on('data', d => { err += d; });
    ff.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg: ' + err.slice(-600))));
  });
  const frames = (await readdir(frameDir)).length;
  await rm(frameDir, { recursive: true, force: true });
  return { frames, outFile };
}
