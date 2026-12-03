export const viewNames = { plan: 'Plan', front: 'Front elevation', right: 'Right elevation', rear: 'Rear elevation', left: 'Left elevation' };

const faceIndices = {
  corner: { plan: [0, 1, 2, 3], front: [0, 1, 5, 4], right: [1, 2, 6, 5] },
  front: { front: [0, 1, 2, 3] },
  top: { plan: [0, 1, 2, 3] },
};

const cornerLabels = ['Roof front left', 'Roof front corner', 'Roof right rear', 'Roof far corner', 'Base front left', 'Base front corner', 'Base right rear'];
const quadLabels = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isConvex = quad => quad.every((point, i) => cross(point, quad[(i + 1) % 4], quad[(i + 2) % 4]) > 0.00005);

export function guideFaces(points, sourceView) {
  return Object.fromEntries(Object.entries(faceIndices[sourceView]).map(([name, indices]) => [name, indices.map(index => points[index])]));
}

export function guideLabel(sourceView, index) {
  return (sourceView === 'corner' ? cornerLabels : quadLabels)[index];
}

export function validGuides(points, sourceView) {
  // The roof is mapped from the front edge into the distance, so its winding is reversed.
  return Object.entries(guideFaces(points, sourceView)).every(([key, quad]) =>
    isConvex(key === 'plan' && sourceView === 'corner' ? [...quad].reverse() : quad));
}

export function sampleGuides() {
  // The bundled pavilion uses a known axonometric projection. The same rectification runs for uploads.
  const roofLeft = -0.25, roofFront = -0.24, roofRight = 12.33, roofBack = 8.34;
  const roof = 4.83, floor = 0.22;
  const project = ([x, y, z]) => [(108 + 0.99 * (140 + 41 * x + 29 * y)) / 1152, (98 + 0.99 * (345 + 16 * x - 22 * y - 41 * z)) / 744];
  return [
    [roofLeft, roofFront, roof], [roofRight, roofFront, roof], [roofRight, roofBack, roof], [roofLeft, roofBack, roof],
    [roofLeft, roofFront, floor], [roofRight, roofFront, floor], [roofRight, roofBack, floor],
  ].map(project);
}

export function fitGuides(trace, sourceView) {
  const { minX, minY, maxX, maxY } = trace.bounds;
  const width = maxX - minX, height = maxY - minY;
  if (width < 2 || height < 2) return null;
  const normalize = ([x, y]) => [x / trace.width, y / trace.height];
  if (sourceView !== 'corner') return [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]].map(normalize);

  // Long sloping edges vote for the two receding directions. Short texture strokes carry little weight.
  const slopes = [new Float64Array(16), new Float64Array(16)];
  let lowPoints = 0, lowSum = 0;
  for (const path of trace.lines) {
    for (let i = 0; i < path.length; i += 2) {
      if (path[i + 1] >= maxY - height * 0.025) { lowSum += path[i]; lowPoints++; }
      if (i === 0) continue;
      const dx = path[i] - path[i - 2], dy = path[i + 1] - path[i - 1];
      const slope = Math.abs(dy / dx);
      const length = Math.hypot(dx, dy);
      if (length < width * 0.025 || slope < 0.09 || slope >= 1.6) continue;
      slopes[dx * dy > 0 ? 0 : 1][Math.floor(slope * 10)] += length ** 2;
    }
  }
  const dominantSlope = (votes, fallback) => {
    const max = Math.max(...votes);
    return max > 0 ? (votes.indexOf(max) + 0.5) / 10 : fallback;
  };
  const cornerX = clamp(lowPoints ? lowSum / lowPoints : minX + width * 0.6, minX + width * 0.22, maxX - width * 0.22);
  const frontRise = dominantSlope(slopes[0], 0.36) * (cornerX - minX);
  const sideRise = dominantSlope(slopes[1], 0.58) * (maxX - cornerX);
  const slopeFit = Math.min(1, height * 0.76 / (frontRise + sideRise));
  const frontDrop = frontRise * slopeFit, sideDrop = sideRise * slopeFit;
  const topCornerY = minY + frontDrop + sideDrop;
  return [
    [minX, topCornerY - frontDrop], [cornerX, topCornerY], [maxX, topCornerY - sideDrop], [minX + maxX - cornerX, minY],
    [minX, maxY - frontDrop], [cornerX, maxY], [maxX, maxY - sideDrop],
  ].map(normalize);
}

function solveHomography(quad) {
  // Solve the eight coefficients of a projective transform from the source quad to a unit rectangle.
  const target = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const rows = quad.flatMap(([x, y], i) => {
    const [u, v] = target[i];
    return [[x, y, 1, 0, 0, 0, -x * u, -y * u, u], [0, 0, 0, x, y, 1, -x * v, -y * v, v]];
  });
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let j = column; j <= 8; j++) rows[column][j] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let j = column; j <= 8; j++) rows[row][j] -= factor * rows[column][j];
    }
  }
  return rows.map(row => row[8]);
}

