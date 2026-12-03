import { drawingScale, spans, svgGeometry, units } from './geometry.js?v=photo-structure';
import { fitGuides, guideFaces, guideLabel, validGuides, viewNames } from './orthographic.js?v=geometry-fit';
import { createSelectionGuide } from './selection-guide.js?v=geometry-fit';
import { randomSampleDrawing } from './sample-drawing.js?v=cyclists';

const $ = id => document.getElementById(id);
const viewport = $('viewport');
const sheet = $('sheet');
const defaults = { mode: 'auto', fidelity: 72, threshold: 64, weight: 1.2, hatch: 'diagonal', spacing: 8, blend: 50, straightening: 25, smoothing: 0, cleanup: 0 };
const settings = Object.fromEntries(Object.keys(defaults).map(key => [key, $(key)]));
const scaleFields = { width: $('scale-width'), height: $('scale-height') };
const viewButtons = [...document.querySelectorAll('[data-view]')];
const projectionButtons = [...document.querySelectorAll('[data-projection]')];
const ratioFields = { depth: $('depth-ratio'), height: $('height-ratio') };
const qualityButtons = [...document.querySelectorAll('[data-quality]')];
const exportMenu = $('export-formats');
const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const zoomLimits = { min: 0.5, max: 16 };
const rulerSize = 24;

let worker;
let source;
let traceResult;
let calibration;
let experimental = false;
let baseView = 'vector';
let activeProjection = 'front';
let projection;
let editingGuides = false;
let guidePoints;
let projectionScale;
let proportions = {};
let unit = 'mm';
let quality = 'basic';
let generation = 0;
let loadTicket = 0;
let tracePending = false;
let projectionPending = false;
let projectionRequest = 0;
let openingImage = '';
let exporting = '';
let traceTimer;
let statusTimer;
let zoom = 1;
let pan = { x: 0, y: 0 };
let panStart;
const touchPoints = new Map();
let pinching = false;
let pinchFrame;
let dragDepth = 0;

function settingsValues() {
  return Object.fromEntries(Object.entries(settings).map(([key, input]) => [key, input.type === 'range' ? input.valueAsNumber : input.value]));
}

