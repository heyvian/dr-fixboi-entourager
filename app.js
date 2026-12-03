import { drawingScale, spans, svgGeometry, units } from './geometry.js';

const $ = id => document.getElementById(id);
const viewport = $('viewport');
const sheet = $('sheet');
const defaults = { mode: 'auto', fidelity: 72, threshold: 64, weight: 1.2, hatch: 'diagonal', spacing: 8 };
const settings = Object.fromEntries(Object.keys(defaults).map(key => [key, $(key)]));
const scaleFields = { width: $('scale-width'), height: $('scale-height') };
const viewButtons = [...document.querySelectorAll('[data-view]')];
const qualityButtons = [...document.querySelectorAll('[data-quality]')];
const exportMenu = $('export-formats');
const sample = 'assets/courtyard-pavilion.png';
const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

let worker;
let source;
let traceResult;
let calibration;
let unit = 'mm';
let quality = 'basic';
let generation = 0;
let loadTicket = 0;
let tracePending = false;
let exporting = false;
let traceTimer;
let statusTimer;
let zoom = 1;
let pan = { x: 0, y: 0 };
let panStart;
let dragDepth = 0;

function settingsValues() {
  return Object.fromEntries(Object.entries(settings).map(([key, input]) => [key, input.type === 'range' ? input.valueAsNumber : input.value]));
}

