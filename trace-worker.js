const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1];
const DIR_Y = [0, 1, 1, 1, 0, -1, -1, -1];
const bitCounts = Uint8Array.from({ length: 256 }, (_, n) => n.toString(2).replaceAll('0', '').length);
let source;

self.onmessage = ({ data }) => {
  if (data.image) {
    source = data.image;
    return;
  }
  try {
    self.postMessage({ id: data.id, result: trace(source, data.settings, data.selection) });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};

function grayscale({ width, height, rgba }, fidelity) {
  const scale = Math.min(1, (660 + 9 * fidelity) / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = (y + 0.5) * height / h - 0.5;
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = (x + 0.5) * width / w - 0.5;
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = luminance(rgba, (y0 * width + x0) * 4);
      const b = luminance(rgba, (y0 * width + x1) * 4);
      const c = luminance(rgba, (y1 * width + x0) * 4);
      const d = luminance(rgba, (y1 * width + x1) * 4);
      gray[y * w + x] = Math.round((a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy);
    }
  }
  return { gray, w, h };
}

function luminance(rgba, index) {
  const rgb = 0.2126 * rgba[index] + 0.7152 * rgba[index + 1] + 0.0722 * rgba[index + 2];
  return 255 - (255 - rgb) * rgba[index + 3] / 255;
}

function detectMode(gray) {
  let white = 0;
  let dark = 0;
  for (let i = 0; i < gray.length; i += 3) {
    white += Number(gray[i] >= 232);
    dark += Number(gray[i] < 170);
  }
  return white * 3 / gray.length > 0.52 && dark * 3 / gray.length < 0.36 ? 'drawing' : 'photo';
}

function drawingMask(gray, w, h, threshold) {
  const cutoff = 60 + 1.84 * threshold;
  const paddedWidth = w + 2;
  const distance = new Uint8Array(paddedWidth * (h + 2));
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      const i = y * paddedWidth + x;
      if (gray[(y - 1) * w + x - 1] <= cutoff) {
        distance[i] = Math.min(distance[i - 1], distance[i - paddedWidth], 12) + 1;
      }
    }
  }
  const mask = new Uint8Array(distance.length);
  for (let y = h; y > 0; y--) {
    for (let x = w; x > 0; x--) {
      const i = y * paddedWidth + x;
      if (!distance[i]) continue;
      const depth = Math.min(distance[i], distance[i + 1] + 1, distance[i + paddedWidth] + 1);
      distance[i] = depth;
      mask[i] = Number(depth <= 4);
    }
  }
  return mask;
}

function photoMask(gray, w, h, threshold) {
  const mask = new Uint8Array((w + 2) * (h + 2));
  if (w < 3 || h < 3) return drawingMask(gray, w, h, threshold);
  const blurred = gray.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      blurred[i] = (gray[i] * 4 + (gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w]) * 2
        + gray[i - w - 1] + gray[i - w + 1] + gray[i + w - 1] + gray[i + w + 1]) / 16;
    }
  }
  const gradient = new Uint16Array(gray.length);
  const angle = new Int32Array(gray.length);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = blurred[i - w - 1], b = blurred[i - w], c = blurred[i - w + 1];
      const d = blurred[i - 1], e = blurred[i + 1];
      const f = blurred[i + w - 1], g = blurred[i + w], j = blurred[i + w + 1];
      const dx = c + 2 * e + j - a - 2 * d - f;
      const dy = f + 2 * g + j - a - 2 * b - c;
      gradient[i] = Math.hypot(dx, dy);
      const ax = Math.abs(dx), ay = Math.abs(dy);
      angle[i] = ay < ax * 0.414 ? 1 : ax < ay * 0.414 ? w : dx * dy < 0 ? w - 1 : w + 1;
    }
  }
  const cutoff = 155 - threshold * 1.30;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const length = gradient[i], offset = angle[i];
      if (length >= cutoff && length > gradient[i - offset] && length >= gradient[i + offset]) {
        mask[(y + 1) * (w + 2) + x + 1] = 1;
      }
    }
  }
  return mask;
}

