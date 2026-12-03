// Estimate a local boundary normal from the signed distance to the model mask.
function boundaryDistance(mask, width, height, limit) {
  const distance = new Uint8Array(mask.length).fill(limit);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if ((x && mask[i] !== mask[i - 1]) || (x + 1 < width && mask[i] !== mask[i + 1])
        || (y && mask[i] !== mask[i - width]) || (y + 1 < height && mask[i] !== mask[i + width])) {
        distance[i] = 1;
        continue;
      }
      if (x) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
      if (y) distance[i] = Math.min(distance[i], distance[i - width] + 1);
    }
  }
  for (let y = height - 1, i = mask.length - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--, i--) {
      if (x < width - 1) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
      if (y < height - 1) distance[i] = Math.min(distance[i], distance[i + width] + 1);
    }
  }
  return distance;
}

function colorDistance(rgba, i, j) {
  const a = i * 4, b = j * 4;
  return (rgba[a] - rgba[b]) ** 2 + (rgba[a + 1] - rgba[b + 1]) ** 2 + (rgba[a + 2] - rgba[b + 2]) ** 2;
}

export function refineSelection(mask, rgba, { width, height }) {
  if (!mask || width < 5 || height < 5) return mask;
  const radius = Math.min(12, Math.max(3, Math.round(Math.max(width, height) / 225)));
  const distance = boundaryDistance(mask, width, height, radius * 3 + 2);
  const refined = mask.slice();
  const signed = i => mask[i] ? distance[i] : -distance[i];
  const sample = (x, y) => Math.max(0, Math.min(height - 1, Math.round(y))) * width
    + Math.max(0, Math.min(width - 1, Math.round(x)));
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2, i = y * width + 2; x < width - 2; x++, i++) {
      if (distance[i] > radius) continue;
      const dx = signed(i + 2) - signed(i - 2);
      const dy = signed(i + 2 * width) - signed(i - 2 * width);
      const magnitude = Math.hypot(dx, dy);
      if (magnitude < 2) continue;
      const reach = (radius * 2 + 1) / magnitude;
      const inside = sample(x + dx * reach, y + dy * reach);
      const outside = sample(x - dx * reach, y - dy * reach);
      // Leave narrow model features and low-contrast edges anchored to the prediction.
      if (!mask[inside] || mask[outside] || Math.min(distance[inside], distance[outside]) < radius) continue;
      const contrast = colorDistance(rgba, inside, outside);
      if (contrast < 36 ** 2) continue;
      const membership = (colorDistance(rgba, i, outside) - colorDistance(rgba, i, inside)) / contrast;
      const threshold = 0.18 + 0.55 * (distance[i] - 1) / radius;
      if (membership > threshold) refined[i] = 1;
      if (membership < -threshold) refined[i] = 0;
    }
  }
  return refined;
}
