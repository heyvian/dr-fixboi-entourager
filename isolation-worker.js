import * as ort from './vendor/isolation/ort.wasm.min.mjs';

const assets = new URL('./vendor/isolation/', import.meta.url);
const textModelUrl = 'https://huggingface.co/Xenova/clipseg-rd64-refined/resolve/924dc94f85f58739f353f94258b33bc47eae4862/onnx/model_quantized.onnx';
const textModelSize = 139_115_836;
const mean = [0.485, 0.456, 0.406];
const deviation = [0.229, 0.224, 0.225];
const sessionOptions = { executionProviders: ['wasm'], logSeverityLevel: 3 };
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = assets.href;

let encoder;
let decoder;
let textSession;
let tokenizer;
let image;
let imageKey;
let embeddings;
let textPixels;
let textMasks = new Map();
let latestJob;
let queue = Promise.resolve();

self.onmessage = ({ data }) => {
  if (data.image) {
    queue = queue.then(() => {
      image?.close();
      for (const tensor of Object.values(embeddings?.features ?? {})) tensor.dispose();
      textPixels?.dispose();
      image = data.image;
      imageKey = data.imageKey;
      embeddings = null;
      textPixels = null;
      textMasks = new Map();
    });
    return;
  }
  latestJob = data.id;
  queue = queue.then(async () => {
    if (data.id !== latestJob || data.imageKey !== imageKey) return;
    const report = message => self.postMessage({ id: data.id, message });
    try {
      const result = await isolate(data, report);
      if (data.id === latestJob) {
        const buffers = [result.pixels, result.subject, result.removed].filter(Boolean).map(mask => mask.buffer);
        self.postMessage({ id: data.id, result }, buffers);
      }
    } catch (error) {
      if (data.id === latestJob) self.postMessage({ id: data.id, error: error.message });
    }
  });
};

function getPixels(size, width = size, height = size) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const plane = size * size;
  const pixels = new Float32Array(plane * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4;
      const target = y * size + x;
      for (let channel = 0; channel < 3; channel++) {
        pixels[channel * plane + target] = (data[source + channel] / 255 - mean[channel]) / deviation[channel];
      }
    }
  }
  return new ort.Tensor('float32', pixels, [1, 3, size, size]);
}

async function getClickModel(report) {
  if (embeddings) return embeddings;
  if (!encoder || !decoder) {
    report('Loading click model…');
    encoder ??= await ort.InferenceSession.create(new URL('vision_encoder_quantized.onnx', assets).href, sessionOptions);
    decoder ??= await ort.InferenceSession.create(new URL('prompt_encoder_mask_decoder_quantized.onnx', assets).href, sessionOptions);
  }
  report('Reading image for click selection…');
  const fit = 1024 / Math.max(image.width, image.height);
  const width = Math.max(1, Math.round(image.width * fit));
  const height = Math.max(1, Math.round(image.height * fit));
  const pixels = getPixels(1024, width, height);
  try {
    const features = await encoder.run({ pixel_values: pixels });
    embeddings = { features, width, height };
    return embeddings;
  } finally {
    pixels.dispose();
  }
}

async function downloadTextModel(report) {
  report('Downloading text model · 139 MB on first use');
  const response = await fetch(textModelUrl);
  if (!response.ok) throw new Error('The text model download failed. Retry or use click selection.');
  const length = Number(response.headers.get('content-length')) || textModelSize;
  if (!response.body || !Number.isFinite(length)) return new Uint8Array(await response.arrayBuffer());
  const bytes = new Uint8Array(length);
  const reader = response.body.getReader();
  let received = 0;
  let lastPercent = -5;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, received);
    received += value.length;
    const percent = Math.floor(received / length * 100);
    if (percent - lastPercent >= 5) {
      report(`Downloading text model… ${percent}%`);
      lastPercent = percent;
    }
  }
  return bytes.subarray(0, received);
}