// Zhang–Suen thinning preserves connected pen strokes while removing their thickness.
function thin(mask, w, h) {
  const stride = w + 2;
  const remove = new Int32Array(w * h);
  for (let iteration = 0; iteration < 17; iteration++) {
    let changed = false;
    for (let phase = 0; phase < 2; phase++) {
      let length = 0;
      for (let y = 1; y <= h; y++) {
        for (let x = 1; x <= w; x++) {
          const i = y * stride + x;
          if (!mask[i]) continue;
          const n = mask[i - stride], ne = mask[i - stride + 1], e = mask[i + 1];
          const se = mask[i + stride + 1], s = mask[i + stride], sw = mask[i + stride - 1];
          const west = mask[i - 1], nw = mask[i - stride - 1];
          const degree = n + ne + e + se + s + sw + west + nw;
          if (degree < 2 || degree > 6) continue;
          const transitions = (1 - n) * ne + (1 - ne) * e + (1 - e) * se + (1 - se) * s
            + (1 - s) * sw + (1 - sw) * west + (1 - west) * nw + (1 - nw) * n;
          if (transitions !== 1) continue;
          if (phase === 0 ? n * e * s || e * s * west : n * e * west || n * s * west) continue;
          remove[length++] = i;
        }
      }
      for (let i = 0; i < length; i++) mask[remove[i]] = 0;
      changed ||= length > 0;
    }
    if (!changed) return;
  }
}

function simplify(points, tolerance) {
  if (points.length <= 4) return points;
  const keep = new Uint8Array(points.length / 2);
  const end = points.length / 2 - 1;
  const pending = [[0, end]];
  keep[0] = keep[end] = 1;
  while (pending.length) {
    const [start, last] = pending.pop();
    const x = points[start * 2], y = points[start * 2 + 1];
    const dx = points[last * 2] - x, dy = points[last * 2 + 1] - y;
    const lineLength = dx * dx + dy * dy;
    let best = tolerance * tolerance, selected = -1;
    for (let i = start + 1; i < last; i++) {
      const px = points[i * 2] - x, py = points[i * 2 + 1] - y;
      const t = lineLength ? Math.max(0, Math.min(1, (px * dx + py * dy) / lineLength)) : 0;
      const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distance > best) { best = distance; selected = i; }
    }
    if (selected !== -1) {
      keep[selected] = 1;
      pending.push([start, selected], [selected, last]);
    }
  }
  const simplified = [];
  for (let i = 0; i <= end; i++) if (keep[i]) simplified.push(points[2 * i], points[2 * i + 1]);
  return simplified;
}

function followStrokes(mask, w, h, fidelity, allowed) {
  const stride = w + 2;
  const offsets = DIR_X.map((x, i) => x + DIR_Y[i] * stride);
  const edges = new Uint8Array(mask.length);
  for (let i = stride + 1; i < mask.length - stride; i++) {
    if (!mask[i]) continue;
    for (let direction = 0; direction < 8; direction++) {
      if (!mask[i + offsets[direction]]) continue;
      if ((direction & 1) && (mask[i + offsets[direction - 1]] || mask[i + offsets[(direction + 1) % 8]])) continue;
      edges[i] |= 1 << direction;
    }
  }
  const visited = new Uint8Array(mask.length);
  const tolerance = 2.6 - fidelity * 0.022;
  const minLength = 9.5 - fidelity * 0.078;
  const paths = [];
  function follow(start, direction) {
    let i = start;
    let steps = 0;
    const points = [i % stride - 0.5, Math.floor(i / stride) - 0.5];
    while (direction >= 0) {
      visited[i] |= 1 << direction;
      i += offsets[direction];
      visited[i] |= 1 << ((direction + 4) % 8);
      points.push(i % stride - 0.5, Math.floor(i / stride) - 0.5);
      steps++;
      const pending = edges[i] & ~visited[i];
      if (!pending || bitCounts[edges[i]] !== 2 || i === start) break;
      direction = 31 - Math.clz32(pending & -pending);
    }
    // Keep short connections between junctions even at lower fidelity.
    if (steps < minLength && !(bitCounts[edges[start]] > 2 && bitCounts[edges[i]] > 2)) return;
    let path = simplify(points, tolerance);
    if (allowed && !withinSelection(path, allowed, w, h)) path = points;
    if (path.length > 4 || path[0] !== path[2] || path[1] !== path[3]) paths.push(path);
  }
  function walk(junctionsOnly) {
    for (let i = 0; i < edges.length; i++) {
      if (!edges[i] || (junctionsOnly && bitCounts[edges[i]] === 2)) continue;
      let pending = edges[i] & ~visited[i];
      while (pending) {
        follow(i, 31 - Math.clz32(pending & -pending));
        pending = edges[i] & ~visited[i];
      }
    }
  }
  walk(true);
  walk(false);
  return paths;
}

