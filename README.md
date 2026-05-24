# WhatsApp Sticker Converter

A free, browser-based bulk converter for WhatsApp stickers. Drop a zip of `.webp` files, get back a zip of PNGs and GIFs.

**Live:** https://webp-unpacker.pages.dev/

## What it does

- Converts static `.webp` stickers to **PNG** and animated `.webp` stickers to **GIF**, in bulk.
- Runs entirely in your browser — files never leave your device. No signup, no upload, no resolution limit.
- Built for people who have a folder of WhatsApp stickers (often 500+) and want shareable PNG/GIF files without installing a Python desktop tool.

## How it works

Everything is client-side. The page loads JSZip and gif.js, then a Web Worker handles the conversion off the main thread so the UI stays responsive during long batches.

Static `.webp` files are decoded by the browser's built-in image decoder (`createImageBitmap`) and re-encoded as PNG via `OffscreenCanvas`. Animated `.webp` files are harder: their frames are stored as VP8/VP8L payloads inside ANMF chunks in a RIFF container, so the worker parses the container directly, wraps each frame's payload in a minimal standalone WebP header, and hands it back to `createImageBitmap` — the browser's native libwebp does the actual frame decode. The composited frames are streamed to the main thread where gif.js encodes them as an animated GIF.

Because the browser does the heavy lifting, the tool ships no WASM, no decoder library beyond what's already in your browser, and never sends your files to a server.

## Known limitations

- **Hard transparency edges on animated GIFs.** GIF only supports 1-bit transparency. Animated stickers with anti-aliased edges over a transparent background will show small hard "halos" where the original WebP had soft alpha. Static PNG output preserves full alpha.
- **Banding on gradients.** GIF is a 256-color format. Animated stickers with rich gradients or photographic content will visibly posterize compared to the source.
- **Failed files are skipped, not recovered.** Corrupt files, non-WebP files renamed to `.webp`, or animated WebPs the demuxer can't parse are skipped and reported in the final "X failed" line. There's no retry.
- **Large packs strain mobile memory.** Animated decoding holds a frame's worth of pixel data in memory while gif.js encodes it. A 600+ sticker pack with many animated entries can be slow on mid-range Android. Desktop browsers handle the same packs comfortably.

## Run locally

The tool is plain HTML/CSS/JS — no build step, no `npm install`.

```bash
git clone https://github.com/shlokuprit/sticker-converter.git
cd sticker-converter
python -m http.server 8000
```

Then open <http://localhost:8000> in Chrome or Firefox.

A local server is required because Web Workers can't load from `file://`. If Python isn't available, `npx --yes serve -p 8000` works the same way.

## Built with

- [JSZip](https://stuk.github.io/jszip/) — read and write zip files in the browser
- [gif.js](https://github.com/jnordberg/gif.js) — animated GIF encoder
- Vanilla JavaScript and browser APIs (`createImageBitmap`, `OffscreenCanvas`, Web Workers) for everything else

Both libraries are vendored under [lib/](lib/) so the tool works offline once loaded. No framework, no bundler, no build step.

## Project layout

```
index.html    Drop-zone UI
style.css     Styling
main.js       UI logic, zip extraction, gif.js encoding
worker.js     WebP demuxer + per-frame decode + PNG encoding
lib/          JSZip, gif.js, gif.worker.js
```

## License

MIT — see [LICENSE](LICENSE).
