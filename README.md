# Eunatz HTML to Video

Program lokal untuk mengubah code HTML animasi menjadi video stock:
paste code → preview → atur durasi/resolusi/fps/transparan/format → render,
plus antrean batch banyak file HTML dan CSV metadata Adobe Stock & Shutterstock.

## Syarat

- Node.js (versi modern dengan WebSocket global, misalnya Node 22+)
- Chrome atau Chromium (atau set `CHROME_PATH` ke binary-nya)
- `ffmpeg` di PATH

Tidak ada dependensi npm; tidak perlu `npm install`.

## Cara pakai

```bash
node server.mjs
# buka http://127.0.0.1:8765
```

1. Tempel code HTML di kotak code, atau unggah banyak file `.html` sekaligus untuk batch.
2. Klik **Preview** untuk melihat animasinya langsung.
3. Atur resolusi (FHD / 4K / vertikal / square), durasi, fps (24/25/30/60),
   format (MP4 H.264 / MOV ProRes / WebM VP9), dan centang transparan bila perlu.
   Transparan + MP4 otomatis dialihkan ke MOV ProRes 4444 (MP4 tidak punya alpha).
4. Isi judul, deskripsi, keywords, kategori untuk metadata.
5. **Masukkan Antrean & Render** — antrean jalan satu per satu, ada progress bar.
6. Unduh video dari daftar antrean, lalu unduh **CSV Adobe Stock** /
   **CSV Shutterstock** untuk upload metadata massal di portal kontributor.

Hasil render tersimpan di `output/`.

Contoh animasi siap render ada di `examples/contoh-bola.html`.
Uji render cepat: `node test-render.mjs`.

## Mesin render

`render.mjs` menjalankan Chrome headless dan mengambil frame per frame
dengan **virtual time** CDP: animasi CSS, `requestAnimationFrame`, dan timer
maju deterministik persis 1/fps per frame, frame pertama = awal animasi.
Frame PNG lalu di-encode ffmpeg:

- MP4: libx264 CRF 16, yuv420p, tanpa audio
- MOV: ProRes 422 HQ; transparan: ProRes 4444 yuva444p
- WebM: VP9, alpha bila transparan

Catatan: code yang memakai `Math.random()` hasilnya beda tiap render;
untuk loop seamless, durasi animasi di code harus membagi habis durasi render.
Server hanya mendengarkan `127.0.0.1` — ini alat lokal, jangan diekspos ke internet.
