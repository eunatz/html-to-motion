import { readFile } from 'node:fs/promises';
import { renderHtml } from './render.mjs';
const html = await readFile(new URL('./examples/contoh-bola.html', import.meta.url), 'utf8');
const t0 = Date.now();
const r1 = await renderHtml({ html, width: 1920, height: 1080, fps: 30, duration: 3,
  transparent: false, format: 'mp4', outFile: 'output/uji-fhd.mp4',
  onProgress: (d, t) => process.stdout.write(`\rFHD ${d}/${t}`) });
console.log('\n', r1, ((Date.now() - t0) / 1000).toFixed(1) + 's');
const r2 = await renderHtml({ html, width: 1280, height: 720, fps: 30, duration: 2,
  transparent: true, format: 'mov', outFile: 'output/uji-alpha.mov',
  onProgress: (d, t) => process.stdout.write(`\rALPHA ${d}/${t}`) });
console.log('\n', r2);