function makeHatches(gray, w, h, { hatch, spacing, threshold }, allowed) {
  if (hatch === 'none') return [];
  const cutoff = 114 + threshold * 1.25;
  const mask = new Uint8Array(w * h);
  const paths = [];
  const radius = 3;
  // Broad shaded areas need dark neighbors on both axes, which excludes thin pen strokes.
  for (let y = radius; y < h - radius; y++) {
    for (let x = radius; x < w - radius; x++) {
      const i = y * w + x;
      if (allowed && !allowed[i]) continue;
      mask[i] = Number(Math.max(gray[i], gray[i - radius], gray[i + radius], gray[i - radius * w], gray[i + radius * w]) < cutoff);
    }
  }
  const slopes = hatch === 'cross' ? [1, -1] : [hatch === 'horizontal' ? 0 : -1];
  for (const slope of slopes) {
    const step = spacing * Math.hypot(1, slope);
    const start = slope > 0 ? -w : 0;
    const end = slope < 0 ? h + w : h;
    for (let offset = Math.floor(start / step) * step; offset < end; offset += step) {
      let run = -1;
      for (let x = 0; x <= w; x++) {
        const y = Math.round(offset + x * slope);
        if (x < w && y >= 0 && y < h && mask[y * w + x]) {
          if (run < 0) run = x;
          continue;
        }
        if (run >= 0 && x - run >= 3) {
          paths.push([run + 0.5, offset + run * slope + 0.5, x - 0.5, offset + (x - 1) * slope + 0.5]);
        }
        run = -1;
      }
    }
  }
  return paths;
}

function boundsOf(layers) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const paths of layers) {
    for (const path of paths) {
      for (let i = 0; i < path.length; i += 2) {
        minX = Math.min(minX, path[i]); maxX = Math.max(maxX, path[i]);
        minY = Math.min(minY, path[i + 1]); maxY = Math.max(maxY, path[i + 1]);
      }
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

function selectionPixels(selection, w, h) {
  const scaled = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = Math.floor((x + 0.5) / w * selection.width);
      const py = Math.floor((y + 0.5) / h * selection.height);
      scaled[y * w + x] = selection.pixels[py * selection.width + px];
    }
  }
  // Keep the tracing filter away from the edge of explicitly removed regions.
  const allowed = scaled.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      allowed[i] &= scaled[i - 1] & scaled[i + 1] & scaled[i - w] & scaled[i + w];
    }
  }
  return allowed;
}

function withinSelection(path, allowed, w, h) {
  for (let i = 2; i < path.length; i += 2) {
    const x = path[i - 2], y = path[i - 1];
    const dx = path[i] - x, dy = path[i + 1] - y;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2));
    for (let step = 0; step <= steps; step++) {
      const px = Math.floor(x + dx * step / steps), py = Math.floor(y + dy * step / steps);
      if (px < 0 || px >= w || py < 0 || py >= h || !allowed[py * w + px]) return false;
    }
  }
  return true;
}

function subjectOutlines({ subject, removed, width, height }, w, h, fidelity) {
  // Clockwise pixel edges preserve the silhouette and keep real holes, such as gaps between limbs.
  const stride = width + 1;
  const edges = new Uint8Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!subject[i]) continue;
      const vertex = y * stride + x;
      if (!y || !subject[i - width]) edges[vertex] |= 1;
      if (x === width - 1 || !subject[i + 1]) edges[vertex + 1] |= 2;
      if (y === height - 1 || !subject[i + width]) edges[vertex + stride + 1] |= 4;
      if (!x || !subject[i - 1]) edges[vertex + stride] |= 8;
    }
  }
  const offsets = [1, stride, -1, -stride];
  const inward = [[0.5, 0], [-1, 0.5], [-0.5, -1], [0, -0.5]];
  const outlines = [];
  for (let start = 0; start < edges.length; start++) {
    while (edges[start]) {
      let vertex = start;
      const ring = [];
      let area = 0;
      let direction = 31 - Math.clz32(edges[start] & -edges[start]);
      do {
        const x = vertex % stride, y = Math.floor(vertex / stride);
        const [ix, iy] = inward[direction];
        const cut = Boolean(removed?.[Math.floor(y + iy) * width + Math.floor(x + ix)]);
        edges[vertex] &= ~(1 << direction);
        vertex += offsets[direction];
        const nextX = vertex % stride, nextY = Math.floor(vertex / stride);
        area += x * nextY - nextX * y;
        ring.push({ x, y, nextX, nextY, cut });
        if (vertex === start) break;
        // Turn right first when two components touch at a corner.
        direction = [(direction + 1) % 4, direction, (direction + 3) % 4]
          .find(next => edges[vertex] & (1 << next));
      } while (direction !== undefined);
      if (Math.abs(area) < 26 || vertex !== start) continue;
      const gap = ring.findIndex(edge => edge.cut);
      const ordered = gap < 0 ? ring : [...ring.slice(gap + 1), ...ring.slice(0, gap + 1)];
      let points = [];
      const flush = () => {
        if (points.length >= 4) {
          const simple = simplify(points, 1.65 - 0.011 * fidelity);
          outlines.push(simple.map((value, i) => value * (i % 2 ? h / height : w / width)));
        }
        points = [];
      };
      for (const edge of ordered) {
        if (edge.cut) { flush(); continue; }
        if (!points.length) points.push(edge.x, edge.y);
        points.push(edge.nextX, edge.nextY);
      }
      flush();
    }
  }
  return outlines;
}