function syncSettings() {
  const values = settingsValues();
  for (const input of Object.values(settings).filter(control => control.type === 'range')) {
    const value = input.valueAsNumber;
    const progress = (value - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100;
    input.style.setProperty('--progress', `${progress}%`);
    $(`${input.id}-value`).value = input === settings.weight || input === settings.spacing ? `${value} px` : `${value}%`;
  }
  $('hybrid-blend').hidden = !values.mode.startsWith('hybrid-');
  $('blend-detail-label').textContent = values.mode === 'hybrid-ink' ? 'Ink strokes' : 'Photo edges';
  const photoMode = ['auto', 'photo', 'structure'].includes(values.mode) || (values.mode === 'hybrid-photo' && values.blend > 0);
  $('straightening-field').hidden = quality !== 'advanced' || !photoMode || selection.outlineMode === 'silhouette';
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

function activeDrawing() {
  return experimental ? projection?.views[activeProjection] : traceResult;
}

function activeCalibration(drawing = activeDrawing()) {
  if (!experimental) return calibration;
  const dimensions = spans(drawing?.bounds);
  const axis = dimensions.width ? 'width' : 'height';
  return projectionScale && dimensions[axis] ? { axis, value: dimensions[axis] * projectionScale } : null;
}

function markReady() {
  const drawing = activeDrawing();
  $('path-count').textContent = '';
  if (selection.editing) { status('Selecting objects'); return; }
  if (editingGuides) { status('Adjusting guides'); return; }
  if (projectionPending) { status('Generating views…'); return; }
  if (!drawing?.bounds) {
    if (experimental && traceResult?.bounds) status('No view generated');
    return;
  }
  const paths = drawing.lines.length + drawing.hatches.length + (drawing.outlines?.length ?? 0);
  $('path-count').textContent = `${formatNumber.format(paths)} paths`;
  status(experimental ? 'View ready' : selection.mask ? 'Selection traced' : 'Trace ready', 'ready');
}

function syncExport() {
  $('export').disabled = !activeDrawing()?.bounds || editingGuides || selection.editing || tracePending || projectionPending || openingImage || exporting
    || Object.values(scaleFields).some(input => input.getAttribute('aria-invalid') === 'true');
  if ($('export').disabled) showExport(false);
  $('export-label').textContent = exporting ? 'Exporting…' : 'Export';
  $('export-ring').hidden = !exporting;
  $('export-icon').hidden = Boolean(exporting);
  syncActivity();
}

function syncActivity() {
  const selectionJob = selection.activity;
  const message = openingImage || selectionJob?.message || (exporting ? `Preparing ${exporting.toUpperCase()}…` : '')
    || (tracePending ? 'Tracing image…' : '') || (projectionPending ? 'Generating views…' : '');
  $('workspace-progress').hidden = !message;
  $('workspace-progress-label').textContent = message;
  const bar = $('workspace-progress-bar');
  bar.hidden = Boolean(openingImage) || !Number.isFinite(selectionJob?.percent);
  if (!bar.hidden) bar.value = selectionJob.percent;
  $('vector-preview').setAttribute('aria-busy', String(Boolean(openingImage || tracePending || projectionPending)));
}

function showExport(show) {
  exportMenu.hidden = !show;
  $('export').setAttribute('aria-expanded', String(show));
}

function startTraceWorker() {
  worker?.terminate();
  worker = new Worker('trace-worker.js?v=straightening');
  worker.onmessage = ({ data }) => {
    if (data.kind === 'projection') {
      if (data.id !== projectionRequest) return;
      projectionPending = false;
      projection = data.result;
      markReady();
      if (data.error) status('Could not generate views', 'error');
      renderWorkspace();
      return;
    }
    if (data.id !== generation) return;
    tracePending = false;
    if (data.error) {
      traceResult = null;
      projection = null;
      status('Trace failed', 'error');
      showCanvasMessage('Try another image or reset the trace settings.');
    } else {
      traceResult = data.result;
      if (traceResult.bounds && calibration && !spans(traceResult.bounds)[calibration.axis]) calibration = null;
      if (traceResult.bounds) {
        generateProjection();
        markReady();
        showCanvasMessage('');
      } else {
        projection = null;
        $('path-count').textContent = '';
        status('No linework found');
        showCanvasMessage(selection.mask ? 'Refine the selection or try a different subject trace.' : 'Try increasing the threshold or changing the trace mode.');
      }
    }
    renderWorkspace();
  };
  worker.onerror = () => {
    tracePending = false;
    projectionPending = false;
    $('path-count').textContent = '';
    traceResult = null;
    projection = null;
    status('Trace failed', 'error');
    showCanvasMessage('The trace could not run. Try uploading the image again.');
    renderWorkspace();
  };
}

function requestTrace(delay = 0) {
  const values = syncSettings();
  if (!source) return;
  const id = ++generation;
  clearTimeout(traceTimer);
  tracePending = true;
  projectionRequest++;
  projectionPending = false;
  $('canvas-message').hidden = true;
  syncExport();
  status('Tracing…');
  const payload = { id, settings: { ...values, quality, outlineMode: selection.outlineMode }, selection: selection.mask };
  traceTimer = setTimeout(() => worker.postMessage(payload), delay);
}

function showCanvasMessage(message) {
  $('canvas-message').textContent = message;
  $('canvas-message').hidden = !message || viewport.dataset.mode === 'original';
}

function setView(view) {
  baseView = view;
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  renderWorkspace();
}

function setQuality(value) {
  quality = value;
  for (const button of qualityButtons) button.setAttribute('aria-pressed', String(button.dataset.quality === quality));
  $('advanced-help').hidden = quality !== 'advanced';
  if (quality !== 'advanced') selection.close();
  selection.syncView(quality === 'advanced', Boolean(source));
}

function renderVector() {
  const drawing = activeDrawing();
  const label = experimental ? viewNames[activeProjection] : 'Traced SVG linework';
  $('vector-preview').setAttribute('aria-label', drawing?.inferred ? `${label}, inferred` : label);
  $('vector-preview').innerHTML = drawing ? svgGeometry(drawing, { preview: true, weight: settings.weight.valueAsNumber }) : '';
}

function updateScale(except) {
  const bounds = activeDrawing()?.bounds;
  const scale = activeCalibration();
  const dimensions = spans(bounds);
  const factor = drawingScale(bounds, scale);
  for (const [axis, input] of Object.entries(scaleFields)) {
    input.disabled = editingGuides || selection.editing || !dimensions[axis];
    if (input === except) continue;
    input.setAttribute('aria-invalid', 'false');
    input.value = scale && dimensions[axis] ? `${Number((dimensions[axis] * factor).toPrecision(9))}` : '';
    input.placeholder = dimensions[axis] ? 'Set size' : '—';
  }
  updateScaleGuide();
}

function updateScaleGuide() {
  const guide = $('bounds');
  const drawing = activeDrawing();
  const bounds = drawing?.bounds;
  guide.hidden = !bounds || editingGuides || selection.editing || !$('show-bounds').checked || viewport.dataset.mode === 'original';
  if (guide.hidden) return;
  const { width, height } = drawing;
  const dimensions = spans(bounds);
  const reference = activeCalibration(drawing);
  const scale = drawingScale(bounds, reference);
  const suffix = reference ? unit : experimental ? 'units' : 'px';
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
  if (experimental) {
    projectionScale = input.value ? input.valueAsNumber / spans(activeDrawing().bounds)[axis] : null;
  } else {
    calibration = input.value ? { axis, value: input.valueAsNumber } : null;
  }
  updateScale(input);
  syncExport();
}

function viewportCenter() {
  return { x: (viewport.clientWidth + rulerSize) / 2, y: (viewport.clientHeight + rulerSize) / 2 };
}

function viewportPoint(event) {
  const bounds = viewport.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function canPan() {
  return zoom !== 1 || pan.x !== 0 || pan.y !== 0;
}

function limitPan(panOffset, viewSize, drawingSize) {
  // Always keep enough of the sheet in view to find it again after panning.
  const visible = Math.min(48, viewSize / 2, drawingSize / 2);
  const limit = Math.max(0, (viewSize + drawingSize) / 2 - visible);
  return Math.max(-limit, Math.min(limit, panOffset));
}

function updateViewport() {
  if (!source) return;
  const margin = viewport.clientWidth < 520 || viewport.clientHeight < 400 ? 20 : 32;
  const viewportWidth = viewport.clientWidth - rulerSize;
  const viewportHeight = viewport.clientHeight - rulerSize;
  const availableWidth = Math.max(1, viewportWidth - margin * 2);
  const availableHeight = Math.max(1, viewportHeight - margin * 2);
  const drawing = experimental && !editingGuides && !selection.editing ? activeDrawing() : null;
  const size = drawing ?? source;
  const fit = Math.min(availableWidth / size.width, availableHeight / size.height);
  const width = fit * size.width;
  const height = fit * size.height;
  const center = viewportCenter();
  pan.x = limitPan(pan.x, viewportWidth, width * zoom);
  pan.y = limitPan(pan.y, viewportHeight, height * zoom);
  sheet.style.width = `${width}px`;
  sheet.style.height = `${height}px`;
  sheet.style.transform = `translate(${center.x - width * zoom / 2 + pan.x}px, ${center.y - height * zoom / 2 + pan.y}px) scale(${zoom})`;
  $('zoom-value').value = `${Math.round(zoom * 100)}%`;
  $('zoom-in').disabled = zoom >= zoomLimits.max;
  $('zoom-out').disabled = zoom <= zoomLimits.min;
  viewport.classList.toggle('is-pannable', canPan());
}

function changeZoom(value, anchor = viewportCenter(), target = anchor) {
  if (!source) return;
  const next = Math.max(zoomLimits.min, Math.min(zoomLimits.max, value));
  const factor = next / zoom;
  const center = viewportCenter();
  pan = {
    x: target.x - center.x - (anchor.x - center.x - pan.x) * factor,
    y: target.y - center.y - (anchor.y - center.y - pan.y) * factor,
  };
  zoom = next;
  updateViewport();
}

function fitViewport() {
  zoom = 1;
  pan = { x: 0, y: 0 };
  updateViewport();
}

async function openImage(url, file, example) {
  const ticket = ++loadTicket;
  openingImage = example ? 'Preparing sample…' : 'Opening image…';
  status(openingImage);
  syncExport();
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (ticket !== loadTicket) return false;
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error('This image has no drawable area.');
    const limit = Math.min(1, 2200 / Math.max(width, height));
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
    if (source) URL.revokeObjectURL(source.url);
    if (!source?.file) $('source-view').value = example ? 'front' : 'corner';
    source = { file, url, width, height, example };
    selection.reset();
    traceResult = null;
    calibration = null;
    projection = null;
    guidePoints = null;
    editingGuides = false;
    projectionScale = null;
    proportions = {};
    $('path-count').textContent = '';
    $('source-preview').src = url;
    $('source-thumb').src = url;
    $('source-preview').alt = example?.alt ?? 'Original source image';
    $('source-name').textContent = file?.name ?? example.label;
    $('source-size').textContent = `${width} × ${height} px${file ? '' : ' · Sample'}`;
    $('upload-error').hidden = true;
    $('vector-preview').replaceChildren();
    sheet.hidden = false;
    $('compare-slider').value = 50;
    sheet.style.setProperty('--split', '50%');
    setView('vector');
    fitViewport();
    showCanvasMessage('');
    updateScale();
    requestTrace();
    return true;
  } catch {
    if (ticket !== loadTicket) return false;
    if (!source) {
      showCanvasMessage('Upload an image to begin.');
      status('Waiting for image');
    }
    if (source) {
      if (tracePending) status('Tracing…');
      else if (projectionPending) status('Generating views…');
      else if (activeDrawing()?.bounds) markReady();
      else status('No linework found');
    }
    if (file) uploadError('This image could not be opened. Try a PNG, JPG, WebP or SVG.');
    return false;
  } finally {
    if (ticket === loadTicket) {
      openingImage = '';
      syncExport();
    }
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

function makeExport(payload) {
  return new Promise((resolve, reject) => {
    const cadWorker = new Worker('cad-worker.js?v=photo-structure', { type: 'module' });
    cadWorker.onmessage = ({ data }) => {
      cadWorker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.file);
    };
    cadWorker.onerror = () => {
      cadWorker.terminate();
      reject(new Error('Export failed to start.'));
    };
    cadWorker.postMessage(payload);
  });
}

async function exportDrawing(format) {
  if ($('export').disabled) return;
  const name = (source.file?.name ?? source.example?.label ?? 'traceform').replace(/\.[^.]+$/, '') || 'traceform';
  const result = activeDrawing();
  const weight = settings.weight.valueAsNumber;
  const scale = activeCalibration(result);
  const suffix = experimental ? `${activeProjection}${result.inferred ? '-inferred' : ''}` : 'linework';
  const exportUnit = unit;
  const startedAt = generation;
  const mime = { svg: 'image/svg+xml', dxf: 'application/dxf', dwg: 'application/acad' };
  exporting = format;
  status(`Preparing ${format.toUpperCase()}…`);
  syncExport();
  try {
    const contents = await makeExport({ result, calibration: scale, unit: exportUnit, format, weight });
    download(new Blob([contents], { type: mime[format] }), `${name}-${suffix}.${format}`);
    if (generation === startedAt) {
      status(`${format.toUpperCase()} downloaded`, 'ready');
      statusTimer = setTimeout(markReady, 2800);
    }
  } catch (error) {
    console.error(error);
    if (generation === startedAt) status(`${format.toUpperCase()} export failed`, 'error');
  } finally {
    exporting = '';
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
  const rate = units[unit].millimeters / units[nextUnit].millimeters;
  if (calibration) calibration.value *= rate;
  if (projectionScale) projectionScale *= rate;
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
$('zoom-fit').addEventListener('click', fitViewport);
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
  if (event.key !== 'Escape') return;
  if (!exportMenu.hidden) { showExport(false); $('export').focus(); }
  else selection.close({ focus: true });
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
viewport.addEventListener('wheel', event => {
  if (!source || !event.deltaY) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
  const delta = Math.max(-150, Math.min(150, event.deltaY * unit));
  // Trackpad pinches arrive as control-modified wheel events in Chromium and Firefox.
  changeZoom(zoom * Math.exp(-delta / (event.ctrlKey ? 95 : 320)), viewportPoint(event));
}, { passive: false });

viewport.addEventListener('keydown', event => {
  if (event.target !== viewport || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === '=' || event.key === '+') changeZoom(zoom * 1.25);
  else if (event.key === '-') changeZoom(zoom / 1.25);
  else if (event.key === '0') fitViewport();
  else {
    const direction = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!direction || !canPan()) return;
    const distance = event.shiftKey ? 72 : 24;
    pan.x += direction[0] * distance;
    pan.y += direction[1] * distance;
    updateViewport();
  }
  event.preventDefault();
});

function stopPan() {
  panStart = null;
  viewport.classList.remove('is-panning');
}

function getPinchFrame() {
  const [first, second] = touchPoints.values();
  if (!second) return null;
  const distance = Math.hypot(first.x - second.x, first.y - second.y);
  return { distance: Math.max(1, distance), center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 } };
}

// Observe touches in capture phase so a pinch can also begin over the selection or split controls.
viewport.addEventListener('pointerdown', event => {
  if (!source || event.pointerType !== 'touch') return;
  touchPoints.set(event.pointerId, viewportPoint(event));
  if (touchPoints.size < 2 && !pinching) return;
  pinching = true;
  pinchFrame = getPinchFrame();
  stopPan();
  for (const pointerId of touchPoints.keys()) viewport.setPointerCapture(pointerId);
  event.stopPropagation();
}, true);
viewport.addEventListener('pointermove', event => {
  if (!touchPoints.has(event.pointerId)) return;
  touchPoints.set(event.pointerId, viewportPoint(event));
  if (!pinching) return;
  const next = getPinchFrame();
  if (pinchFrame && next) changeZoom(zoom * next.distance / pinchFrame.distance, pinchFrame.center, next.center);
  pinchFrame = next;
  event.stopPropagation();
}, true);
function endTouch(event) {
  if (!touchPoints.delete(event.pointerId) || !pinching) return;
  pinchFrame = getPinchFrame();
  pinching = touchPoints.size > 0;
  event.stopPropagation();
}
viewport.addEventListener('pointerup', endTouch, true);
viewport.addEventListener('pointercancel', endTouch, true);
// Preserve one-finger page scrolling at fit while claiming two-finger gestures for the drawing.
for (const type of ['touchstart', 'touchmove']) {
  viewport.addEventListener(type, event => {
    if (pinching && event.cancelable) event.preventDefault();
  }, { passive: false });
}

viewport.addEventListener('pointerdown', event => {
  const middleButton = event.button === 1;
  if (!source || !canPan() || (!middleButton && (event.button !== 0 || event.target === $('compare-slider')))) return;
  if (middleButton) event.preventDefault();
  panStart = { id: event.pointerId, x: event.clientX - pan.x, y: event.clientY - pan.y };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add('is-panning');
});
viewport.addEventListener('pointermove', event => {
  if (panStart?.id !== event.pointerId) return;
  pan = { x: event.clientX - panStart.x, y: event.clientY - panStart.y };
  updateViewport();
});
viewport.addEventListener('lostpointercapture', event => {
  if (panStart?.id === event.pointerId) stopPan();
});
new ResizeObserver(updateViewport).observe(viewport);

function generateProjection() {
  const id = ++projectionRequest;
  projectionPending = false;
  if (!experimental || !traceResult?.bounds || tracePending) return;
  const sourceView = $('source-view').value;
  guidePoints ??= fitGuides(traceResult, sourceView);
  const options = { points: guidePoints, sourceView, ...proportions };
  projectionPending = true;
  worker.postMessage({ kind: 'projection', id, options });
}

function renderWorkspace() {
  const drawing = activeDrawing();
  const selecting = selection.editing;
  viewport.dataset.mode = selecting ? 'isolation' : experimental ? (editingGuides ? 'guides' : 'orthographic') : baseView;
  $('preview-label').textContent = selecting ? 'Guide the drawing' : experimental ? (editingGuides ? 'Source guides' : 'Orthographic views') : 'Preview';
  $('experimental').setAttribute('aria-pressed', String(experimental));
  $('trace-views').hidden = experimental || selecting;
  $('orthographic-views').hidden = !experimental || selecting;
  $('projection-bar').hidden = !experimental || selecting;
  $('projection-settings').hidden = !experimental || selecting;
  selection.syncView(quality === 'advanced', Boolean(source));
  $('edit-guides').disabled = !guidePoints || !traceResult?.bounds;
  $('edit-guides').setAttribute('aria-pressed', String(editingGuides));
  $('edit-guide-label').textContent = editingGuides ? 'Apply guides' : 'Adjust guides';
  $('fit-guides').hidden = !editingGuides;
  $('face-guides').hidden = !editingGuides || !guidePoints;
  $('canvas-message').hidden = !$('canvas-message').textContent || ['original', 'guides', 'isolation'].includes(viewport.dataset.mode);
  for (const button of projectionButtons) button.setAttribute('aria-pressed', String(button.dataset.projection === activeProjection));
  if (experimental) {
    const description = $('projection-description');
    if (editingGuides) description.textContent = 'Place the handles on the outer corners of the visible faces.';
    else if (projectionPending) description.textContent = 'Generating views…';
    else if (!drawing) description.textContent = 'Load an image with visible outer edges to estimate views.';
    else if (drawing.inferred) description.textContent = `${viewNames[activeProjection]} · Inferred outline`;
    else description.textContent = `${activeProjection === 'plan' ? 'Roof plan' : viewNames[activeProjection]} · Traced from the source`;
    for (const [name, input] of Object.entries(ratioFields)) {
      input.disabled = !projection;
      input.value = projection ? String(Number((projection[`${name}Ratio`] * 100).toFixed(1))) : '';
    }
  }
  if (editingGuides && guidePoints) renderGuides();
  renderVector();
  updateScale();
  updateViewport();
  syncExport();
}

function renderGuides() {
  const sourceView = $('source-view').value;
  $('guide-lines').innerHTML = Object.values(guideFaces(guidePoints, sourceView)).map(quad =>
    `<polygon points="${quad.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')}"/>`).join('');
  const handles = $('guide-handles');
  if (handles.childElementCount !== guidePoints.length) {
    handles.replaceChildren(...guidePoints.map((_, index) => createGuideHandle(index)));
  }
  for (const [index, [x, y]] of guidePoints.entries()) {
    const handle = handles.children[index];
    const label = guideLabel(sourceView, index);
    handle.style.left = `${x * 100}%`;
    handle.style.top = `${y * 100}%`;
    handle.title = label;
    handle.setAttribute('aria-label', label);
  }
}

function moveGuide(index, x, y) {
  const next = [...guidePoints];
  next[index] = [Math.min(0.998, Math.max(0.002, x)), Math.min(0.998, Math.max(0.002, y))];
  if (!validGuides(next, $('source-view').value)) return;
  guidePoints = next;
  renderGuides();
}

function createGuideHandle(index) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'guide-handle';
  handle.textContent = `${index + 1}`;
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    const box = sheet.getBoundingClientRect();
    moveGuide(index, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  });
  handle.addEventListener('keydown', event => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const [x, y] = guidePoints[index];
    const step = event.shiftKey ? 10 : 1;
    moveGuide(index, x + delta[0] * step / source.width, y + delta[1] * step / source.height);
  });
  return handle;
}

