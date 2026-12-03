const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1];
const DIR_Y = [0, 1, 1, 1, 0, -1, -1, -1];
const bitCounts = Uint8Array.from({ length: 256 }, (_, n) => n.toString(2).replaceAll('0', '').length);
let source;
let latestTrace;
let latestTraceId;

self.onmessage = async ({ data }) => {
  if (data.image) {
    source = data.image;
    return;
  }
  try {
    if (data.kind === 'projection') {
      const drawing = latestTrace;
      const { buildOrthographicViews } = await import('./orthographic.js?v=geometry-fit');
      self.postMessage({ kind: data.kind, id: data.id, result: buildOrthographicViews(drawing, data.options) });
      return;
    }
    latestTraceId = data.id;
    const image = source;
    const [fitter, structure] = data.settings.quality === 'advanced' ? await Promise.all([
      import('./stroke-fitting.js?v=straightening'),
      import('./structural-lines.js?v=straightening'),
    ]) : [];
    if (latestTraceId !== data.id) return;
    latestTrace = trace(image, data.settings, data.selection, fitter?.fitDrawing, structure);
    self.postMessage({ id: data.id, result: latestTrace });
  } catch (error) {
    self.postMessage({ kind: data.kind, id: data.id, error: error.message });
  }
};

function grayscale({ width, height, rgba }, fidelity, advanced) {
  const limit = advanced ? 900 + 13 * fidelity : 660 + 9 * fidelity;
  const scale = Math.min(1, limit / Math.max(width, height));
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

function followStrokes(mask, w, h, { fidelity, smoothing = 0, cleanup = 0, quality }, allowed) {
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
  const tolerance = quality === 'advanced' ? 0.75 - fidelity * 0.0025 : 2.6 - fidelity * 0.022;
  const minLength = 9.5 - fidelity * 0.078 + cleanup / 100 * Math.max(w, h) * 0.027;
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
    const regular = simplify(points, tolerance);
    let path = smoothing ? simplify(smoothStroke(points, smoothing), tolerance * (1 - smoothing * 0.004)) : regular;
    if (allowed && !withinSelection(path, allowed, w, h)) {
      path = withinSelection(regular, allowed, w, h) ? regular : points;
    }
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

function selectionPixels(selection, w, h, mask = selection.pixels) {
  const scaled = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = Math.floor((x + 0.5) / w * selection.width);
      const py = Math.floor((y + 0.5) / h * selection.height);
      scaled[y * w + x] = mask[py * selection.width + px];
    }
  }
  return scaled;
}

function insetMask(scaled, w, h) {
  // Keep the detail tracing filter away from the edge of excluded regions.
  const allowed = scaled.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      allowed[i] &= scaled[i - 1] & scaled[i + 1] & scaled[i - w] & scaled[i + w];
    }
  }
  return allowed;
}

function structuralScope(visible, removed, w, h, radius) {
  const reach = visible.map(value => value ? 0 : radius + 1);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (x) reach[i] = Math.min(reach[i], reach[i - 1] + 1);
      if (y) reach[i] = Math.min(reach[i], reach[i - w] + 1);
    }
  }
  for (let y = h - 1, i = reach.length - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--, i--) {
      if (x + 1 < w) reach[i] = Math.min(reach[i], reach[i + 1] + 1);
      if (y + 1 < h) reach[i] = Math.min(reach[i], reach[i + w] + 1);
    }
  }
  return reach.map((distance, i) => Number(distance <= radius && !removed?.[i]));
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

