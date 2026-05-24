# WhatsApp Sticker Converter — Project Handoff

## TL;DR
Browser-based bulk converter for WhatsApp stickers (.webp → PNG/GIF). Targets the gap that desktop CLI tools leave: zero-install, no-signup, no-upload, no resolution limit, runs in the browser.

## The Reddit thread that started this
Posted in r/SideProject. OP has 550–600 stickers in their WhatsApp folder, can't find a web tool that handles them in bulk without resolution caps (500×500, etc.). Telegram bots downscale.

Validation from comments:
- "been looking for same thing for months, the file size limits on most converters are so annoying 😭 would definitely use an app"
- "Fr thats so annoying, nobody makes a simple tool for this without some dumb size limit"
- One dev (Nearby-Art-6913) already DMed OP offering to build → assume 2–4 weeks ahead unless I move fast.

## What already exists
- **sticker-convert** (laggykiller, GitHub) — Python CLI/GUI. Comprehensive, no limits, supports WhatsApp/Telegram/Signal/Line/etc. **But: requires Python install. Too technical for Reddit audience.**
- **lottie-converter** (ed-asriyan) — Docker. Even more technical.
- **convert.guru/wastickers-converter** — Web but positioned as analyzer, not bulk export.
- **No drag-and-drop web tool exists for normal users.** That's the gap.

## Positioning
"sticker-convert exists and is great if you're comfortable with Python. I'm building the 30-second browser version for everyone else."

Differentiation, ranked by what the thread cared about:
1. No resolution limit
2. Bulk / no count limit
3. No signup
4. Free
5. No upload to server (privacy)

## Tech stack (v1) — fully client-side
- Plain HTML + vanilla JS (or Svelte if reactivity needed)
- **JSZip** — read/write zip in-browser
- **libwebp.js** (WASM) — decode animated webp frame-by-frame
- **gif.js** — encode GIFs from frames (must run in Web Worker)
- **Web Workers** — keep UI alive while crunching 600 files
- Host: Cloudflare Pages / Netlify free tier

**Skipped in v1:** FFmpeg.wasm / MP4 output (25MB bundle, debugging pit — add in v1.1 if asked).

## Scope (v1)
**In:** zip in → zip out. Static webp → PNG. Animated webp → GIF. Original resolution preserved. No login. No server upload.
**Out:** editing, cropping, Telegram pack building, mobile app, accounts.

## Build phases
1. **Weekend 1:** Single static .webp → PNG download. Prove decode/encode loop.
2. **Weekend 2:** Animated webp → GIF + zip-in/zip-out flow. This is the MVP that solves the Reddit problem — ship here.
3. **Later:** MP4 output, resize toggle, progress bar, preview thumbnails.
4. **Polish:** Drag-and-drop UI, error handling for corrupt files, mobile layout.

## Critical risk before launch
4K animated webp decoded frame-by-frame in JS can OOM a mid-range Android. Test on a real mid-range phone with a 600-sticker zip *before* posting the launch comment. If memory hits limits, process in chunks of 20–50 with a progress bar.

## Open questions for the OP (before building)
1. Output format — regular PNG/GIF (save to gallery, share anywhere) OR Telegram-ready sticker pack?
2. Input format — `.wastickers` file OR folder of `.webp` from `files > whatsapp > whatsapp stickers`?

Current best guess (60% confidence): PNG/GIF from the .webp folder.

## Reddit reply variants (pick one)

### Option A — "Lead with help" (recommended)
```
heads up — sticker-convert on github (by laggykiller) already does exactly this. handles animated + static, bulk, no res limits. only catch is it's a python desktop app so install is ~5 min if you're not technical.

if that's a dealbreaker (and judging by this thread it is), i'm down to put together a browser version — drop a zip in, get a zip out, no install, no upload, no limits. couple of qs first so i build the right thing:

1. what do you want out — PNG/GIF files you can save and share anywhere, or a telegram-ready sticker pack?
2. what's your input — the .wastickers file or the folder of .webp from files > whatsapp > whatsapp stickers?
```

### Option B — "Stake the claim" (use only if shipping in 1–2 weeks)
```
happy to build this as a free browser tool — drop a zip in, get a zip of converted files out, no install, no upload, no resolution limits. two qs first so i don't ship the wrong thing:

1. output: do you want regular PNG/GIF files (save to gallery, share anywhere) or a telegram-ready sticker pack?
2. input: a .wastickers file or just the folder of .webp from files > whatsapp > whatsapp stickers?

in the meantime if you need something today, sticker-convert on github (laggykiller) handles this on desktop — python install, but works perfectly.
```

### Option C — "Just ask" (no build commitment)
```
quick qs before anyone builds anything:

1. what output do you want — PNG/GIF files to save and share, or a telegram-ready sticker pack?
2. is your input the .wastickers file or just the folder of .webp from files > whatsapp > whatsapp stickers?

also fwiw sticker-convert on github (laggykiller) already does this — it's python/desktop so not a website, but if you're comfortable with a 5min install it has no res limits.
```

**Bonus:** Reply to the two commenters with a one-liner asking the same questions. Triples your data sample.

## Distribution plan (when v1 ships)
- Reply on the original Reddit thread first with the link
- Cross-post to r/whatsapp, r/InternetIsBeautiful, r/SideProject "I built this" threads
- Open-source on GitHub
- Landing page with "convert WhatsApp stickers to PNG/GIF" in the H1 for SEO
- Free; optional "buy me a coffee" link

## To resume this chat
Paste this whole doc into a new (non-incognito) Claude chat and say:

> "I'm continuing a WhatsApp sticker converter side project. Here's the full context — [paste]. Today I want to [X]."

That'll get any Claude back up to speed in one message.