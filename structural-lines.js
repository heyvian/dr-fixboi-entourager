const angleCount = 180;
const directions = Array.from({ length: angleCount }, (_, i) => {
  const angle = i * Math.PI / angleCount;
  return [Math.cos(angle), Math.sin(angle)];
});

function colorChannels(image, width, height) {
  const red = new Int16Array(width * height), blue = new Int16Array(red.length);
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor((y + 0.5) * image.height / height) * image.width;
    for (let x = 0; x < width; x++, i++) {
      const j = 4 * (row + Math.floor((x + 0.5) * image.width / width));
      const alpha = image.rgba[j + 3] / 255;
      red[i] = (image.rgba[j] - image.rgba[j + 1]) * alpha * 0.65;
      blue[i] = (image.rgba[j + 2] - image.rgba[j + 1]) * alpha * 0.65;
    }
  }
  return [red, blue];
}

function edgeField(image, gray, width, height, threshold, scope) {
  const channels = [gray, ...colorChannels(image, width, height)];
  const angles = new Uint8Array(gray.length);
  const strengths = new Uint16Array(gray.length);
  const minimum = 46 - 0.31 * threshold;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, i = y * width + 1; x < width - 1; x++, i++) {
      if (scope && !scope[i]) continue;
      let best = minimum ** 2, dx = 0, dy = 0;
      for (const channel of channels) {
        const left = channel[i - width - 1] + 2 * channel[i - 1] + channel[i + width - 1];
        const right = channel[i - width + 1] + 2 * channel[i + 1] + channel[i + width + 1];
        const top = channel[i - width - 1] + 2 * channel[i - width] + channel[i - width + 1];
        const bottom = channel[i + width - 1] + 2 * channel[i + width] + channel[i + width + 1];
        const sx = right - left, sy = bottom - top;
        const magnitude = sx * sx + sy * sy;
        if (magnitude > best) { best = magnitude; dx = sx; dy = sy; }
      }
      if (!dx && !dy) continue;
      angles[i] = Math.round(Math.atan2(dy, dx) * angleCount / Math.PI + angleCount) % angleCount;
      strengths[i] = Math.round(Math.sqrt(best));
    }
  }
  const ridges = strengths.map((strength, i) => {
    if (!strength) return 0;
    const [nx, ny] = directions[angles[i]];
    const offset = Math.round(nx) + width * Math.round(ny);
    return strength >= strengths[i - offset] && strength > strengths[i + offset] ? strength : 0;
  });
  return { angles, strengths: ridges };
}

function voteForLines({ angles, strengths }, width, height, minimumLength) {
  const binWidth = 2;
  const center = Math.ceil(Math.hypot(width, height) / binWidth);
  const stride = center * 2 + 1;
  const bins = new Uint16Array(stride * angleCount);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, i = y * width + 1; x < width - 1; x++, i++) {
      const strength = strengths[i];
      if (!strength) continue;
      const angle = angles[i];
      for (let step = -11; step <= 11; step++) {
        const a = (angle + step + angleCount) % angleCount;
        const [cx, cy] = directions[a];
        const offsetBin = Math.round(((x + 0.5) * cx + (y + 0.5) * cy) / binWidth);
        bins[a * stride + center + offsetBin]++;
      }
    }
  }
  const peaks = [];
  const cutoff = Math.max(10, minimumLength * 0.35);
  for (let angle = 0; angle < angleCount; angle++) {
    const row = angle * stride;
    for (let i = 2; i < stride - 2; i++) {
      const count = bins[row + i];
      if (count < bins[row + i - 1] || count <= bins[row + i + 1]) continue;
      const votes = bins[row + i - 1] + count + bins[row + i + 1];
      if (votes < cutoff) continue;
      peaks.push({ angle, rho: (i - center) * binWidth, votes });
    }
  }
  return peaks.sort((a, b) => b.votes - a.votes);
}

