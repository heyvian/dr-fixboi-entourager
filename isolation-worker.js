import * as ort from './vendor/isolation/ort.wasm.min.mjs';
import { refineSelection } from './selection-detail.js?v=geometry-fit';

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
let sourcePixels;
let textMasks = new Map();
let boxMasks = new Map();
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
      sourcePixels = null;
      textMasks = new Map();
      boxMasks = new Map();
    });
    return;
  }
  latestJob = data.id;
  queue = queue.then(async () => {
    if (data.id !== latestJob || data.imageKey !== imageKey) return;
    const report = (message, percent) => self.postMessage({ id: data.id, message, percent });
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

function readImagePixels(width, height, crop) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  if (crop) {
    const { x, y, width: cropWidth, height: cropHeight } = crop;
    context.drawImage(image, x * image.width, y * image.height, cropWidth * image.width, cropHeight * image.height, 0, 0, width, height);
  } else {
    context.drawImage(image, 0, 0, width, height);
  }
  return context.getImageData(0, 0, width, height).data;
}

function getPixels(size, width = size, height = size, crop) {
  const data = readImagePixels(width, height, crop);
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

async function getClickModel(report, crop) {
  if (!crop && embeddings) return embeddings;
  if (!encoder || !decoder) {
    report('Loading click model…');
    encoder ??= await ort.InferenceSession.create(new URL('vision_encoder_quantized.onnx', assets).href, sessionOptions);
    decoder ??= await ort.InferenceSession.create(new URL('prompt_encoder_mask_decoder_quantized.onnx', assets).href, sessionOptions);
  }
  report(crop ? 'Reading a high-resolution crop…' : 'Reading image for click selection…');
  const sourceWidth = image.width * (crop?.width ?? 1);
  const sourceHeight = image.height * (crop?.height ?? 1);
  const fit = 1024 / Math.max(sourceWidth, sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * fit));
  const height = Math.max(1, Math.round(sourceHeight * fit));
  const pixels = getPixels(1024, width, height, crop);
  try {
    const features = await encoder.run({ pixel_values: pixels });
    const result = { features, width, height };
    if (!crop) embeddings = result;
    return result;
  } finally {
    pixels.dispose();
  }
}

async function downloadTextModel(report) {
  report('Downloading text model · 139 MB on first use', 0);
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
    const percent = Math.min(100, Math.floor(received / length * 100));
    if (percent - lastPercent >= 5) {
      report(`Downloading text model… ${percent}%`, percent);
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
      if (textMasks.size >= Math.min(12, Math.floor(18_000_000 / mask.length))) textMasks.delete(textMasks.keys().next().value);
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
  const scores = Array.from(iou, (confidence, i) => {
    let score = confidence;
    for (const { x, y, keep } of points) {
      if (keep === undefined) continue;
      const value = sampleMask(values, size, x * width / 4 - 0.5, y * height / 4 - 0.5, i * size ** 2);
      if ((value > 0) !== keep) score -= 2;
    }
    return score;
  });
  if (points.every(point => point.keep)) {
    // SlimSAM proposes a few overlapping objects, such as a climber and their
    // shirt. Prefer the larger subject when it contains a similarly likely part.
    const counts = new Uint32Array(1 << scores.length);
    const step = Math.max(1, Math.ceil(Math.max(output.width, output.height) / 192));
    for (let y = 0; y < output.height; y += step) {
      for (let x = 0; x < output.width; x += step) {
        let membership = 0;
        for (let i = 0; i < scores.length; i++) {
          const value = sampleMask(values, size, (x + 0.5) / output.width * width / 4 - 0.5,
            (y + 0.5) / output.height * height / 4 - 0.5, i * size ** 2);
          if (value > 0) membership |= 1 << i;
        }
        counts[membership]++;
      }
    }
    const area = bits => counts.reduce((sum, count, membership) => (membership & bits) === bits ? sum + count : sum, 0);
    const total = area(0);
    const areas = scores.map((_, i) => area(1 << i));
    const preference = scores.map((score, i) => {
      const fraction = areas[i] / total;
      let bonus = 0;
      for (const [j, part] of areas.entries()) {
        if (!part || fraction > 0.65 || scores[j] - score > 0.12) continue;
        const ratio = areas[i] / part;
        if (ratio >= 1.6 && ratio <= 8 && area((1 << i) | (1 << j)) >= 0.8 * part) bonus = 0.11;
      }
      return bonus - Math.max(0, fraction - 0.65);
    });
    for (let i = 0; i < scores.length; i++) scores[i] += preference[i];
  }
  return scores.indexOf(Math.max(...scores));
}

async function decodePrompts(promptGroups, output, report, selectMask, crop) {
  const { features, width, height } = await getClickModel(report, crop);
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
    if (crop) for (const tensor of Object.values(features)) tensor.dispose();
  }
}

async function clickMask(points, output, report) {
  const seed = await decodePrompts([points], output, report,
    (values, iou, width, height) => bestClickMask(values, iou, points, width, height, output));
  const { width, height } = output;
  let left = width, right = 0, top = height, bottom = 0;
  for (let i = 0; i < seed.length; i++) {
    if (!seed[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x + 1);
    top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right - left < 8 || bottom - top < 8 || (right - left) * (bottom - top) > width * height * 0.6) return seed;
  const detail = await boxMask({ x: left / width, endX: right / width, y: top / height, endY: bottom / height },
    output, report, seed).catch(() => seed);
  const conflicts = points.some(({ x, y, keep }) => {
    const i = Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width));
    return Boolean(seed[i]) === keep && Boolean(detail[i]) !== keep;
  });
  return conflicts ? seed : detail;
}