function refreshWorkspace() {
  generateProjection();
  if (!tracePending) markReady();
  renderWorkspace();
}

$('experimental').addEventListener('click', () => {
  selection.close();
  experimental = !experimental;
  editingGuides = false;
  fitViewport();
  refreshWorkspace();
});
for (const button of projectionButtons) button.addEventListener('click', () => {
  activeProjection = button.dataset.projection;
  const wasEditing = editingGuides;
  editingGuides = false;
  fitViewport();
  if (wasEditing) refreshWorkspace();
  else {
    if (!tracePending) markReady();
    renderWorkspace();
  }
});
$('source-view').addEventListener('change', () => {
  guidePoints = null;
  proportions = {};
  activeProjection = $('source-view').value === 'top' ? 'plan' : 'front';
  fitViewport();
  refreshWorkspace();
});
for (const [name, input] of Object.entries(ratioFields)) input.addEventListener('change', () => {
  if (input.value && !input.reportValidity()) return;
  if (input.value) proportions[name] = input.valueAsNumber / 100;
  else delete proportions[name];
  refreshWorkspace();
});
$('edit-guides').addEventListener('click', () => {
  editingGuides = !editingGuides;
  fitViewport();
  refreshWorkspace();
});
$('fit-guides').addEventListener('click', () => {
  guidePoints = null;
  refreshWorkspace();
});

const selection = createSelectionGuide({
  image: $('source-preview'),
  onActivityChange: syncActivity,
  onModeChange(editing) {
    if (editing) editingGuides = false;
    fitViewport();
    if (!tracePending) markReady();
    renderWorkspace();
  },
  onMaskChange(boundsChanged) {
    if (boundsChanged) {
      calibration = null;
      projectionScale = null;
      guidePoints = null;
    }
    requestTrace();
    renderWorkspace();
  },
});

syncSettings();
updateScale();
const example = randomSampleDrawing();
openImage(example.url, null, example);