function imageInterval(line, width, height) {
  const x = line.nx * line.rho, y = line.ny * line.rho;
  let min = -Infinity, max = Infinity;
  for (const [origin, direction, size] of [[x, line.dx, width], [y, line.dy, height]]) {
    if (Math.abs(direction) < 1e-7) {
      if (origin < 1 || origin > size - 1) return [0, -1];
      continue;
    }
    const a = (1 - origin) / direction, b = (size - 1 - origin) / direction;
    min = Math.max(min, Math.min(a, b));
    max = Math.min(max, Math.max(a, b));
  }
  return [Math.ceil(min), Math.floor(max)];
}

function linePoint(line, t) {
  return [line.nx * line.rho + line.dx * t, line.ny * line.rho + line.dy * t];
}

function supportRuns(line, field, width, height, scope, tolerance, minimumLength, maxGap, coverage) {
  const [start, end] = imageInterval(line, width, height);
  const offsets = [0];
  for (let i = 1; i <= tolerance; i++) offsets.push(i, -i);
  const runs = [];
  let points = [];
  function finish() {
    if (points.length >= minimumLength * coverage) {
      const length = points.at(-1).t - points[0].t;
      if (length >= minimumLength && points.length >= length * coverage) runs.push(points);
    }
    points = [];
  }
  for (let t = start; t <= end; t++) {
    const [x, y] = linePoint(line, t);
    if (scope && !scope[Math.floor(y) * width + Math.floor(x)]) {
      finish();
      continue;
    }
    if (points.length && t - points.at(-1).t > maxGap) finish();
    let point, best = 0;
    for (const offset of offsets) {
      const sx = Math.floor(x + offset * line.nx), sy = Math.floor(y + offset * line.ny);
      if (sx < 1 || sx >= width - 1 || sy < 1 || sy >= height - 1) continue;
      const index = sy * width + sx;
      if (!field.strengths[index]) continue;
      const angle = Math.abs(field.angles[index] - line.angle);
      if (Math.min(angle, angleCount - angle) > 18) continue;
      const strength = field.strengths[index];
      const score = strength / (1 + Math.abs(offset) * 0.13);
      if (score <= best) continue;
      point = { t, x: sx + 0.5, y: sy + 0.5, strength };
      best = score;
    }
    if (point) points.push(point);
  }
  finish();
  return runs;
}

function refinedLine(line, points) {
  const origin = points[0].t;
  let t = 0, d = 0, tt = 0, td = 0;
  for (const point of points) {
    const u = point.t - origin;
    const v = point.x * line.nx + point.y * line.ny;
    t += u; d += v; tt += u * u; td += u * v;
  }
  const n = points.length;
  const slope = (n * td - t * d) / (n * tt - t * t);
  const rho = (d - slope * t) / n - slope * origin;
  const length = Math.hypot(1, slope);
  const nx = (line.nx - slope * line.dx) / length, ny = (line.ny - slope * line.dy) / length;
  return { nx, ny, dx: -ny, dy: nx, rho: rho / length, angle: Math.round(Math.atan2(ny, nx) * angleCount / Math.PI + angleCount) % angleCount };
}

function followsStraightEdge(line, points, maxDrift) {
  // A shallow curve can cast a strong line vote. Check how the center of
  // its evidence shifts along the span, averaging away the pixel staircase.
  const first = points[0].t;
  const window = Math.max(8, Math.ceil((points.at(-1).t - first + 1) / 6));
  let block = 0, count = 0, sum = 0, min = Infinity, max = -Infinity;
  function measure() {
    if (count < window * 0.42) return;
    const mean = sum / count;
    min = Math.min(min, mean);
    max = Math.max(max, mean);
  }
  for (const point of points) {
    const current = Math.floor((point.t - first) / window);
    if (current !== block) {
      measure();
      block = current;
      count = 0;
      sum = 0;
    }
    sum += point.x * line.nx + point.y * line.ny - line.rho;
    count++;
  }
  measure();
  return max - min <= maxDrift;
}

