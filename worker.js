// Conversion worker.
// Static .webp → PNG (createImageBitmap + OffscreenCanvas, browser-native).
// Animated .webp → frame stream. We parse the RIFF/ANMF container ourselves and hand each
//   frame's raw VP8/VP8L payload back to the browser as a standalone static webp — the
//   browser's built-in image decoder does the actual VP8 work, so we ship no WASM.
// Output zip is built on the main thread — this worker only decodes and streams.

self.postMessage({ type: 'ready' });

let files = [];
let cursor = 0;
let stats = { static: 0, animated: 0, failed: 0 };

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'start') {
      files = msg.files;
      cursor = 0;
      stats = { static: 0, animated: 0, failed: 0 };
      processNext();
    } else if (msg.type === 'continue') {
      cursor++;
      processNext();
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || String(err) });
  }
};

async function processNext() {
  if (cursor >= files.length) {
    self.postMessage({ type: 'all-done', stats });
    return;
  }

  const { name, blob } = files[cursor];
  let buf;
  try {
    buf = await blob.arrayBuffer();
  } catch (err) {
    return finishFile({ failed: true, name, message: `Could not read blob: ${err.message}` });
  }

  const animated = isAnimatedWebp(buf);
  self.postMessage({
    type: 'progress',
    done: cursor,
    total: files.length,
    currentFile: name,
    kind: animated ? 'animated' : 'static',
  });

  if (animated) {
    await processAnimated(name, buf);
  } else {
    await processStatic(name, buf);
  }
}

async function processStatic(name, buf) {
  try {
    const bitmap = await createImageBitmap(new Blob([buf], { type: 'image/webp' }));
    const pngBlob = await bitmapToPng(bitmap);
    bitmap.close?.();
    self.postMessage({ type: 'static-result', name, outName: swapExtension(name, '.png'), pngBlob });
    finishFile({ kind: 'static' });
  } catch (err) {
    finishFile({ failed: true, name, message: err.message });
  }
}

async function processAnimated(name, buf) {
  let demux;
  try {
    demux = parseWebpContainer(buf);
  } catch (err) {
    return fallbackToFirstFrame(name, buf, `Demux failed: ${err.message}`);
  }

  if (!demux.frames.length || !demux.canvasWidth || !demux.canvasHeight) {
    return fallbackToFirstFrame(name, buf, 'no frames or invalid canvas');
  }

  const W = demux.canvasWidth;
  const H = demux.canvasHeight;

  self.postMessage({
    type: 'animated-start',
    name,
    outName: swapExtension(name, '.gif'),
    width: W,
    height: H,
  });

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let prevFrame = null;

  try {
    for (const frame of demux.frames) {
      // WebP disposal applies AFTER showing a frame, before the next is drawn:
      // restore that frame's rectangle to background. We approximate "background"
      // as transparent — correct for stickers, mildly wrong for opaque-bg animations.
      if (prevFrame && prevFrame.disposeToBackground) {
        ctx.clearRect(prevFrame.x, prevFrame.y, prevFrame.w, prevFrame.h);
      }

      const standalone = buildStandaloneWebp(frame);
      const bitmap = await createImageBitmap(new Blob([standalone], { type: 'image/webp' }));

      if (frame.noBlend) {
        // "Do not blend" = overwrite the rect; clear before draw so source-over becomes copy.
        ctx.clearRect(frame.x, frame.y, frame.w, frame.h);
      }
      ctx.drawImage(bitmap, frame.x, frame.y);
      bitmap.close?.();

      const imageData = ctx.getImageData(0, 0, W, H);
      const buffer = imageData.data.buffer;
      self.postMessage(
        {
          type: 'animated-frame',
          name,
          buffer,
          width: W,
          height: H,
          durationMs: frame.duration,
        },
        [buffer]
      );

      prevFrame = frame;
    }

    self.postMessage({ type: 'animated-end', name });
    finishFile({ kind: 'animated' });
  } catch (err) {
    self.postMessage({ type: 'animated-abort', name, message: err.message });
    finishFile({ failed: true, name, message: `Animated decode failed mid-batch: ${err.message}` });
  }
}

async function fallbackToFirstFrame(name, buf, reason) {
  try {
    const bitmap = await createImageBitmap(new Blob([buf], { type: 'image/webp' }));
    const pngBlob = await bitmapToPng(bitmap);
    bitmap.close?.();
    self.postMessage({
      type: 'static-result',
      name,
      outName: renameWithSuffix(name, '-firstframe', '.png'),
      pngBlob,
      fallbackReason: reason,
    });
    finishFile({ failed: true, name, message: `Animated decode failed (${reason}); saved first frame only` });
  } catch (err) {
    finishFile({ failed: true, name, message: `${reason}; firstframe fallback also failed: ${err.message}` });
  }
}

function finishFile(result) {
  if (result.failed) {
    stats.failed++;
    self.postMessage({ type: 'file-failed', name: result.name, message: result.message });
  } else if (result.kind === 'static') {
    stats.static++;
  } else if (result.kind === 'animated') {
    stats.animated++;
  }
  // Block until main acks via 'continue'.
}

