// Eunatz HTML to Video — local studio server (no dependencies)
// Usage: node server.mjs   ->  http://127.0.0.1:8765
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHtml, findChrome } from './render.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'output');
const PORT = process.env.PORT || 8765;

const jobs = new Map(); // id -> job
let seq = 0;
let rendering = false;

const slug = s => (s || 'motion').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '').slice(0, 60) || 'motion';

async function runQueue() {
  if (rendering) return;
  const job = [...jobs.values()].find(j => j.status === 'queued');
  if (!job) return;
  rendering = true;
  job.status = 'rendering'; job.progress = 0;
  try {
    const ext = job.format;
    job.file = `${slug(job.name)}-${job.width}x${job.height}-${job.duration}s.${ext}`;
    await renderHtml({
      html: job.html, width: job.width, height: job.height, fps: job.fps,
      duration: job.duration, transparent: job.transparent, format: job.format,
      outFile: path.join(OUT, job.file),
      onProgress: (done, total) => { job.progress = Math.round(done / total * 100); },
    });
    job.status = 'done'; job.progress = 100;
  } catch (e) {
    job.status = 'error'; job.error = String(e.message || e);
  }
  rendering = false;
  runQueue();
}

const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
function metadataCsv(kind) {
  const done = [...jobs.values()].filter(j => j.status === 'done');
  if (kind === 'adobe') {
    const rows = [['Filename', 'Title', 'Keywords', 'Category', 'Releases']];
    for (const j of done) rows.push([j.file, (j.title || j.name).slice(0, 200),
      j.keywords || '', j.adobeCategory || '', '']);
    return rows.map(r => r.map(csvCell).join(',')).join('\n');
  }
  const rows = [['Filename', 'Description', 'Keywords', 'Categories', 'Editorial', 'Mature Content', 'Illustration']];
  for (const j of done) rows.push([j.file, (j.description || j.title || j.name).slice(0, 150),
    j.keywords || '', j.shutterstockCategories || '', 'No', 'No', 'Yes']);
  return rows.map(r => r.map(csvCell).join(',')).join('\n');
}

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const body = req => new Promise(resolve => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); }
  });
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/' ) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(await readFile(path.join(ROOT, 'public', 'index.html')));
    }
    if (url.pathname === '/api/status') {
      return json(res, 200, { chrome: !!findChrome(),
        jobs: [...jobs.values()].map(({ html, ...j }) => j) });
    }
    if (url.pathname === '/api/queue' && req.method === 'POST') {
      const items = (await body(req)).items || [];
      const ids = [];
      for (const it of items) {
        const id = ++seq;
        let format = it.format || 'mp4';
        if (it.transparent && format === 'mp4') format = 'mov'; // mp4 has no alpha
        jobs.set(id, {
          id, name: it.name || `motion-${id}`, html: it.html || '',
          width: it.width || 1920, height: it.height || 1080,
          fps: it.fps || 30, duration: it.duration || 10,
          transparent: !!it.transparent, format,
          title: it.title || '', description: it.description || '',
          keywords: it.keywords || '', adobeCategory: it.adobeCategory || '',
          shutterstockCategories: it.shutterstockCategories || '',
          status: 'queued', progress: 0, file: null, error: null,
        });
        ids.push(id);
      }
      runQueue();
      return json(res, 200, { ids });
    }
    if (url.pathname === '/api/clear' && req.method === 'POST') {
      for (const [id, j] of jobs) if (j.status !== 'rendering') jobs.delete(id);
      return json(res, 200, { ok: true });
    }
    if (url.pathname.startsWith('/output/')) {
      const file = path.basename(decodeURIComponent(url.pathname.slice(8)));
      const full = path.join(OUT, file);
      const st = await stat(full).catch(() => null);
      if (!st) { res.writeHead(404); return res.end('not found'); }
      const type = file.endsWith('.mov') ? 'video/quicktime'
        : file.endsWith('.webm') ? 'video/webm' : 'video/mp4';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size,
        'Content-Disposition': `attachment; filename="${file}"` });
      return res.end(await readFile(full));
    }
    if (url.pathname === '/api/csv/adobe' || url.pathname === '/api/csv/shutterstock') {
      const kind = url.pathname.endsWith('adobe') ? 'adobe' : 'shutterstock';
      res.writeHead(200, { 'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="metadata-${kind}.csv"` });
      return res.end(metadataCsv(kind));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { json(res, 500, { error: String(e.message || e) }); }
});

server.listen(PORT, '127.0.0.1', () =>
  console.log(`Eunatz HTML to Video: http://127.0.0.1:${PORT}`));