function segmentInfo(path) {
  const length = Math.hypot(path[2] - path[0], path[3] - path[1]);
  const dx = (path[2] - path[0]) / length, dy = (path[3] - path[1]) / length;
  return { path, length, dx, dy };
}

function distanceFromSegment(x, y, { path, length, dx, dy }, extension = 0) {
  const vx = x - path[0], vy = y - path[1];
  const t = vx * dx + vy * dy;
  if (t < -extension || t > length + extension) return Infinity;
  return Math.abs(vx * dy - vy * dx);
}

function sameEdge(line, other) {
  if (Math.abs(line.dx * other.dx + line.dy * other.dy) < 0.992) return false;
  const [x, y, endX, endY] = line.path;
  const [ox, oy] = other.path;
  const first = (x - ox) * other.dx + (y - oy) * other.dy;
  const last = (endX - ox) * other.dx + (endY - oy) * other.dy;
  const start = Math.max(0, Math.min(first, last)), end = Math.min(other.length, Math.max(first, last));
  if (end - start < 0.76 * Math.min(line.length, other.length)) return false;
  return [start, end].every(t => distanceFromSegment(ox + t * other.dx, oy + t * other.dy, line, 5) < 4);
}

export function findStructuralLines(image, gray, width, height, settings, scope, straightening) {
  const size = Math.max(width, height);
  const minimumLength = Math.max(24, size * (settings.mode === 'structure'
    ? 0.054 - 0.018 * straightening : 0.092 - 0.032 * straightening));
  const gapFraction = 0.003 + 0.020 * straightening ** 1.25;
  const maxGap = Math.max(3, Math.min(34, Math.round(size * gapFraction)));
  const coverage = 0.90 - 0.26 * straightening;
  const drift = 0.7 + 1.9 * straightening;
  const field = edgeField(image, gray, width, height, settings.threshold, scope);
  const peaks = voteForLines(field, width, height, minimumLength);
  const candidates = [];
  const checked = [];
  for (const { angle, rho } of peaks) {
    const [nx, ny] = directions[angle];
    if (checked.some(line => {
      const direction = line.nx * nx + line.ny * ny;
      return Math.abs(direction) > 0.9996 && Math.abs(line.rho - rho * Math.sign(direction)) < 3;
    })) continue;
    checked.push({ nx, ny, rho });
    const guess = { nx, ny, dx: -ny, dy: nx, rho, angle };
    for (const run of supportRuns(guess, field, width, height, scope, 5, minimumLength, maxGap, 0.48)) {
      const line = refinedLine(guess, run);
      for (const points of supportRuns(line, field, width, height, scope, 2, minimumLength, maxGap, coverage)) {
        const first = points[0].t, last = points.at(-1).t;
        const middle = linePoint(line, (first + last) / 2);
        const near = run[Math.floor(run.length / 2)];
        if (Math.hypot(middle[0] - near.x, middle[1] - near.y) > Math.max(14, (last - first) * 0.4)) continue;
        const strength = points.reduce((sum, point) => sum + point.strength, 0) / points.length;
        const refined = refinedLine(line, points);
        if (!followsStraightEdge(refined, points, drift)) continue;
        const endpoint = point => linePoint(refined, point.x * refined.dx + point.y * refined.dy);
        candidates.push({ ...segmentInfo([...endpoint(points[0]), ...endpoint(points.at(-1))]),
          score: points.length * Math.min(1, strength / 110) });
      }
    }
    if (checked.length >= 110) break;
  }
  const accepted = [];
  for (const line of candidates.sort((a, b) => b.score - a.score)) {
    if (accepted.some(other => sameEdge(line, other))) continue;
    accepted.push(line);
    if (accepted.length >= 120) break;
  }
  return accepted;
}