async function getTextModel(report) {
  if (!tokenizer) {
    const [{ Tokenizer }, definition, config] = await Promise.all([
      import('./vendor/isolation/tokenizers.mjs'),
      fetch(new URL('clipseg-tokenizer.json', assets)).then(response => response.json()),
      fetch(new URL('clipseg-tokenizer-config.json', assets)).then(response => response.json()),
    ]);
    tokenizer = new Tokenizer(definition, config);
  }
  if (!textSession) {
    const bytes = await downloadTextModel(report);
    report('Starting text model…');
    textSession = await ort.InferenceSession.create(bytes, sessionOptions);
  }
  return textSession;
}

function sampleMask(values, size, x, y, offset = 0) {
  const sx = Math.max(0, Math.min(size - 1, x));
  const sy = Math.max(0, Math.min(size - 1, y));
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const x1 = Math.min(x0 + 1, size - 1), y1 = Math.min(y0 + 1, size - 1);
  const fx = sx - x0, fy = sy - y0;
  return (values[offset + y0 * size + x0] * (1 - fx) + values[offset + y0 * size + x1] * fx) * (1 - fy)
    + (values[offset + y1 * size + x0] * (1 - fx) + values[offset + y1 * size + x1] * fx) * fy;
}

function maskPixels(values, size, output, { offset = 0, width = size, height = size, cutoff = 0 } = {}) {
  const binary = new Uint8Array(output.width * output.height);
  for (let y = 0; y < output.height; y++) {
    for (let x = 0; x < output.width; x++) {
      const value = sampleMask(values, size, (x + 0.5) * width / output.width - 0.5,
        (y + 0.5) * height / output.height - 0.5, offset);
      binary[y * output.width + x] = Number(value > cutoff);
    }
  }
  return binary;
}

async function textMask(phrase, output, report) {
  if (textMasks.has(phrase)) return textMasks.get(phrase);
  const model = await getTextModel(report);
  report('Finding objects from text…');
  textPixels ??= getPixels(352);
  const tokens = tokenizer.encode(phrase).ids;
  const ids = tokens.length > 77 ? [...tokens.slice(0, 76), tokens.at(-1)] : tokens;
  const inputIds = new ort.Tensor('int64', BigInt64Array.from(ids, id => BigInt(id)), [1, ids.length]);
  const attentionMask = new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]);
  try {
    const { logits } = await model.run({ pixel_values: textPixels, input_ids: inputIds, attention_mask: attentionMask });
    try {
      let peak = -Infinity;
      for (const value of logits.data) peak = Math.max(peak, value);
      const coarse = peak > -0.65 ? maskPixels(logits.data, 352, output, { cutoff: Math.min(0, peak - 0.8) })
        : new Uint8Array(output.width * output.height);
      const mask = await refineTextMask(coarse, output, report);
      if (textMasks.size >= 12) textMasks.delete(textMasks.keys().next().value);
      textMasks.set(phrase, mask);
      return mask;
    } finally {
      logits.dispose();
    }
  } finally {
    inputIds.dispose();
    attentionMask.dispose();
  }
}

function bestClickMask(values, iou, points, width, height, output) {
  const size = 256;
  let best = -Infinity;
  let index = 0;
  for (let i = 0; i < iou.length; i++) {
    let score = iou[i];
    for (const { x, y, keep } of points) {
      if (keep === undefined) continue;
      const value = sampleMask(values, size, x * width / 4 - 0.5, y * height / 4 - 0.5, i * size ** 2);
      if ((value > 0) !== keep) score -= 2;
    }
    if (points.every(point => point.keep)) {
      // A click commonly matches both a part and its subject. Prefer the subject when confidence is close.
      let area = 0;
      for (let y = 0; y < output.height; y += 4) {
        for (let x = 0; x < output.width; x += 4) {
          area += Number(sampleMask(values, size, (x + 0.5) / output.width * width / 4 - 0.5,
            (y + 0.5) / output.height * height / 4 - 0.5, i * size ** 2) > 0);
        }
      }
      const fraction = 16 * area / (output.width * output.height);
      score += Math.min(0.13, Math.sqrt(fraction) * 0.58) - Math.max(0, fraction - 0.6);
    }
    if (score > best) { best = score; index = i; }
  }
  return index;
}

