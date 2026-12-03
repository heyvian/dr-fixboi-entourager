import { arcPoint, cubicPoint, drawingBounds, flattenStroke, turn, wrapAngle } from './stroke-geometry.js?v=geometry-fit';

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const lineTo = end => ({ kind: 'line', end });

function endpointDirection(path, side) {
  const start = side ? path.length - 2 : 0;
  const step = side ? -2 : 2;
  let dx, dy, length;
  for (let i = start + step; i >= 0 && i < path.length; i += step) {
    dx = path[i] - path[start];
    dy = path[i + 1] - path[start + 1];
    length = Math.hypot(dx, dy);
    if (length >= 6) break;
  }
  return [dx / length, dy / length];
}

function stitch(paths) {
  const ends = new Map();
  const links = new Int32Array(2 * paths.length).fill(-1);
  for (const [index, path] of paths.entries()) {
    for (const side of [0, 1]) {
      const i = side ? path.length - 2 : 0;
      const key = `${path[i]},${path[i + 1]}`;
      const endpoint = { id: index * 2 + side, direction: endpointDirection(path, side) };
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push(endpoint);
    }
  }
  for (const group of ends.values()) {
    if (group.length < 2) continue;
    const candidates = [];
    for (const [i, a] of group.entries()) {
      for (const b of group.slice(i + 1)) {
        if ((a.id >> 1) === (b.id >> 1)) continue;
        const alignment = dot(a.direction, b.direction);
        if (group.length === 2 || alignment < -0.87) candidates.push({ a: a.id, b: b.id, alignment });
      }
    }
    candidates.sort((a, b) => a.alignment - b.alignment);
    for (const { a, b } of candidates) {
      if (links[a] === -1 && links[b] === -1) {
        links[a] = b;
        links[b] = a;
      }
    }
  }
  const used = new Uint8Array(paths.length);
  function walk(endpoint) {
    const joined = [];
    while (endpoint !== -1 && !used[endpoint >> 1]) {
      const index = endpoint >> 1;
      const path = paths[index];
      used[index] = 1;
      const reversed = endpoint & 1;
      const step = reversed ? -2 : 2;
      const start = reversed ? path.length - 2 : 0;
      for (let i = start + (joined.length ? step : 0); i >= 0 && i < path.length; i += step) {
        joined.push(path[i], path[i + 1]);
      }
      endpoint = links[endpoint ^ 1];
    }
    return joined;
  }
  const joined = [];
  for (let i = 0; i < links.length; i++) {
    if (links[i] === -1 && !used[i >> 1]) joined.push(walk(i));
  }
  for (let i = 0; i < paths.length; i++) {
    if (!used[i]) joined.push(walk(i * 2));
  }
  return joined;
}

function fittingLine(points, tolerance) {
  const start = points[0], end = points.at(-1);
  const length = distance(start, end);
  if (!length) return null;
  const dx = (end[0] - start[0]) / length, dy = (end[1] - start[1]) / length;
  let previous = 0;
  for (const [x, y] of points) {
    const rx = x - start[0], ry = y - start[1];
    const along = rx * dx + ry * dy;
    if (Math.abs(rx * dy - ry * dx) > tolerance || along < previous - tolerance || along > length + tolerance) return null;
    previous = Math.max(previous, along);
  }
  return lineTo(end);
}

function circularCenter(points, closed) {
  const start = points[0], end = points.at(-1);
  if (!closed) {
    // Restrict the center to the chord bisector so the fitted arc preserves both endpoints.
    const half = distance(start, end) / 2;
    if (half < 2) return null;
    const x = (start[0] + end[0]) / 2, y = (start[1] + end[1]) / 2;
    const nx = (start[1] - end[1]) / (2 * half), ny = (end[0] - start[0]) / (2 * half);
    let sum = 0, norm = 0;
    for (const [px, py] of points) {
      const dx = px - x, dy = py - y;
      const n = 2 * (dx * nx + dy * ny);
      sum += n * (dx * dx + dy * dy - half * half);
      norm += n * n;
    }
    return norm ? [x + nx * sum / norm, y + ny * sum / norm] : null;
  }
  const ring = points.slice(0, -1);
  let x = 0, y = 0;
  for (const p of ring) { x += p[0]; y += p[1]; }
  x /= ring.length;
  y /= ring.length;
  let xx = 0, yy = 0, xy = 0, xr = 0, yr = 0;
  for (const [px, py] of ring) {
    const dx = px - x, dy = py - y, r = (dx * dx + dy * dy) / 2;
    xx += dx * dx; yy += dy * dy; xy += dx * dy;
    xr += dx * r; yr += dy * r;
  }
  const determinant = xx * yy - xy * xy;
  return determinant > 1e-5
    ? [x + (xr * yy - yr * xy) / determinant, y + (yr * xx - xr * xy) / determinant] : null;
}