function syncSettings() {
  const values = settingsValues();
  for (const input of [settings.fidelity, settings.threshold, settings.weight, settings.spacing]) {
    const value = input.valueAsNumber;
    const progress = (value - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100;
    input.style.setProperty('--progress', `${progress}%`);
    $(`${input.id}-value`).value = input === settings.fidelity || input === settings.threshold ? `${value}%` : `${value} px`;
  }
  settings.spacing.disabled = values.hatch === 'none';
  $('hatch-spacing').classList.toggle('is-disabled', settings.spacing.disabled);
  return values;
}

function status(label, tone = '') {
  clearTimeout(statusTimer);
  $('preview-status').textContent = label;
  $('indicator').classList.toggle('is-ready', tone === 'ready');
  $('indicator').classList.toggle('is-error', tone === 'error');
}

function markReady() {
  if (!traceResult?.bounds) return;
  const paths = traceResult.lines.length + traceResult.hatches.length;
  $('path-count').textContent = `${formatNumber.format(paths)} paths`;
  status('Trace ready', 'ready');
}

function syncExport() {
  $('export').disabled = !traceResult?.bounds || tracePending || exporting
    || Object.values(scaleFields).some(input => input.getAttribute('aria-invalid') === 'true');
  if ($('export').disabled) showExport(false);
  $('export-label').textContent = exporting ? 'Exporting…' : 'Export';
}

function showExport(show) {
  exportMenu.hidden = !show;
  $('export').setAttribute('aria-expanded', String(show));
}

function startTraceWorker() {
  worker?.terminate();
  worker = new Worker('trace-worker.js');
  worker.onmessage = ({ data }) => {
    if (data.id !== generation) return;
    tracePending = false;
    if (data.error) {
      traceResult = null;
      status('Trace failed', 'error');
      showCanvasMessage('Try another image or reset the trace settings.');
    } else {
      traceResult = data.result;
      if (traceResult.bounds && calibration && !spans(traceResult.bounds)[calibration.axis]) calibration = null;
      if (traceResult.bounds) {
        markReady();
        showCanvasMessage('');
      } else {
        $('path-count').textContent = '';
        status('No linework found');
        showCanvasMessage('Try increasing the threshold or changing the trace mode.');
      }
    }
    renderVector();
    updateScale();
    syncExport();
  };
  worker.onerror = () => {
    tracePending = false;
    $('path-count').textContent = '';
    traceResult = null;
    status('Trace failed', 'error');
    showCanvasMessage('The trace could not run. Try uploading the image again.');
    renderVector();
    updateScale();
    syncExport();
  };
}

function requestTrace(delay = 0) {
  const values = syncSettings();
  if (!source) return;
  const id = ++generation;
  clearTimeout(traceTimer);
  tracePending = true;
  syncExport();
  status('Tracing…');
  traceTimer = setTimeout(() => worker.postMessage({ id, settings: { ...values, quality } }), delay);
}

function showCanvasMessage(message) {
  $('canvas-message').textContent = message;
  $('canvas-message').hidden = !message || viewport.dataset.mode === 'original';
}

function setView(view) {
  viewport.dataset.mode = view;
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  $('canvas-message').hidden = !($('canvas-message').textContent && view !== 'original');
  updateScaleGuide();
}

function setQuality(value) {
  quality = value;
  for (const button of qualityButtons) button.setAttribute('aria-pressed', String(button.dataset.quality === quality));
  $('advanced-help').hidden = quality !== 'advanced';
}

function renderVector() {
  $('vector-preview').innerHTML = traceResult ? svgGeometry(traceResult, { preview: true, weight: settings.weight.valueAsNumber }) : '';
}

function updateScale(except) {
  const bounds = traceResult?.bounds;
  const dimensions = spans(bounds);
  const factor = drawingScale(bounds, calibration);
  for (const [axis, input] of Object.entries(scaleFields)) {
    input.disabled = !dimensions[axis];
    if (input === except) continue;
    input.setAttribute('aria-invalid', 'false');
    input.value = calibration && dimensions[axis] ? `${Number((dimensions[axis] * factor).toPrecision(9))}` : '';
    input.placeholder = dimensions[axis] ? 'Set size' : '—';
  }
  updateScaleGuide();
}

function updateScaleGuide() {
  const guide = $('bounds');
  const bounds = traceResult?.bounds;
  guide.hidden = !bounds || !$('show-bounds').checked || viewport.dataset.mode === 'original';
  if (guide.hidden) return;
  const { width, height } = traceResult;
  const dimensions = spans(bounds);
  const scale = drawingScale(bounds, calibration);
  const suffix = calibration ? unit : 'px';
  const label = value => `${formatNumber.format(value * scale)} ${suffix}`;
  guide.style.left = `${bounds.minX / width * 100}%`;
  guide.style.top = `${bounds.minY / height * 100}%`;
  guide.style.width = `${dimensions.width / width * 100}%`;
  guide.style.height = `${dimensions.height / height * 100}%`;
  $('bounds-width').textContent = label(dimensions.width);
  $('bounds-height').textContent = label(dimensions.height);
}

function updateCalibration(axis) {
  const input = scaleFields[axis];
  if (input.validity.badInput || (input.value && !input.validity.valid)) {
    input.setAttribute('aria-invalid', 'true');
    syncExport();
    return;
  }
  input.setAttribute('aria-invalid', 'false');
  calibration = input.value ? { axis, value: input.valueAsNumber } : null;
  updateScale(input);
  syncExport();
}

function updateViewport() {
  if (!source) return;
  const margin = viewport.clientWidth < 520 ? 20 : 32;
  const ruler = 24;
  const availableWidth = Math.max(1, viewport.clientWidth - ruler - margin * 2);
  const availableHeight = Math.max(1, viewport.clientHeight - ruler - margin * 2);
  const fit = Math.min(availableWidth / source.width, availableHeight / source.height);
  const width = fit * source.width;
  const height = fit * source.height;
  sheet.style.width = `${width}px`;
  sheet.style.height = `${height}px`;
  sheet.style.transform = `translate(${(viewport.clientWidth + ruler - width * zoom) / 2 + pan.x}px, ${(viewport.clientHeight + ruler - height * zoom) / 2 + pan.y}px) scale(${zoom})`;
  $('zoom-value').value = `${Math.round(zoom * 100)}%`;
  $('zoom-in').disabled = zoom >= 4;
  $('zoom-out').disabled = zoom <= 0.5;
  viewport.classList.toggle('is-pannable', zoom > 1);
}

function changeZoom(value) {
  zoom = Math.max(0.5, Math.min(4, value));
  if (zoom <= 1) pan = { x: 0, y: 0 };
  updateViewport();
}

async function openImage(url, file) {
  const ticket = ++loadTicket;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (ticket !== loadTicket) return false;
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error('This image has no drawable area.');
    const limit = Math.min(1, 1800 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * limit));
    canvas.height = Math.max(1, Math.round(height * limit));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data: rgba } = context.getImageData(0, 0, canvas.width, canvas.height);
    clearTimeout(traceTimer);
    startTraceWorker();
    worker.postMessage({ image: { width: canvas.width, height: canvas.height, rgba } }, [rgba.buffer]);
    if (source?.file) URL.revokeObjectURL(source.url);
    source = { file, url, width, height };
    traceResult = null;
    calibration = null;
    $('path-count').textContent = '';
    $('source-preview').src = url;
    $('source-thumb').src = url;
    $('source-name').textContent = file?.name ?? 'courtyard-pavilion.png';
    $('source-size').textContent = `${width} × ${height} px${file ? '' : ' · Sample'}`;
    $('upload-error').hidden = true;
    $('vector-preview').replaceChildren();
    sheet.hidden = false;
    $('compare-slider').value = 50;
    sheet.style.setProperty('--split', '50%');
    setView('vector');
    changeZoom(1);
    showCanvasMessage('Tracing image…');
    updateScale();
    requestTrace();
    return true;
  } catch {
    if (ticket !== loadTicket) return false;
    if (!source) {
      showCanvasMessage('Upload an image to begin.');
      status('Waiting for image');
    }
    if (file) uploadError('This image could not be opened. Try a PNG, JPG, WebP or SVG.');
    return false;
  }
}

function uploadError(message) {
  $('upload-error').textContent = message;
  $('upload-error').hidden = false;
}