async function decodePrompts(promptGroups, output, report, selectMask) {
  const { features, width, height } = await getClickModel(report);
  report('Refining subject edges…');
  const pointCount = promptGroups[0].length;
  const points = promptGroups.flat();
  const coordinates = new ort.Tensor('float32', Float32Array.from(points.flatMap(({ x, y }) => [x * width, y * height])),
    [1, promptGroups.length, pointCount, 2]);
  const labels = new ort.Tensor('int64', BigInt64Array.from(points, point => point.keep ? 1n : 0n), [1, promptGroups.length, pointCount]);
  try {
    const { pred_masks: masks, iou_scores: iou } = await decoder.run({ ...features, input_points: coordinates, input_labels: labels });
    try {
      const index = selectMask(masks.data, iou.data, width, height);
      return maskPixels(masks.data, 256, output, { offset: index * 256 ** 2, width: width / 4, height: height / 4 });
    } finally {
      masks.dispose();
      iou.dispose();
    }
  } finally {
    coordinates.dispose();
    labels.dispose();
  }
}

function clickMask(points, output, report) {
  return decodePrompts([points], output, report,
    (values, iou, width, height) => bestClickMask(values, iou, points, width, height, output));
}

function boxMask(box, output, report, reference) {
  // Evaluate prompts across the box so its center does not have to fall on the subject.
  const samples = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.38, 0.3], [0.62, 0.3], [0.38, 0.7], [0.62, 0.7]];
  const prompts = samples.map(([x, y]) => [{ x: box.x + x * (box.endX - box.x), y: box.y + y * (box.endY - box.y), keep: true }]);
  return decodePrompts(prompts, output, report, (values, iou, width, height) => {
    let best = -Infinity;
    let chosen = 0;
    const boxArea = (box.endX - box.x) * (box.endY - box.y);
    for (let i = 0; i < iou.length; i++) {
      let inside = 0, outside = 0, intersection = 0, union = 0;
      const offset = i * 256 ** 2;
      const anchor = prompts[Math.floor(i / 3)][0];
      if (sampleMask(values, 256, anchor.x * width / 4 - 0.5, anchor.y * height / 4 - 0.5, offset) <= 0) continue;
      for (let y = 0; y < output.height; y += 3) {
        for (let x = 0; x < output.width; x += 3) {
          const nx = (x + 0.5) / output.width, ny = (y + 0.5) / output.height;
          const member = sampleMask(values, 256, nx * width / 4 - 0.5, ny * height / 4 - 0.5, offset) > 0;
          const insideBox = nx >= box.x && nx <= box.endX && ny >= box.y && ny <= box.endY;
          const wanted = reference?.[y * output.width + x];
          inside += Number(member && insideBox);
          outside += Number(member && !insideBox);
          if (reference) {
            intersection += Number(member && wanted);
            union += Number(member || wanted);
          }
        }
      }
      if (!inside) continue;
      const containment = inside / (inside + outside);
      const coverage = Math.min(1, 9 * inside / (boxArea * output.width * output.height));
      const similarity = reference && union ? intersection / union : 0;
      const score = iou[i] * 0.55 + 1.45 * containment + 0.8 * coverage + 2 * similarity;
      if (score > best) { best = score; chosen = i; }
    }
    return chosen;
  });
}

