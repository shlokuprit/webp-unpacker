// UI logic + file handling. Decoding runs in worker.js.
// Main thread owns the output zip and drives gif.js (which spawns its own workers internally,
// so nesting it inside our decoder worker would mean nested workers — kept here instead).

const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const statusEl = document.getElementById('status');
const statusMessage = document.getElementById('status-message');
const progressEl = document.querySelector('.progress');
const progressBar = document.getElementById('progress-bar');
const progressText = document.getElementById('progress-text');
const downloadEl = document.getElementById('download');
const downloadLink = document.getElementById('download-link');

let worker = null;
let lastDownloadUrl = null;
let outZip = null;
let currentGif = null; // { encoder, outName, donePromise, resolve, reject }

dropZone.addEventListener('click', (e) => {
  if (e.target.closest('.file-input-label') || e.target === fileInput) return;
  fileInput.click();
});
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

['dragenter', 'dragover'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
  });
});

dropZone.addEventListener('drop', (e) => {
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length) handleFiles(files);
});

fileInput.addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  if (files.length) handleFiles(files);
});

async function handleFiles(files) {
  resetUI();
  showStatus('Reading input...');

  let webpFiles;
  try {
    webpFiles = await collectWebps(files);
  } catch (err) {
    showStatus(`Failed to read input: ${err.message}`);
    return;
  }

  if (!webpFiles.length) {
    showStatus('No .webp files found in input.');
    return;
  }

  outZip = new JSZip();
  showStatus(`Found ${webpFiles.length} .webp file(s). Starting conversion...`);
  startWorker(webpFiles);
}

async function collectWebps(files) {
  const out = [];
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip')) {
      const zip = await JSZip.loadAsync(file);
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        if (isMacosShadow(entry.name)) {
          console.debug(`Filtered macOS metadata: ${entry.name}`);
          continue;
        }
        const bn = baseName(entry.name);
        if (!bn.toLowerCase().endsWith('.webp')) continue;
        const blob = await entry.async('blob');
        out.push({ name: bn, blob });
      }
    } else if (lower.endsWith('.webp')) {
      if (isMacosShadow(file.name)) {
        console.debug(`Filtered macOS metadata: ${file.name}`);
        continue;
      }
      out.push({ name: file.name, blob: file });
    }
  }
  return out;
}

// AppleDouble sidecars only appear inside __MACOSX/ — that's where macOS Finder puts them.
// A bare `._foo.webp` at the zip root is ambiguous (could be a legitimate, weirdly-named
// file) so we no longer filter it; only the __MACOSX/ folder is treated as definitively
// metadata. The basename `._` test stays as a belt-and-suspenders check inside __MACOSX/.
function isMacosShadow(path) {
  return path.startsWith('__MACOSX/');
}

function baseName(path) {
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function startWorker(files) {
  if (worker) worker.terminate();
  worker = new Worker('worker.js');

  worker.onmessage = async (e) => {
    const msg = e.data;
    try {
      switch (msg.type) {
        case 'ready':
          worker.postMessage({ type: 'start', files });
          break;

        case 'progress':
          updateProgress(msg.done, msg.total, msg.currentFile, msg.kind);
          break;

        case 'static-result':
          outZip.file(msg.outName, msg.pngBlob);
          worker.postMessage({ type: 'continue' });
          break;

        case 'animated-start':
          beginGifEncode(msg.outName, msg.width, msg.height);
          break;

        case 'animated-frame':
          addGifFrame(msg.buffer, msg.width, msg.height, msg.durationMs);
          break;

        case 'animated-end':
          await finishGifEncode();
          worker.postMessage({ type: 'continue' });
          break;

        case 'animated-abort':
          // Worker hit a mid-batch decode error after we'd already started a gif encoder.
          // Drop the in-flight encoder; the same file will arrive as file-failed next.
          if (currentGif) {
            try { currentGif.encoder.abort?.(); } catch (_) { /* gif.js abort is best-effort */ }
            currentGif = null;
          }
          break;

        case 'file-failed':
          console.warn(`Skipping ${msg.name}: ${msg.message}`);
          worker.postMessage({ type: 'continue' });
          break;

        case 'all-done':
          await finalizeZip(msg.stats);
          break;

        case 'error':
          showStatus(`Worker error: ${msg.message}`);
          break;

        default:
          console.warn('Unknown worker message:', msg);
      }
    } catch (err) {
      showStatus(`Main-thread handler error: ${err.message}`);
      console.error(err);
    }
  };

  worker.onerror = (err) => {
    showStatus(`Worker error: ${err.message}`);
  };
}

function beginGifEncode(outName, width, height) {
  // gif.js spawns 'workers' parallel quantization workers internally.
  // 2 is a good balance — more workers eat memory without much wall-clock win on phones.
  const encoder = new GIF({
    workers: 2,
    quality: 10,
    width,
    height,
    workerScript: 'lib/gif.worker.js',
    transparent: null,
    debug: false,
  });

  let resolve, reject;
  const donePromise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  encoder.on('finished', (blob) => resolve(blob));
  encoder.on('abort', () => reject(new Error('gif.js aborted')));

  currentGif = { encoder, outName, donePromise, resolve, reject };
}

function addGifFrame(buffer, width, height, durationMs) {
  if (!currentGif) return;
  const imageData = new ImageData(new Uint8ClampedArray(buffer), width, height);
  // GIF format stores delays in centiseconds — values under 20ms are routinely clamped by
  // browsers to ~100ms. Clamp ourselves so playback speed roughly matches the source webp.
  const delay = Math.max(20, durationMs || 100);
  currentGif.encoder.addFrame(imageData, { delay, copy: false });
}

async function finishGifEncode() {
  if (!currentGif) return;
  const { encoder, outName, donePromise } = currentGif;
  encoder.render();
  const blob = await donePromise;
  outZip.file(outName, blob);
  currentGif = null;
}

async function finalizeZip(stats) {
  updateProgress(stats.static + stats.animated + stats.failed, stats.static + stats.animated + stats.failed, '', null);
  showStatus('Packing output zip...');
  const zipBlob = await outZip.generateAsync({ type: 'blob', compression: 'STORE' });

  if (lastDownloadUrl) URL.revokeObjectURL(lastDownloadUrl);
  lastDownloadUrl = URL.createObjectURL(zipBlob);
  downloadLink.href = lastDownloadUrl;
  downloadLink.download = 'converted.zip';
  downloadLink.textContent = 'Download converted.zip';
  downloadEl.hidden = false;

  const summary = `Converted ${stats.static} static, ${stats.animated} animated.`;
  showStatus(stats.failed > 0 ? `${summary} ${stats.failed} failed.` : summary);

  outZip = null;
}

function resetUI() {
  statusEl.hidden = false;
  progressEl.hidden = true;
  progressBar.style.width = '0%';
  progressText.textContent = '';
  downloadEl.hidden = true;
  if (lastDownloadUrl) {
    URL.revokeObjectURL(lastDownloadUrl);
    lastDownloadUrl = null;
  }
  outZip = null;
  currentGif = null;
}

function showStatus(message) {
  statusEl.hidden = false;
  statusMessage.textContent = message;
}

function updateProgress(done, total, currentFile, kind) {
  progressEl.hidden = false;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  progressBar.style.width = `${pct}%`;
  const kindLabel = kind === 'animated' ? ' (animated)' : kind === 'static' ? '' : '';
  const fileLabel = currentFile ? ` — ${currentFile}${kindLabel}` : '';
  progressText.textContent = `Converting ${done} of ${total}${fileLabel}`;
}