async function uploadFile(file) {
  if (!file) return;
  if (file.size > 35 * 1024 * 1024) {
    uploadError('Choose an image smaller than 35 MB.');
    return;
  }
  const url = URL.createObjectURL(file);
  if (!await openImage(url, file)) URL.revokeObjectURL(url);
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function makeCad(payload) {
  return new Promise((resolve, reject) => {
    const cadWorker = new Worker('cad-worker.js', { type: 'module' });
    cadWorker.onmessage = ({ data }) => {
      cadWorker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.file);
    };
    cadWorker.onerror = () => {
      cadWorker.terminate();
      reject(new Error('CAD export failed to start.'));
    };
    cadWorker.postMessage(payload);
  });
}

async function exportDrawing(format) {
  if ($('export').disabled) return;
  const name = (source.file?.name ?? 'courtyard-pavilion').replace(/\.[^.]+$/, '') || 'traceform';
  const result = traceResult;
  const weight = settings.weight.valueAsNumber;
  const scale = calibration;
  const exportUnit = unit;
  const startedAt = generation;
  const mime = { svg: 'image/svg+xml', dxf: 'application/dxf', dwg: 'application/acad' };
  exporting = true;
  syncExport();
  try {
    const contents = format === 'svg' ? svgGeometry(result, { calibration: scale, unit: exportUnit, weight })
      : await makeCad({ result, calibration: scale, unit: exportUnit, format, weight });
    download(new Blob([contents], { type: mime[format] }), `${name}-linework.${format}`);
    if (generation === startedAt) {
      status(`${format.toUpperCase()} downloaded`, 'ready');
      statusTimer = setTimeout(markReady, 2800);
    }
  } catch (error) {
    console.error(error);
    if (generation === startedAt) status(`${format.toUpperCase()} export failed`, 'error');
  } finally {
    exporting = false;
    syncExport();
    $('export').focus({ preventScroll: true });
  }
}

for (const [key, input] of Object.entries(settings)) {
  input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
    if (key === 'weight') { syncSettings(); renderVector(); }
    else requestTrace(input.type === 'range' ? 120 : 0);
  });
}
for (const button of qualityButtons) {
  button.addEventListener('click', () => { setQuality(button.dataset.quality); requestTrace(); });
}
for (const [axis, input] of Object.entries(scaleFields)) {
  input.addEventListener('input', () => updateCalibration(axis));
  input.addEventListener('change', () => {
    if (input.getAttribute('aria-invalid') === 'true') input.reportValidity();
  });
}
$('scale-unit').addEventListener('change', event => {
  const nextUnit = event.target.value;
  if (calibration) calibration.value *= units[unit].millimeters / units[nextUnit].millimeters;
  unit = nextUnit;
  updateScale();
  syncExport();
});
$('show-bounds').addEventListener('change', updateScaleGuide);
$('reset').addEventListener('click', () => {
  for (const [key, value] of Object.entries(defaults)) settings[key].value = value;
  setQuality('basic');
  requestTrace();
});
for (const button of viewButtons) button.addEventListener('click', () => setView(button.dataset.view));
$('compare-slider').addEventListener('input', event => sheet.style.setProperty('--split', `${event.target.value}%`));
$('zoom-in').addEventListener('click', () => changeZoom(zoom * 1.25));
$('zoom-out').addEventListener('click', () => changeZoom(zoom / 1.25));
$('zoom-fit').addEventListener('click', () => changeZoom(1));
for (const id of ['upload', 'replace']) $(id).addEventListener('click', () => $('file').click());
$('file').addEventListener('change', event => {
  uploadFile(event.target.files[0]);
  event.target.value = '';
});
$('export').addEventListener('click', () => showExport(exportMenu.hidden));
for (const button of exportMenu.querySelectorAll('[data-format]')) {
  button.addEventListener('click', () => exportDrawing(button.dataset.format));
}
document.addEventListener('click', event => {
  if (!$('export-control').contains(event.target)) showExport(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !exportMenu.hidden) { showExport(false); $('export').focus(); }
});

viewport.addEventListener('dragenter', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  viewport.classList.add('is-dragover');
});
viewport.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
viewport.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  viewport.classList.toggle('is-dragover', dragDepth > 0);
});
viewport.addEventListener('drop', event => {
  event.preventDefault();
  dragDepth = 0;
  viewport.classList.remove('is-dragover');
  uploadFile(event.dataTransfer.files[0]);
});
viewport.addEventListener('pointerdown', event => {
  if (zoom <= 1 || event.button !== 0 || event.target === $('compare-slider')) return;
  panStart = { x: event.clientX - pan.x, y: event.clientY - pan.y };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add('is-panning');
});
viewport.addEventListener('pointermove', event => {
  if (!panStart) return;
  pan = { x: event.clientX - panStart.x, y: event.clientY - panStart.y };
  updateViewport();
});
viewport.addEventListener('lostpointercapture', () => {
  panStart = null;
  viewport.classList.remove('is-panning');
});
new ResizeObserver(updateViewport).observe(viewport);

syncSettings();
updateScale();
openImage(sample);