function interiorPrompts(mask, { width, height }) {
  const alongX = width > height;
  const length = alongX ? width : height;
  const bands = Array.from({ length: 3 }, () => ({ x: 0, y: 0, count: 0, distance: Infinity }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const band = bands[Math.floor(3 * (alongX ? x : y) / length)];
      band.x += x;
      band.y += y;
      band.count++;
    }
  }
  for (const band of bands) {
    if (!band.count) continue;
    band.x /= band.count;
    band.y /= band.count;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      const band = bands[Math.floor(3 * (alongX ? x : y) / length)];
      const interior = x > 0 && y > 0 && x + 1 < width && y + 1 < height
        && mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width];
      const distance = (x - band.x) ** 2 + (y - band.y) ** 2 + (interior ? 0 : 36);
      if (distance < band.distance) {
        band.distance = distance;
        band.point = { x: (x + 0.5) / width, y: (y + 0.5) / height, keep: true };
      }
    }
  }
  const total = bands.reduce((sum, band) => sum + band.count, 0);
  return bands.filter(band => band.count >= Math.max(1, total * 0.07)).map(band => band.point);
}

function boxMaskInFrame(box, output, report, reference, crop) {
  // Evaluate prompts across the box so its center does not have to fall on the subject.
  const samples = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.38, 0.3], [0.62, 0.3], [0.38, 0.7], [0.62, 0.7]];
  const anchors = reference ? interiorPrompts(reference, output) : [];
  const prompts = anchors.length ? [anchors] : samples.map(([x, y]) => [
    { x: box.x + x * (box.endX - box.x), y: box.y + y * (box.endY - box.y), keep: true },
  ]);
  return decodePrompts(prompts, output, report, (values, iou, width, height) => {
    let best = -Infinity;
    let chosen = 0;
    const boxArea = (box.endX - box.x) * (box.endY - box.y);
    const step = Math.max(1, Math.ceil(Math.max(output.width, output.height) / 180));
    for (let i = 0; i < iou.length; i++) {
      let inside = 0, outside = 0, intersection = 0, union = 0;
      const offset = i * 256 ** 2;
      const missedPrompts = prompts[Math.floor(i / 3)].filter(anchor =>
        sampleMask(values, 256, anchor.x * width / 4 - 0.5, anchor.y * height / 4 - 0.5, offset) <= 0).length;
      for (let y = 0; y < output.height; y += step) {
        for (let x = 0; x < output.width; x += step) {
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
      const coverage = Math.min(1, step ** 2 * inside / (boxArea * output.width * output.height));
      const similarity = reference && union ? intersection / union : 0;
      const score = iou[i] * 0.55 + 1.45 * containment + 0.8 * coverage + 2 * similarity - 2 * missedPrompts;
      if (score > best) { best = score; chosen = i; }
    }
    return chosen;
  }, crop);
}

async function boxMask(box, output, report, reference) {
  const { width, height } = output;
  const padX = Math.max(0.015, (box.endX - box.x) * 0.32);
  const padY = Math.max(0.015, (box.endY - box.y) * 0.32);
  const left = Math.max(0, Math.floor((box.x - padX) * width));
  const top = Math.max(0, Math.floor((box.y - padY) * height));
  const right = Math.min(width, Math.ceil((box.endX + padX) * width));
  const bottom = Math.min(height, Math.ceil((box.endY + padY) * height));
  const cropWidth = right - left, cropHeight = bottom - top;
  if (cropWidth >= width * 0.88 && cropHeight >= height * 0.88) return boxMaskInFrame(box, output, report, reference);
  // Identify the object in context first, then use that mask to guide the close-up.
  const seed = reference ?? await boxMaskInFrame(box, output, report);
  const crop = { x: left / width, y: top / height, width: cropWidth / width, height: cropHeight / height };
  const localBox = { x: (box.x - crop.x) / crop.width, y: (box.y - crop.y) / crop.height,
    endX: (box.endX - crop.x) / crop.width, endY: (box.endY - crop.y) / crop.height };
  const localReference = new Uint8Array(cropWidth * cropHeight);
  for (let y = top; y < bottom; y++) {
    localReference.set(seed.subarray(y * width + left, y * width + right), (y - top) * cropWidth);
  }
  const detail = await boxMaskInFrame(localBox, { width: cropWidth, height: cropHeight }, report, localReference, crop);
  const result = new Uint8Array(width * height);
  for (let y = top; y < bottom; y++) {
    const offset = (y - top) * cropWidth;
    result.set(detail.subarray(offset, offset + cropWidth), y * width + left);
  }
  let intersection = 0, union = 0, kept = 0;
  for (let i = 0; i < result.length; i++) {
    intersection += result[i] & seed[i];
    union += result[i] | seed[i];
    kept += seed[i];
  }
  // An overly tight crop can identify a part of the object instead of the whole subject.
  if (!kept) return result;
  if (intersection <= 0.48 * union || intersection <= 0.67 * kept) return seed;
  // The full-image prediction knows which gaps belong to the background. Let the
  // close-up improve the edges without filling gaps that are much wider than a mask pixel.
  if (!reference) constrainAddedPixels(result, seed, width, height);
  return result;
}

function constrainAddedPixels(result, seed, width, height) {
  const margin = Math.max(2, Math.round(Math.max(width, height) / 256));
  const distance = seed.map(value => value ? 0 : margin + 1);
  for (let i = 0; i < distance.length; i++) {
    if (i % width) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
    if (i >= width) distance[i] = Math.min(distance[i], distance[i - width] + 1);
  }
  for (let i = distance.length - 1; i >= 0; i--) {
    if (i % width !== width - 1) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
    if (i + width < distance.length) distance[i] = Math.min(distance[i], distance[i + width] + 1);
    if (distance[i] > margin) result[i] = 0;
  }
}

function maskComponents(mask, { width, height }) {
  const seen = new Uint8Array(mask.length);
  const components = [];
  const minimumArea = Math.max(16, Math.round(40 * (Math.max(width, height) / 512) ** 2));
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
    if (pixels.length >= minimumArea) components.push({ pixels, minX, minY, maxX, maxY });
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
    const key = [box.x, box.y, box.endX, box.endY].join(',');
    let region = boxMasks.get(key);
    if (!region) {
      region = await boxMask(box, size, report);
      if (boxMasks.size >= Math.min(6, Math.floor(18_000_000 / region.length))) boxMasks.delete(boxMasks.keys().next().value);
      boxMasks.set(key, region);
    }
    for (let i = 0; i < region.length; i++) combined[i] |= region[i];
  }
  return combined;
}

async function isolate({ text, points }, report) {
  const fit = Math.min(1, 3000 / Math.max(image.width, image.height));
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
  let subject = textKeep || clickKeep ? new Uint8Array(pixels.length) : null;
  let removed = textRemove || clickRemove ? new Uint8Array(pixels.length) : null;
  for (let i = 0; i < pixels.length; i++) {
    if (subject) subject[i] = (textKeep?.[i] ?? 0) | (clickKeep?.[i] ?? 0);
    if (removed) removed[i] = (textRemove?.[i] ?? 0) | (clickRemove?.[i] ?? 0);
  }
  report('Matching edges to the source image…');
  sourcePixels ??= readImagePixels(width, height);
  subject = refineSelection(subject, sourcePixels, size);
  removed = refineSelection(removed, sourcePixels, size);
  let selected = 0;
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = (subject?.[i] ?? 1) * (1 - (removed?.[i] ?? 0));
    selected += pixels[i];
  }
  return { ...size, pixels, selected, subject, removed };
}