function fittingArc(points, tolerance, closed = false) {
  if (points.length < (closed ? 10 : 6)) return null;
  const center = circularCenter(points, closed);
  if (!center) return null;
  const angleAt = ([x, y]) => Math.atan2(y - center[1], x - center[0]);
  const radius = closed ? points.slice(1).reduce((sum, point) => sum + distance(point, center), 0) / (points.length - 1)
    : distance(points[0], center);
  if (radius < 5) return null;
  const angle = angleAt(points[0]);
  let previous = angle, sweep = 0, traveled = 0;
  for (const point of points) {
    if (Math.abs(distance(point, center) - radius) > tolerance) return null;
    const next = angleAt(point);
    const step = wrapAngle(next - previous + Math.PI) - Math.PI;
    // Long chords from straight sides can pass a radial fit at their endpoints.
    if (radius * (1 - Math.cos(step / 2)) > tolerance * 1.2) return null;
    sweep += step;
    traveled += Math.abs(step);
    previous = next;
  }
  const span = Math.abs(sweep);
  if (span < 0.42 || (!closed && span >= turn) || traveled - span > tolerance * 3 / radius) return null;
  if (closed && Math.abs(span - turn) > 0.01) return null;
  const arc = { kind: 'arc', center, radius, angle, sweep: closed ? Math.sign(sweep) * turn : sweep, end: points.at(-1) };
  if (closed) arc.end = arcPoint(arc, angle);
  return arc;
}

function sharpCorner(points, tolerance) {
  const span = Math.max(5, tolerance * 4);
  let best = 0.76, index = -1;
  let before = 0, after = 1;
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    while (before + 1 < i && distance(points[before + 1], point) >= span) before++;
    after = Math.max(after, i + 1);
    while (after < points.length - 1 && distance(points[after], point) < span) after++;
    const a = points[before], b = points[after];
    const left = distance(a, point), right = distance(point, b);
    if (Math.min(left, right) < span * 0.7) continue;
    const alignment = ((point[0] - a[0]) * (b[0] - point[0]) + (point[1] - a[1]) * (b[1] - point[1])) / (left * right);
    if (alignment < best) {
      best = alignment;
      index = i;
    }
  }
  return index;
}

function cubicControls(points, parameters) {
  const start = points[0], end = points.at(-1);
  let aa = 0, ab = 0, bb = 0, ax = 0, ay = 0, bx = 0, by = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const t = parameters[i], u = 1 - t, a = 3 * u * u * t, b = 3 * u * t * t;
    const x = points[i][0] - u ** 3 * start[0] - t ** 3 * end[0];
    const y = points[i][1] - u ** 3 * start[1] - t ** 3 * end[1];
    aa += a * a; ab += a * b; bb += b * b;
    ax += a * x; ay += a * y; bx += b * x; by += b * y;
  }
  const denominator = aa * bb - ab * ab;
  if (denominator < 1e-6) return null;
  const first = [(ax * bb - bx * ab) / denominator, (ay * bb - by * ab) / denominator];
  const second = [(bx * aa - ax * ab) / denominator, (by * aa - ay * ab) / denominator];
  return { kind: 'curve', first, second, end };
}