function trace(image, settings, selection) {
  const { gray, w, h } = grayscale(image, settings.fidelity);
  const mode = settings.mode === 'auto' ? detectMode(gray) : settings.mode;
  const outlines = selection?.subject && settings.outlineMode !== 'detail' ? subjectOutlines(selection, w, h, settings.fidelity) : [];
  if (settings.outlineMode === 'outline' && selection?.subject) {
    return { width: w, height: h, lines: [], hatches: [], outlines, mode, bounds: boundsOf([outlines]) };
  }
  const mask = mode === 'drawing' ? drawingMask(gray, w, h, settings.threshold)
    : settings.quality === 'advanced' ? guidedPhotoMask(gray, w, h, settings.threshold) : photoMask(gray, w, h, settings.threshold);
  const allowed = selection ? selectionPixels(selection, w, h) : null;
  if (allowed) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) mask[(y + 1) * (w + 2) + x + 1] &= allowed[y * w + x];
    }
  }
  thin(mask, w, h);
  const lines = followStrokes(mask, w, h, settings.fidelity, allowed);
  if (settings.quality === 'advanced') {
    const end = lines.length;
    connectAlignedStrokes(lines, settings.fidelity);
    if (allowed) {
      for (const path of lines.splice(end)) {
        if (withinSelection(path, allowed, w, h)) lines.push(path);
      }
    }
  }
  const hatches = makeHatches(gray, w, h, settings, allowed);
  return { width: w, height: h, lines, hatches, outlines, mode, bounds: boundsOf([lines, hatches, outlines]) };
}

function guidedPhotoMask(gray, w, h, threshold) {
  if (w < 5 || h < 5) return photoMask(gray, w, h, threshold);
  if (!self.jsfeat) {
    // JSFeat's browser bundle exposes its API through window.
    self.window = self;
    importScripts('vendor/jsfeat.js');
  }
  const api = self.jsfeat;
  const image = new api.matrix_t(w, h, api.U8_t | api.C1_t);
  image.data.set(gray);
  api.imgproc.gaussian_blur(image, image, 3, 0.9);
  const high = Math.round(185 - 1.38 * threshold);
  api.imgproc.canny(image, image, Math.round(high * 0.45), high);
  const mask = new Uint8Array((w + 2) * (h + 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) mask[(y + 1) * (w + 2) + x + 1] = Number(image.data[y * w + x] > 0);
  }
  return mask;
}

function connectAlignedStrokes(paths, fidelity) {
  const radius = 6 - 0.02 * fidelity;
  const endpoints = [];
  const counts = new Map();
  for (let id = 0; id < paths.length; id++) {
    const path = paths[id];
    for (const end of [0, path.length - 2]) {
      const x = path[end], y = path[end + 1];
      const key = `${x},${y}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const inner = end === 0 ? 2 : end - 2;
      const dx = x - path[inner], dy = y - path[inner + 1];
      const length = Math.hypot(dx, dy);
      if (length >= 7) endpoints.push({ id, key, x, y, dx: dx / length, dy: dy / length });
    }
  }
  const buckets = new Map();
  const used = new Set();
  for (const endpoint of endpoints) {
    if (counts.get(endpoint.key) !== 1) continue;
    const bx = Math.floor(endpoint.x / radius), by = Math.floor(endpoint.y / radius);
    let nearest = radius, match;
    for (let j = by - 1; j <= by + 1; j++) {
      for (let i = bx - 1; i <= bx + 1; i++) {
        for (const candidate of buckets.get(`${i},${j}`) ?? []) {
          if (candidate.id === endpoint.id || used.has(candidate)) continue;
          const dx = candidate.x - endpoint.x, dy = candidate.y - endpoint.y;
          const distance = Math.hypot(dx, dy);
          if (distance >= nearest || distance < 1) continue;
          if (dx * endpoint.dx + dy * endpoint.dy < distance * 0.9) continue;
          if (dx * candidate.dx + dy * candidate.dy > -distance * 0.9) continue;
          nearest = distance;
          match = candidate;
        }
      }
    }
    if (match) {
      paths.push([match.x, match.y, endpoint.x, endpoint.y]);
      used.add(match);
    } else {
      const key = `${bx},${by}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(endpoint);
    }
  }
}