function clipSegment(start, end, edges) {
  let from = 0, to = 1;
  for (const [a, b] of edges) {
    const first = cross(a, b, start), last = cross(a, b, end);
    if (first < -1e-9 && last < -1e-9) return null;
    if (first < -1e-9) from = Math.max(from, first / (first - last));
    if (last < -1e-9) to = Math.min(to, first / (first - last));
    if (from >= to) return null;
  }
  return [from, to].map(t => [start[0] + t * (end[0] - start[0]), start[1] + t * (end[1] - start[1])]);
}

function projectFace(trace, quad, width, height) {
  const matrix = solveHomography(quad);
  if (!matrix) return { lines: [], hatches: [] };
  const polygon = cross(...quad.slice(0, 3)) > 0 ? quad : [...quad].reverse();
  const edges = polygon.map((point, i) => [point, polygon[(i + 1) % 4]]);
  function project([x, y]) {
    const [a, b, c, d, e, f, g, h] = matrix;
    const denominator = g * x + h * y + 1;
    return [clamp((a * x + b * y + c) / denominator, 0, 1) * width, clamp((d * x + e * y + f) / denominator, 0, 1) * height];
  }
  function pathsInFace(paths) {
    const projected = [];
    for (const path of paths) {
      let part = null;
      for (let i = 2; i < path.length; i += 2) {
        const start = [path[i - 2] / trace.width, path[i - 1] / trace.height];
        const end = [path[i] / trace.width, path[i + 1] / trace.height];
        const clipped = clipSegment(start, end, edges);
        if (!clipped) { part = null; continue; }
        const [p, q] = clipped.map(project);
        if (!p.every(Number.isFinite) || !q.every(Number.isFinite) || Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.001) continue;
        if (part && Math.hypot(part.at(-2) - p[0], part.at(-1) - p[1]) < 0.005) {
          part.push(...q);
        } else {
          part = [...p, ...q];
          projected.push(part);
        }
      }
    }
    return projected;
  }
  return { lines: pathsInFace(trace.lines), hatches: pathsInFace(trace.hatches) };
}

function outlineOf(paths) {
  const points = [];
  for (const path of paths) {
    for (let i = 0; i < path.length; i += 2) points.push([path[i], path[i + 1]]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  function half(points) {
    const hull = [];
    for (const point of points) {
      while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), point) <= 0.001) hull.pop();
      hull.push(point);
    }
    hull.pop();
    return hull;
  }
  const hull = [...half(points), ...half(points.reverse())];
  return hull.length >= 3 ? [...hull, hull[0]].flat() : null;
}

function drawing(name, face, width, height, inferred) {
  const padding = Math.max(18, Math.min(width, height) * 0.06);
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const position = path => path.map((coordinate, i) => {
    const value = coordinate + padding;
    const [min, max] = i % 2 ? ['minY', 'maxY'] : ['minX', 'maxX'];
    bounds[min] = Math.min(bounds[min], value);
    bounds[max] = Math.max(bounds[max], value);
    return value;
  });
  const lines = face.lines.map(position), hatches = face.hatches.map(position);
  return { name, inferred, width: width + padding * 2, height: height + padding * 2, bounds, lines, hatches };
}

export function buildOrthographicViews(trace, { points, sourceView, depth, height }) {
  if (!points || !validGuides(points, sourceView)) return null;
  const faces = guideFaces(points, sourceView);
  const length = (a, b) => Math.hypot((a[0] - b[0]) * trace.width, (a[1] - b[1]) * trace.height);
  const averageSide = (quad, i) => (length(quad[i], quad[(i + 1) % 4]) + length(quad[(i + 2) % 4], quad[(i + 3) % 4])) / 2;
  const reference = faces.front ?? faces.plan;
  const frontLength = averageSide(reference, 0);
  const depthRatio = depth ?? (faces.plan ? clamp(averageSide(faces.plan, 1) / frontLength, 0.05, 6) : 0.65);
  const heightRatio = height ?? (faces.front ? clamp(averageSide(faces.front, 1) / frontLength, 0.05, 6) : 0.6);
  const modelWidth = 900, modelDepth = 900 * depthRatio, modelHeight = 900 * heightRatio;
  const sizes = {
    front: [modelWidth, modelHeight], right: [modelDepth, modelHeight], plan: [modelWidth, modelDepth],
    rear: [modelWidth, modelHeight], left: [modelDepth, modelHeight],
  };
  const projected = Object.fromEntries(Object.entries(faces).map(([name, quad]) => [name, projectFace(trace, quad, ...sizes[name])]));

  const views = {};
  for (const [name, [width, height]] of Object.entries(sizes)) {
    const visibleFace = projected[name];
    if (visibleFace?.lines.length || visibleFace?.hatches.length) {
      views[name] = drawing(name, visibleFace, width, height, false);
      continue;
    }
    const opposite = name === 'rear' ? projected.front : name === 'left' ? projected.right : null;
    const outline = opposite && outlineOf(opposite.lines);
    const envelope = outline?.map((value, i) => i % 2 ? value : width - value) ?? [0, 0, width, 0, width, height, 0, height, 0, 0];
    views[name] = drawing(name, { lines: [envelope], hatches: [] }, width, height, true);
  }
  return { views, depthRatio, heightRatio };
}