function fitCubic(points, tolerance) {
  if (points.length < 5) return null;
  const start = points[0];
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i], points[i - 1]));
  const length = lengths.at(-1);
  const parameters = lengths.map(value => value / length);
  let best;
  // Chord length is a starting guess. Re-estimating where the pixels lie on
  // the curve lets one cubic describe an S-shaped stroke with uneven curvature.
  for (let pass = 0; pass < 16; pass++) {
    const segment = cubicControls(points, parameters);
    if (!segment || distance(start, segment.first) > length || distance(segment.end, segment.second) > length) break;
    let error = 0, split = Math.floor(points.length / 2);
    const next = [0];
    for (let i = 1; i < points.length - 1; i++) {
      const t = parameters[i], u = 1 - t;
      const point = cubicPoint(start, segment, t);
      const offset = distance(points[i], point);
      if (offset > error) { error = offset; split = i; }
      const velocity = start.map((value, axis) => 3 * (u * u * (segment.first[axis] - value)
        + 2 * u * t * (segment.second[axis] - segment.first[axis]) + t * t * (segment.end[axis] - segment.second[axis])));
      const speed = dot(velocity, velocity);
      const move = speed > 1e-6 ? ((points[i][0] - point[0]) * velocity[0] + (points[i][1] - point[1]) * velocity[1]) / speed : 0;
      next.push(Math.max(next[i - 1], Math.min(parameters[i + 1], t + move)));
    }
    const improvement = best ? best.error - error : Infinity;
    if (improvement > 0) best = { segment, error, split };
    if (error <= tolerance || (pass >= 4 && improvement < 0.01)) break;
    for (let i = 1; i < points.length - 1; i++) parameters[i] = next[i];
  }
  return best;
}

function fitSegments(points, tolerance, lineTolerance, segments, depth = 0) {
  const line = fittingLine(points, lineTolerance);
  if (line) { segments.push(line); return; }
  const arc = fittingArc(points, tolerance);
  if (arc) { segments.push(arc); return; }
  const corner = sharpCorner(points, tolerance);
  const curve = corner === -1 ? fitCubic(points, tolerance) : null;
  if (curve && curve.error <= tolerance) { segments.push(curve.segment); return; }
  if (depth === 12 || points.length <= 3) {
    for (const point of points.slice(1)) segments.push(lineTo(point));
    return;
  }
  const middle = Math.floor(points.length / 2);
  const split = corner > 0 ? corner : Math.min(points.length - 2, Math.max(1, curve?.split ?? middle));
  fitSegments(points.slice(0, split + 1), tolerance, lineTolerance, segments, depth + 1);
  fitSegments(points.slice(split), tolerance, lineTolerance, segments, depth + 1);
}

function fitPath(path, tolerance, lineTolerance) {
  const points = [];
  for (let i = 0; i < path.length; i += 2) {
    const point = [path[i], path[i + 1]];
    if (!points.length || distance(point, points.at(-1)) > 1e-6) points.push(point);
  }
  if (points.length < 2) return path;
  const start = points[0];
  const closed = !distance(start, points.at(-1));
  const circle = closed && fittingArc(points, tolerance, true);
  if (circle) return { start: circle.end, segments: [circle], closed };
  const segments = [];
  fitSegments(points, tolerance, lineTolerance, segments);
  if (segments.length > 1 && segments.every(segment => segment.kind === 'line') && segments.length === points.length - 1) return path;
  return { start, segments, closed };
}

export function fitDrawing(drawing, settings, validate, structural = [], straightening = null) {
  const tolerance = 1.95 - settings.fidelity * 0.011 + (settings.smoothing ?? 0) * 0.008;
  const lineTolerance = straightening === null ? tolerance
    : Math.min(tolerance * (0.63 + 0.57 * straightening), 0.6 + 2.1 * straightening);
  const fitted = stitch(drawing.lines).map(path => {
    const fitted = fitPath(path, tolerance, lineTolerance);
    return !validate || validate(flattenStroke(fitted)) ? fitted : path;
  });
  const lines = [...structural.map(({ path }) => ({
    start: path.slice(0, 2), segments: [lineTo(path.slice(2))], closed: false,
  })), ...fitted];
  const outlines = drawing.outlines.map(path => fitPath(path, tolerance, lineTolerance));
  return { ...drawing, lines, outlines, bounds: drawingBounds([lines, drawing.hatches, outlines]) };
}