export function removeCoveredStrokes(paths, lines, straightening) {
  if (!lines.length) return paths;
  const remaining = [];
  const distance = 1.2 + 1.5 * straightening;
  const alignment = 0.94 - 0.22 * straightening;
  for (const path of paths) {
    let section = path.slice(0, 2);
    for (let i = 2; i < path.length; i += 2) {
      const x = path[i - 2], y = path[i - 1], endX = path[i], endY = path[i + 1];
      const dx = endX - x, dy = endY - y, length = Math.hypot(dx, dy);
      if (lines.some(line => Math.abs(dx * line.dx + dy * line.dy) >= length * alignment
          && distanceFromSegment(x, y, line, 3) <= distance && distanceFromSegment(endX, endY, line, 3) <= distance)) {
        if (section.length >= 4) remaining.push(section);
        section = [endX, endY];
      } else {
        section.push(endX, endY);
      }
    }
    if (section.length >= 4) remaining.push(section);
  }
  return remaining;
}

export function straightenOutline(path, lines, radius) {
  if (!lines.length) return path;
  const points = [path.slice(0, 2)];
  for (let i = 2; i < path.length; i += 2) {
    const x = path[i - 2], y = path[i - 1], dx = path[i] - x, dy = path[i + 1] - y;
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 3));
    for (let step = 1; step <= count; step++) points.push([x + step * dx / count, y + step * dy / count]);
  }
  const closed = path[0] === path.at(-2) && path[1] === path.at(-1);
  if (closed) points.pop();
  const matches = Array(points.length).fill(null);
  for (const line of lines) {
    const close = points.map(([x, y], i) => !matches[i] && distanceFromSegment(x, y, line, radius) <= radius);
    const split = closed ? close.indexOf(false) : 0;
    if (split === -1) continue;
    let run = [];
    function finish() {
      if (run.length > 6) {
        const [x, y] = points[run[0]], [endX, endY] = points[run.at(-1)];
        const span = Math.abs((endX - x) * line.dx + (endY - y) * line.dy);
        if (span >= Math.max(18, line.length * 0.22, run.length * 1.55)) {
          for (const i of run) matches[i] = line;
        }
      }
      run = [];
    }
    for (let i = 0; i < points.length; i++) {
      const index = (split + i) % points.length;
      if (close[index]) run.push(index);
      else finish();
    }
    finish();
  }
  if (!matches.some(Boolean)) return path;
  const first = closed ? matches.findIndex((line, i) => matches.at(i - 1) !== line) : 0;
  const snapped = [];
  for (let i = 0; i < points.length; i++) {
    const index = (i + Math.max(0, first)) % points.length;
    const [x, y] = points[index], line = matches[index];
    if (!line) {
      snapped.push(x, y);
    } else if (!i || i === points.length - 1 || matches.at(index - 1) !== line || matches[(index + 1) % points.length] !== line) {
      const t = (x - line.path[0]) * line.dx + (y - line.path[1]) * line.dy;
      snapped.push(line.path[0] + t * line.dx, line.path[1] + t * line.dy);
    }
  }
  if (closed) snapped.push(snapped[0], snapped[1]);
  return snapped;
}

export function trimStructuralLines(lines, mask, width, height, hasOutline) {
  const inside = (x, y) => x >= 0 && x < width && y >= 0 && y < height && mask[Math.floor(y) * width + Math.floor(x)];
  const clipped = [];
  for (const line of lines) {
    const { length, path: [x, y], dx, dy } = line;
    const steps = Math.ceil(length * 2);
    let start = null, inner = 0;
    function finish(end) {
      if (start === null || end - start < 14) return;
      // The outline owns edges directly on the perimeter of a selected subject.
      if (hasOutline && inner < (end - start) * 0.28) return;
      clipped.push(segmentInfo([x + dx * start, y + dy * start, x + dx * end, y + dy * end]));
    }
    const step = length / steps;
    for (let i = 0; i <= steps; i++) {
      const t = i * step, sx = x + dx * t, sy = y + dy * t;
      if (!inside(sx, sy)) {
        finish(t - step);
        start = null;
        inner = 0;
        continue;
      }
      start ??= t;
      if (inside(sx + dy * 3, sy - dx * 3) && inside(sx - dy * 3, sy + dx * 3)) inner += step;
    }
    finish(length);
  }
  return clipped;
}
