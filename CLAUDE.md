# WhatsApp Sticker Converter

## What we're building

A free, browser-based bulk converter for WhatsApp stickers. The user drops in a zip of `.webp` files, gets back a zip of converted images. Everything runs client-side — no server, no upload, no signup, no resolution limits. That last part is the entire differentiator.

## Tech stack (v1)

- Vanilla HTML + JavaScript — no framework, no build step
- **JSZip** — read/write zip files in the browser
- **libwebp.js** (WASM) — decode animated `.webp` frame-by-frame
- **gif.js** — encode GIFs from frames (must run inside a Web Worker, not the main thread)
- **Web Workers** — run the conversion loop off the main thread so the UI never freezes

## Scope (v1)

**In:**

- Drag-and-drop zip upload (or folder of .webp files)
- Static `.webp` → PNG
- Animated `.webp` → GIF
- Original resolution preserved (no downscaling unless user asks)
- Output zipped and offered as download

**Out (do not build in v1):**

- MP4 output — FFmpeg.wasm is a 25MB bundle and a debugging pit. Defer to v1.1.
- Cropping / editing
- Telegram-pack building
- Accounts, login, server storage

## Target file structure

```
/
├── index.html       # Drag-drop UI
├── style.css        # Styling
├── main.js          # UI logic + file handling
├── worker.js        # Conversion worker (decode + encode)
├── lib/             # JSZip, libwebp.js, gif.js (vendored)
└── README.md
```

## Conventions

- **No build step.** No webpack, no vite, no bundler. Plain `<script>` tags. Anyone should be able to clone the repo and double-click `index.html`.
- **Process in chunks of 20–50** to avoid OOM on mid-range phones. Don't hold all 600 decoded frame sets in memory at once.
- **Real progress bar.** Update from worker → main thread per-file. No fake animations.
- **Vendor libraries locally** in `/lib`. Don't depend on a CDN at runtime — the tool should work offline once loaded.
- **Comment for clarity, not novelty.** Explain _why_, not _what_.

## Critical pre-launch tests

- 600-sticker zip on a mid-range Android browser (Chrome)
- Mixed pack with animated + static stickers
- Zip containing a corrupt/unreadable `.webp` — must fail gracefully, not crash the whole batch
- Output zip opens cleanly in both Windows Explorer and Android file manager

## Out-of-scope reminders

If a request would add: a backend, a database, a login system, image editing, or a heavy dependency over ~5MB — push back and confirm before building it.

## Known issues to fix before launch
- Failed/skipped files don't appear in the UI status. Renaming a `.txt` to `.webp`, dropping a zip containing it, shows "Converted 3 of 3" with no mention of the 4th file. Same will happen with `__MACOSX/._*` shadow files from Mac-zipped folders.