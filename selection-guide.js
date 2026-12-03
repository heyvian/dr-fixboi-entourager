const emptyText = () => ({ keep: '', remove: '' });
const defaultStatus = 'Click or drag a box to select an object, or describe it in the text panel.';
const $ = id => document.getElementById(id);

export function createSelectionGuide({ image, onModeChange, onMaskChange, onActivityChange }) {
  const tools = [...document.querySelectorAll('[data-isolation-tool]')];
  const surface = $('isolation-surface');
  const canvas = $('isolation-mask');
  const textFields = { keep: $('isolation-keep-text'), remove: $('isolation-remove-text') };
  let enabled = false;
  let worker;
  let prepared;
  let sourceKey = 0;
  let revision = 0;
  let editing = false;
  let activity = null;
  let tool = 'keep';
  let points = [];
  let text = emptyText();
  let mask;
  let applied;
  let cursor = { x: 0.5, y: 0.5 };
  let dragStart;
  const dragBox = $('isolation-drag-box');

  function typedText() {
    return { keep: textFields.keep.value.trim(), remove: textFields.remove.value.trim() };
  }

  function textChanged() {
    const typed = typedText();
    return typed.keep !== text.keep || typed.remove !== text.remove;
  }

  function hasPrompts() {
    return Boolean(points.length || text.keep || text.remove);
  }

  function showStatus(message, error = false) {
    const status = $('isolation-status');
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  function updateControls() {
    const typed = typedText();
    $('isolation-find').disabled = !(typed.keep || typed.remove || text.keep || text.remove)
      || (activity?.kind === 'text' && !textChanged());
    $('isolation-apply').disabled = Boolean(activity) || !mask?.selected || textChanged();
    $('isolation-undo').disabled = !points.length;
    $('isolation-clear').disabled = !hasPrompts() && !textChanged();
  }

  function setActivity(next) {
    activity = next;
    const textBusy = activity?.kind === 'text';
    const percent = textBusy ? activity.percent : undefined;
    $('isolation-text-ring').hidden = !textBusy;
    $('isolation-text-progress').hidden = !textBusy;
    $('isolation-text-stage').textContent = textBusy ? activity.message : '';
    const bar = $('isolation-text-bar');
    bar.hidden = !Number.isFinite(percent);
    if (!bar.hidden) bar.value = percent;
    updateControls();
    onActivityChange();
  }

  function paintMask() {
    canvas.hidden = !mask;
    if (!mask) return;
    canvas.width = mask.width;
    canvas.height = mask.height;
    const context = canvas.getContext('2d');
    const rgba = context.createImageData(mask.width, mask.height);
    for (let i = 0; i < mask.pixels.length; i++) {
      const index = i * 4;
      rgba.data[index] = 20;
      rgba.data[index + 1] = mask.pixels[i] ? 112 : 35;
      rgba.data[index + 2] = mask.pixels[i] ? 190 : 62;
      rgba.data[index + 3] = mask.pixels[i] ? 29 : 169;
    }
    context.putImageData(rgba, 0, 0);
  }

  function position(element, { x, y }) {
    element.style.left = `${x * 100}%`;
    element.style.top = `${y * 100}%`;
  }

  function paintPoints() {
    $('isolation-points').replaceChildren(...points.map(point => {
      const marker = document.createElement('span');
      marker.className = point.box ? 'isolation-box' : 'isolation-point';
      marker.classList.toggle('is-remove', !point.keep);
      if (point.box) positionBox(marker, point);
      else {
        marker.textContent = point.keep ? '+' : '−';
        position(marker, point);
      }
      return marker;
    }));
    position($('isolation-cursor'), cursor);
  }

  function syncView(advanced, hasImage) {
    enabled = advanced && hasImage;
    $('isolation-entry').hidden = !advanced && !applied;
    $('isolation-open').hidden = !advanced;
    $('isolation-open').disabled = !enabled || editing;
    $('isolation-applied').hidden = !applied || editing;
    $('subject-output-field').hidden = !applied?.mask.subject || editing;
    $('isolation-bar').hidden = !editing;
    $('isolation-overlay').hidden = !editing;
    $('text-isolation').hidden = !editing;
  }

  function open() {
    if (!enabled || editing) return;
    editing = true;
    tool = 'keep';
    for (const button of tools) button.setAttribute('aria-pressed', String(button.dataset.isolationTool === tool));
    points = [...(applied?.points ?? [])];
    text = { ...(applied?.text ?? emptyText()) };
    mask = applied?.mask;
    for (const [key, field] of Object.entries(textFields)) field.value = text[key];
    cursor = { x: 0.5, y: 0.5 };
    showStatus(mask ? 'Refine the selection with text or clicks.' : defaultStatus);
    paintPoints();
    paintMask();
    updateControls();
    onModeChange(true);
    surface.focus({ preventScroll: true });
  }

  function close({ focus = false } = {}) {
    if (!editing) return;
    editing = false;
    revision++;
    setActivity(null);
    onModeChange(false);
    if (focus) $('isolation-open').focus({ preventScroll: true });
  }

  function reset() {
    sourceKey++;
    revision++;
    prepared = null;
    editing = false;
    setActivity(null);
    applied = null;
    mask = null;
    points = [];
    text = emptyText();
    $('subject-output').value = 'combined';
    paintMask();
    paintPoints();
  }

  function startWorker() {
    worker = new Worker(new URL('./isolation-worker.js?v=geometry-fit', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.id !== revision || !editing) return;
      if (data.message) {
        showStatus(data.message);
        setActivity({ ...activity, message: data.message, percent: data.percent });
        return;
      }
      if (data.error) {
        const error = text.keep || text.remove
          ? 'Could not finish text selection. Retry the text preview or clear it and use clicks.'
          : 'Could not finish click selection. Try another point or reload the app.';
        showStatus(error, true);
      } else {
        mask = data.result;
        paintMask();
        const percent = mask.selected ? Math.max(1, Math.round(mask.selected / mask.pixels.length * 100)) : 0;
        showStatus(percent ? `${percent}% of the image selected. Refine the mask or trace it.` : 'Nothing selected. Try a different phrase or add a Keep point.');
      }
      setActivity(null);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      prepared = null;
      if (editing) showStatus('The isolation model could not start in this browser.', true);
      setActivity(null);
    };
  }

  async function sendImage(key) {
    await image.decode();
    const scale = Math.min(1, 3000 / Math.max(image.naturalWidth, image.naturalHeight));
    const bitmap = await createImageBitmap(image, {
      resizeWidth: Math.max(1, Math.round(image.naturalWidth * scale)),
      resizeHeight: Math.max(1, Math.round(image.naturalHeight * scale)),
      resizeQuality: 'high',
    });
    if (key !== sourceKey || !worker) { bitmap.close(); return; }
    worker.postMessage({ image: bitmap, imageKey: key }, [bitmap]);
  }

  async function run(kind = 'area') {
    const id = ++revision;
    const key = sourceKey;
    mask = null;
    paintMask();
    if (!hasPrompts()) { showStatus(defaultStatus); setActivity(null); return; }
    const message = kind === 'text' ? 'Starting text selection…' : 'Selecting objects…';
    showStatus(message);
    setActivity({ kind, message });
    try {
      if (!worker) startWorker();
      prepared ??= sendImage(key).catch(error => {
        if (key === sourceKey) prepared = null;
        throw error;
      });
      await prepared;
      if (editing && id === revision && key === sourceKey && worker) {
        worker.postMessage({ id, imageKey: key, text, points });
      }
    } catch {
      if (id !== revision || !editing) return;
      showStatus('Could not prepare this image for isolation. Try re-uploading it.', true);
      setActivity(null);
    }
  }

  $('isolation-open').addEventListener('click', open);
  $('isolation-cancel').addEventListener('click', () => close({ focus: true }));
  $('isolation-undo').addEventListener('click', () => { points.pop(); paintPoints(); run(); });
  $('isolation-clear').addEventListener('click', () => {
    points = [];
    text = emptyText();
    for (const field of Object.values(textFields)) field.value = '';
    paintPoints();
    run();
  });
  $('isolation-apply').addEventListener('click', () => {
    if (!mask?.selected || activity || textChanged()) return;
    applied = { mask, points: [...points], text: { ...text } };
    onMaskChange(true);
    close({ focus: true });
  });
  $('isolation-remove').addEventListener('click', () => {
    applied = null;
    $('subject-output').value = 'combined';
    onMaskChange(true);
  });
  $('subject-output').addEventListener('change', () => onMaskChange(false));
  $('isolation-text-form').addEventListener('submit', event => {
    event.preventDefault();
    text = typedText();
    run('text');
  });
  for (const field of Object.values(textFields)) field.addEventListener('input', updateControls);
  for (const button of tools) button.addEventListener('click', () => {
    tool = button.dataset.isolationTool;
    for (const item of tools) item.setAttribute('aria-pressed', String(item === button));
    surface.focus({ preventScroll: true });
  });
  function positionBox(element, { x, y, endX, endY }) {
    position(element, { x, y });
    element.style.width = `${(endX - x) * 100}%`;
    element.style.height = `${(endY - y) * 100}%`;
  }

  function pointerPosition(event) {
    const bounds = surface.getBoundingClientRect();
    const clamp = value => Math.max(0.001, Math.min(0.999, value));
    return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
  }

  function boxPoint(start, end) {
    return { box: true, keep: tool === 'keep', x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      endX: Math.max(start.x, end.x), endY: Math.max(start.y, end.y) };
  }

  function addPoint(point) {
    if (points.length >= 24) { showStatus('Use Undo selection or Clear to replace one of the 24 prompts.'); return; }
    points.push(point);
    paintPoints();
    run();
  }

  surface.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.stopPropagation();
    surface.setPointerCapture(event.pointerId);
    dragStart = { point: pointerPosition(event), clientX: event.clientX, clientY: event.clientY };
  });
  function isBox(event) {
    return Math.abs(event.clientX - dragStart.clientX) > 8 && Math.abs(event.clientY - dragStart.clientY) > 8;
  }
  surface.addEventListener('pointermove', event => {
    if (!dragStart || !surface.hasPointerCapture(event.pointerId)) return;
    dragBox.hidden = !isBox(event);
    dragBox.classList.toggle('is-remove', tool === 'remove');
    if (!dragBox.hidden) positionBox(dragBox, boxPoint(dragStart.point, pointerPosition(event)));
  });
  surface.addEventListener('pointerup', event => {
    if (!dragStart || !surface.hasPointerCapture(event.pointerId)) return;
    cursor = pointerPosition(event);
    addPoint(isBox(event) ? boxPoint(dragStart.point, cursor) : { ...cursor, keep: tool === 'keep' });
    dragStart = null;
    dragBox.hidden = true;
  });
  surface.addEventListener('lostpointercapture', () => { dragStart = null; dragBox.hidden = true; });
  surface.addEventListener('click', event => {
    if (!event.detail && !event.pointerType) addPoint({ ...cursor, keep: tool === 'keep' });
  });
  surface.addEventListener('keydown', event => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.05 : 0.015;
    const clamp = value => Math.max(0.005, Math.min(0.995, value));
    cursor = { x: clamp(cursor.x + delta[0] * step), y: clamp(cursor.y + delta[1] * step) };
    position($('isolation-cursor'), cursor);
  });
  return {
    syncView, close, reset,
    get editing() { return editing; },
    get activity() { return activity; },
    get mask() { return applied?.mask; },
    get outlineMode() { return applied?.mask.subject ? $('subject-output').value : 'detail'; },
  };
}