async function bitmapToPng(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

// ─────────────────────────────────────────────────────────────────────────────
// WebP RIFF/ANMF demuxer.
// Spec: https://developers.google.com/speed/webp/docs/riff_container
// ─────────────────────────────────────────────────────────────────────────────

function isAnimatedWebp(arrayBuffer) {
  const b = new Uint8Array(arrayBuffer);
  if (b.length < 21) return false;
  if (fourcc(b, 0) !== 'RIFF' || fourcc(b, 8) !== 'WEBP') return false;
  if (fourcc(b, 12) !== 'VP8X') return false;
  return (b[20] & 0x02) !== 0; // VP8X animation flag
}

function parseWebpContainer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  if (fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WEBP') {
    throw new Error('not a WebP file');
  }

  const result = { canvasWidth: 0, canvasHeight: 0, frames: [] };
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const tag = fourcc(bytes, offset);
    const size = dv.getUint32(offset + 4, true);
    const payload = offset + 8;

    if (tag === 'VP8X') {
      result.canvasWidth = read24(bytes, payload + 4) + 1;
      result.canvasHeight = read24(bytes, payload + 7) + 1;
    } else if (tag === 'ANMF') {
      result.frames.push(parseANMF(bytes, dv, payload, size));
    }

    offset = payload + size + (size & 1); // chunks pad to even length
  }
  return result;
}

function parseANMF(bytes, dv, payload, size) {
  const x = read24(bytes, payload) * 2; // frame offsets are stored in 2-px units
  const y = read24(bytes, payload + 3) * 2;
  const w = read24(bytes, payload + 6) + 1;
  const h = read24(bytes, payload + 9) + 1;
  const duration = read24(bytes, payload + 12);
  const flagsByte = bytes[payload + 15];
  const disposeToBackground = (flagsByte & 0x01) !== 0;
  const noBlend = (flagsByte & 0x02) !== 0;

  let alphChunk = null;
  let imageChunk = null;
  let sub = payload + 16;
  const subEnd = payload + size;
  while (sub + 8 <= subEnd) {
    const subTag = fourcc(bytes, sub);
    const subSize = dv.getUint32(sub + 4, true);
    const subTotal = 8 + subSize + (subSize & 1);
    const chunkBytes = bytes.subarray(sub, sub + subTotal);
    if (subTag === 'ALPH') alphChunk = chunkBytes;
    else if (subTag === 'VP8 ' || subTag === 'VP8L') imageChunk = chunkBytes;
    sub += subTotal;
  }

  return { x, y, w, h, duration, disposeToBackground, noBlend, alphChunk, imageChunk };
}

// Build a self-contained static WebP byte stream for a single ANMF frame.
// Cases (per spec):
//   VP8L          → bare RIFF/WEBP/VP8L
//   VP8 only      → bare RIFF/WEBP/VP8
//   VP8 + ALPH    → RIFF/WEBP/VP8X(alpha flag)/ALPH/VP8
function buildStandaloneWebp(frame) {
  if (!frame.imageChunk) throw new Error('frame missing VP8/VP8L chunk');
  const isVP8L = frame.imageChunk[3] === 0x4C; // last char of 'VP8L'

  const chunks = [];
  if (!isVP8L && frame.alphChunk) {
    chunks.push(buildVP8X({ hasAlpha: true, width: frame.w, height: frame.h }));
    chunks.push(frame.alphChunk);
  }
  chunks.push(frame.imageChunk);
  return wrapRiff(chunks);
}

function wrapRiff(chunks) {
  let payloadSize = 4; // 'WEBP'
  for (const c of chunks) payloadSize += c.length;
  const out = new Uint8Array(8 + payloadSize);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(out.buffer).setUint32(4, payloadSize, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  let off = 12;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function buildVP8X({ hasAlpha, width, height }) {
  const out = new Uint8Array(18);
  out.set([0x56, 0x50, 0x38, 0x58], 0); // VP8X
  new DataView(out.buffer).setUint32(4, 10, true);
  out[8] = hasAlpha ? 0x10 : 0; // ALPHA_FLAG per libwebp/mux/muxi.h
  write24(out, 12, width - 1);
  write24(out, 15, height - 1);
  return out;
}

function fourcc(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function read24(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function write24(bytes, offset, value) {
  bytes[offset] = value & 0xFF;
  bytes[offset + 1] = (value >> 8) & 0xFF;
  bytes[offset + 2] = (value >> 16) & 0xFF;
}

function swapExtension(name, newExt) {
  const dot = name.lastIndexOf('.');
  return (dot >= 0 ? name.slice(0, dot) : name) + newExt;
}

function renameWithSuffix(name, suffix, newExt) {
  const dot = name.lastIndexOf('.');
  const base = dot >= 0 ? name.slice(0, dot) : name;
  return base + suffix + newExt;
}