function maskComponents(mask, { width, height }) {
  const seen = new Uint8Array(mask.length);
  const components = [];
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed] || seen[seed]) continue;
    const pixels = [seed];
    seen[seed] = 1;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    for (let i = 0; i < pixels.length; i++) {
      const index = pixels[i];
      const x = index % width, y = Math.floor(index / width);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      const neighbors = [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1, y + 1 < height ? index + width : -1];
      for (const next of neighbors) {
        if (next < 0 || !mask[next] || seen[next]) continue;
        seen[next] = 1;
        pixels.push(next);
      }
    }
    if (pixels.length >= 40) components.push({ pixels, minX, minY, maxX, maxY });
  }
  return components.sort((a, b) => b.pixels.length - a.pixels.length);
}

async function refineTextMask(coarse, output, report) {
  const { width, height } = output;
  const components = maskComponents(coarse, output).slice(0, 3);
  if (!components.length) return coarse;
  const refined = coarse.slice();
  try {
    for (const { pixels, minX, minY, maxX, maxY } of components) {
      const margin = Math.max(3, Math.round(Math.max(maxX - minX, maxY - minY) * 0.06));
      const region = new Uint8Array(coarse.length);
      for (const i of pixels) region[i] = 1;
      const proposal = await boxMask({
        box: true, x: Math.max(0, minX - margin) / width, y: Math.max(0, minY - margin) / height,
        endX: Math.min(width, maxX + 1 + margin) / width, endY: Math.min(height, maxY + 1 + margin) / height,
      }, output, report, region);
      let matched = 0, extent = 0;
      for (let i = 0; i < proposal.length; i++) {
        matched += proposal[i] & region[i];
        extent += proposal[i];
      }
      if (matched / (extent + pixels.length - matched) < 0.34) continue;
      for (const i of pixels) refined[i] = 0;
      for (let i = 0; i < proposal.length; i++) refined[i] |= proposal[i];
    }
    return refined;
  } catch {
    // The text model already produced a mask. Keep it if edge refinement is unavailable.
    return coarse;
  }
}

async function masksFromBoxes(boxes, size, report, mask) {
  if (!boxes.length) return mask;
  const combined = mask ?? new Uint8Array(size.width * size.height);
  for (const box of boxes) {
    const region = await boxMask(box, size, report);
    for (let i = 0; i < region.length; i++) combined[i] |= region[i];
  }
  return combined;
}

async function isolate({ text, points }, report) {
  const fit = 512 / Math.max(image.width, image.height);
  const width = Math.max(1, Math.round(image.width * fit));
  const height = Math.max(1, Math.round(image.height * fit));
  const size = { width, height };
  const textKeep = text.keep ? await textMask(text.keep, size, report) : null;
  const textRemove = text.remove ? await textMask(text.remove, size, report) : null;
  const clicks = points.filter(point => !point.box);
  const boxes = points.filter(point => point.box);
  let clickKeep = clicks.some(point => point.keep) ? await clickMask(clicks, size, report) : null;
  clickKeep = await masksFromBoxes(boxes.filter(point => point.keep), size, report, clickKeep);
  const hasNegativePoint = clicks.some(point => !point.keep);
  // A negative prompt can remove an object from the whole image, a text result, or a drag selection.
  let clickRemove = hasNegativePoint && (text.keep || text.remove || !clickKeep || boxes.length)
    ? await clickMask(clicks.map(point => ({ ...point, keep: !point.keep })), size, report) : null;
  clickRemove = await masksFromBoxes(boxes.filter(point => !point.keep), size, report, clickRemove);
  const pixels = new Uint8Array(width * height);
  const subject = textKeep || clickKeep ? new Uint8Array(pixels.length) : null;
  const removed = textRemove || clickRemove ? new Uint8Array(pixels.length) : null;
  let selected = 0;
  for (let i = 0; i < pixels.length; i++) {
    const keep = Number(Boolean(textKeep?.[i] || clickKeep?.[i] || !subject));
    const remove = Number(Boolean(textRemove?.[i] || clickRemove?.[i]));
    if (subject) subject[i] = keep;
    if (removed) removed[i] = remove;
    pixels[i] = keep * (1 - remove);
    selected += pixels[i];
  }
  return { ...size, pixels, selected, subject, removed };
}
