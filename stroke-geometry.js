export const turn = 2 * Math.PI;

export function wrapAngle(angle) {
  return (angle % turn + turn) % turn;
}

export function arcPoint({ center, radius }, angle) {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

export function cubicPoint(start, { first, second, end }, t) {
  const u = 1 - t;
  return start.map((value, axis) => u ** 3 * value + 3 * u ** 2 * t * first[axis]
    + 3 * u * t ** 2 * second[axis] + t ** 3 * end[axis]);
}

const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function flattenCubic(start, first, second, end, path, depth = 0) {
  const chord = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const length = Math.hypot(first[0] - start[0], first[1] - start[1])
    + Math.hypot(second[0] - first[0], second[1] - first[1])
    + Math.hypot(end[0] - second[0], end[1] - second[1]);
  const distance = p => Math.abs((end[0] - start[0]) * (p[1] - start[1])
    - (end[1] - start[1]) * (p[0] - start[0])) / (chord || 1);
  if (depth >= 12 || (length - chord < 0.25 && distance(first) < 0.25 && distance(second) < 0.25)) {
    path.push(...end);
    return;
  }
  const a = midpoint(start, first), b = midpoint(first, second), c = midpoint(second, end);
  const d = midpoint(a, b), e = midpoint(b, c), middle = midpoint(d, e);
  flattenCubic(start, a, d, middle, path, depth + 1);
  flattenCubic(middle, e, c, end, path, depth + 1);
}

export function flattenStroke(stroke) {
  if (Array.isArray(stroke)) return stroke;
  const path = [...stroke.start];
  let start = stroke.start;
  for (const segment of stroke.segments) {
    if (segment.kind === 'curve') {
      flattenCubic(start, segment.first, segment.second, segment.end, path);
    } else if (segment.kind === 'arc') {
      const step = Math.min(Math.PI / 4, 2 * Math.acos(Math.max(-1, 1 - 0.25 / segment.radius)));
      const count = Math.ceil(Math.abs(segment.sweep) / step);
      for (let i = 1; i < count; i++) path.push(...arcPoint(segment, segment.angle + segment.sweep * i / count));
      path.push(...segment.end);
    } else {
      path.push(...segment.end);
    }
    start = segment.end;
  }
  return path;
}

function cubicExtrema(start, first, second, end) {
  const a = end - 3 * second + 3 * first - start;
  const b = 2 * (second - 2 * first + start);
  const c = first - start;
  if (Math.abs(a) < 1e-8) return b ? [-c / b] : [];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
}

export function drawingBounds(layers) {
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  function include(x, y) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  for (const layer of layers) {
    for (const path of layer) {
      if (Array.isArray(path)) {
        for (let i = 0; i < path.length; i += 2) include(path[i], path[i + 1]);
        continue;
      }
      let start = path.start;
      include(...start);
      for (const segment of path.segments) {
        if (segment.kind === 'arc') {
          for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
            const offset = wrapAngle((angle - segment.angle) * Math.sign(segment.sweep));
            if (offset <= Math.abs(segment.sweep)) include(...arcPoint(segment, angle));
          }
        } else if (segment.kind === 'curve') {
          for (const axis of [0, 1]) {
            const roots = cubicExtrema(start[axis], segment.first[axis], segment.second[axis], segment.end[axis]);
            for (const t of roots) {
              if (t > 0 && t < 1) include(...cubicPoint(start, segment, t));
            }
          }
        }
        include(...segment.end);
        start = segment.end;
      }
    }
  }
  return Number.isFinite(bounds.minX) ? bounds : null;
}