function subjectOutlines({ subject, removed, pixels, width, height }, w, h,
  { fidelity, smoothing = 0, cleanup = 0, quality }, silhouette) {
  if (silhouette) {
    subject = pixels;
    removed = null;
  }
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
      const areaScale = width * height / (w * h);
      const minArea = silhouette ? 5 : 26 + cleanup * 0.8;
      if (Math.abs(area) < minArea * areaScale || vertex !== start) continue;
      const gap = ring.findIndex(edge => edge.cut);
      const ordered = gap < 0 ? ring : [...ring.slice(gap + 1), ...ring.slice(0, gap + 1)];
      let points = [];
      const flush = () => {
        if (points.length >= 4) {
          const scaled = points.map((value, i) => value * (i % 2 ? h / height : w / width));
          const smoothed = smoothing ? smoothStroke(scaled, smoothing) : scaled;
          const tolerance = quality === 'advanced' ? 0.8 - 0.0025 * fidelity : 1.65 - 0.011 * fidelity;
          outlines.push(simplify(smoothed, tolerance));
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

function smoothStroke(points, amount) {
  const closed = points[0] === points.at(-2) && points[1] === points.at(-1);
  const count = points.length / 2 - Number(closed);
  if (count < 3) return points;
  const strength = 0.44 * amount / 100;
  const passes = Math.ceil(amount / 28);
  let current = points;
  for (let pass = 0; pass < passes; pass++) {
    const next = current.slice();
    const radius = Math.min(2, Math.floor((count - 1) / 2));
    for (let i = closed ? 0 : 1; i < (closed ? count : count - 1); i++) {
      const before = 2 * (closed ? (i - radius + count) % count : Math.max(0, i - radius));
      const after = 2 * (closed ? (i + radius) % count : Math.min(count - 1, i + radius));
      const index = i * 2;
      const ax = current[index] - current[before], ay = current[index + 1] - current[before + 1];
      const bx = current[after] - current[index], by = current[after + 1] - current[index + 1];
      const length = Math.hypot(ax, ay) * Math.hypot(bx, by);
      // Avoid pulling crisp corners or joining separate strokes across their endpoints.
      if (!length || (ax * bx + ay * by) / length < 0.42) continue;
      const previous = 2 * ((i - 1 + count) % count), following = 2 * ((i + 1) % count);
      next[index] += strength * ((current[previous] + current[following]) / 2 - current[index]);
      next[index + 1] += strength * ((current[previous + 1] + current[following + 1]) / 2 - current[index + 1]);
    }
    if (closed) { next[count * 2] = next[0]; next[count * 2 + 1] = next[1]; }
    current = next;
  }
  return current;
}

function boxBlur(gray, w, h, radius) {
  const row = new Float32Array(gray.length);
  const result = new Uint8Array(gray.length);
  const diameter = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    const offset = y * w;
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += gray[offset + Math.max(0, Math.min(w - 1, i))];
    for (let x = 0; x < w; x++) {
      row[offset + x] = sum / diameter;
      sum += gray[offset + Math.min(w - 1, x + radius + 1)] - gray[offset + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += row[Math.max(0, Math.min(h - 1, i)) * w + x];
    for (let y = 0; y < h; y++) {
      result[y * w + x] = Math.round(sum / diameter);
      sum += row[Math.min(h - 1, y + radius + 1) * w + x] - row[Math.max(0, y - radius) * w + x];
    }
  }
  return result;
}

function tonalMask(gray, w, h, threshold, fidelity) {
  const radius = Math.max(1, Math.round(Math.max(w, h) / (235 + 2 * fidelity)));
  const filtered = boxBlur(gray, w, h, radius);
  const bands = 3 + Math.round(threshold / 28);
  const step = 255 / bands;
  const quantized = filtered.map(level => Math.min(bands - 1, Math.floor(level / step)));
  const stride = w + 2;
  const mask = new Uint8Array(stride * (h + 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const band = quantized[i];
      if ((x + 1 < w && band !== quantized[i + 1]) || (y + 1 < h && band !== quantized[i + w])) {
        mask[(y + 1) * stride + x + 1] = 1;
      }
    }
  }
  return mask;
}

function straightRuns(strokes, w, h, fidelity, allowed) {
  const minimum = Math.max(5, Math.max(w, h) * (0.023 - fidelity * 0.00013));
  const lines = [];
  for (const stroke of strokes) {
    const fit = simplify(stroke, 1.8 + (100 - fidelity) * 0.015);
    for (let i = 0; i + 3 < fit.length; i += 2) {
      const line = fit.slice(i, i + 4);
      if (Math.hypot(line[2] - line[0], line[3] - line[1]) < minimum) continue;
      if (!allowed || withinSelection(line, allowed, w, h)) lines.push(line);
    }
  }
  return lines;
}

function traceMask(gray, w, h, mode, { threshold, fidelity, quality, blend = 50 }) {
  const edges = quality === 'advanced' ? guidedPhotoMask : photoMask;
  if (mode === 'drawing') return drawingMask(gray, w, h, threshold);
  if (mode === 'photo') return edges(gray, w, h, threshold);
  if (mode === 'structure') {
    const softened = boxBlur(gray, w, h, Math.max(1, Math.round(Math.max(w, h) / 680)));
    return edges(softened, w, h, Math.max(0, threshold - 8));
  }
  if (mode === 'tones' || blend === 0) return tonalMask(gray, w, h, threshold, fidelity);
  const detail = mode === 'hybrid-ink' ? drawingMask : edges;
  const mask = detail(gray, w, h, Math.max(0, threshold - (100 - blend) * 0.45));
  if (blend === 100) return mask;
  const tones = tonalMask(gray, w, h, Math.max(0, threshold - blend * 0.5), fidelity);
  const stride = w + 2;
  const combined = mask.slice();
  for (let i = stride + 1; i < mask.length - stride - 1; i++) {
    if (!tones[i] || mask[i] || mask[i - 1] || mask[i + 1] || mask[i - stride] || mask[i + stride]) continue;
    combined[i] = 1;
  }
  return combined;
}

function trace(image, settings, selection, fit, structure) {
  const { gray, w, h } = grayscale(image, settings.fidelity, Boolean(fit));
  const mode = settings.mode === 'auto' ? detectMode(gray) : settings.mode;
  const visible = selection ? selectionPixels(selection, w, h) : null;
  const silhouette = Boolean(selection?.subject && settings.outlineMode === 'silhouette');
  const hasOutline = selection?.subject && settings.outlineMode !== 'detail';
  let outlines = hasOutline ? subjectOutlines(selection, w, h, settings, silhouette) : [];
  const structuralPhoto = mode === 'photo' || mode === 'structure' || (mode === 'hybrid-photo' && settings.blend > 0);
  const straightening = structure && structuralPhoto && !silhouette ? (settings.straightening ?? 25) / 100 : null;
  let structural = [];
  if (straightening > 0) {
    const radius = Math.ceil(Math.max(5, Math.min(12, Math.max(w, h) * 0.011)) * (0.2 + 0.8 * straightening));
    const removed = selection?.removed ? selectionPixels(selection, w, h, selection.removed) : null;
    const scope = hasOutline ? structuralScope(visible, removed, w, h, radius) : visible;
    structural = structure.findStructuralLines(image, gray, w, h, { ...settings, mode }, scope, straightening);
    if (hasOutline) {
      outlines = outlines.map(path => {
        const straightened = structure.straightenOutline(path, structural, radius);
        return !removed || withinSelection(straightened, scope, w, h) ? straightened : path;
      });
    }
    if (visible) structural = structure.trimStructuralLines(structural, visible, w, h, Boolean(hasOutline));
  }
  if (hasOutline && (settings.outlineMode === 'outline' || silhouette)) {
    const result = { width: w, height: h, lines: [], hatches: [], outlines, silhouette, mode, bounds: boundsOf([outlines]) };
    return fit ? fit(result, settings, null, [], straightening) : result;
  }
  const allowed = visible && insetMask(visible, w, h);
  const detailMode = mode === 'structure' && straightening === 0 ? 'photo' : mode;
  const strokes = mode === 'structure' && straightening > 0 ? []
    : traceDetail(gray, w, h, detailMode, settings, allowed, Boolean(fit), straightening !== 0);
  const lines = structural.length ? structure.removeCoveredStrokes(strokes, structural, straightening) : strokes;
  const hatches = makeHatches(gray, w, h, settings, allowed);
  const result = { width: w, height: h, lines, hatches, outlines, mode };
  return fit ? fit(result, settings, allowed && (path => withinSelection(path, allowed, w, h)), structural, straightening)
    : { ...result, bounds: boundsOf([lines, hatches, outlines]) };
}

function traceDetail(gray, w, h, mode, settings, allowed, advanced, bridge) {
  const mask = traceMask(gray, w, h, mode, settings);
  if (allowed) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) mask[(y + 1) * (w + 2) + x + 1] &= allowed[y * w + x];
    }
  }
  thin(mask, w, h);
  const strokes = followStrokes(mask, w, h, settings, allowed);
  const lines = mode === 'structure' ? straightRuns(strokes, w, h, settings.fidelity, allowed) : strokes;
  if (bridge && (settings.quality === 'advanced' || mode === 'structure')) {
    const end = lines.length;
    connectAlignedStrokes(lines, settings.fidelity, advanced);
    if (allowed) {
      for (const path of lines.splice(end)) {
        if (withinSelection(path, allowed, w, h)) lines.push(path);
      }
    }
  }
  return lines;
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

function connectAlignedStrokes(paths, fidelity, advanced) {
  const radius = 6 - 0.02 * fidelity;
  const endpoints = [];
  const counts = new Map();
  for (let id = 0; id < paths.length; id++) {
    const path = paths[id];
    for (const end of [0, path.length - 2]) {
      const x = path[end], y = path[end + 1];
      const key = `${x},${y}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const step = end === 0 ? 2 : -2;
      let inner = end + step;
      while (advanced && inner + step >= 0 && inner + step < path.length
          && Math.hypot(x - path[inner], y - path[inner + 1]) < 7) inner += step;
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
