import { arcPoint, turn } from './stroke-geometry.js?v=geometry-fit';

export const units = {
  mm: { millimeters: 1, cad: 4, svg: 'mm', svgFactor: 1 },
  cm: { millimeters: 10, cad: 5, svg: 'cm', svgFactor: 1 },
  m: { millimeters: 1000, cad: 6, svg: 'mm', svgFactor: 1000 },
  in: { millimeters: 25.4, cad: 1, svg: 'in', svgFactor: 1 },
  ft: { millimeters: 304.8, cad: 2, svg: 'in', svgFactor: 12 },
};

export function spans(bounds) {
  return bounds ? { width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY } : { width: 0, height: 0 };
}

export function drawingScale(bounds, calibration) {
  const anchor = calibration && spans(bounds)[calibration.axis];
  return anchor ? calibration.value / anchor : 1;
}

function pointsToPath(path) {
  const closed = path.length > 6 && path[0] === path.at(-2) && path[1] === path.at(-1);
  let data = `M${path[0]} ${path[1]}`;
  for (let i = 2; i < path.length - (closed ? 2 : 0); i += 2) {
    data += `L${Number(path[i].toFixed(4))} ${Number(path[i + 1].toFixed(4))}`;
  }
  return closed ? `${data}Z` : data;
}

function strokeToPath(stroke) {
  if (Array.isArray(stroke)) return pointsToPath(stroke);
  const xy = point => point.map(value => Number(value.toFixed(4))).join(' ');
  let data = `M${xy(stroke.start)}`;
  for (const segment of stroke.segments) {
    if (segment.kind === 'line') {
      data += `L${xy(segment.end)}`;
    } else if (segment.kind === 'curve') {
      data += `C${xy(segment.first)} ${xy(segment.second)} ${xy(segment.end)}`;
    } else {
      const radius = Number(segment.radius.toFixed(4));
      const arc = `A${radius} ${radius} 0`;
      const clockwise = Number(segment.sweep > 0);
      if (Math.abs(segment.sweep) >= turn) {
        data += `${arc} 0 ${clockwise} ${xy(arcPoint(segment, segment.angle + segment.sweep / 2))}`;
        data += `${arc} 0 ${clockwise} ${xy(segment.end)}`;
      } else {
        data += `${arc} ${Number(Math.abs(segment.sweep) > Math.PI)} ${clockwise} ${xy(segment.end)}`;
      }
    }
  }
  return stroke.closed ? `${data}Z` : data;
}

export function svgGeometry(result, { preview = false, calibration = null, unit = 'mm', weight = 1.2 } = {}) {
  if (!result.bounds && !preview) return '';
  const { width, height } = spans(result.bounds);
  // A drawing can be a single horizontal or vertical path. Give that axis a viewBox span.
  const minX = preview ? 0 : result.bounds.minX - (width ? 0 : 0.5);
  const minY = preview ? 0 : result.bounds.minY - (height ? 0 : 0.5);
  const boxWidth = preview ? result.width : width || 1;
  const boxHeight = preview ? result.height : height || 1;
  const svgUnit = calibration ? units[unit].svg : 'px';
  const absolute = calibration ? drawingScale(result.bounds, calibration) * units[unit].svgFactor : 1;
  const size = preview ? '' : ` width="${boxWidth * absolute}${svgUnit}" height="${boxHeight * absolute}${svgUnit}"`;
  const linework = result.lines.map(path => `<path d="${strokeToPath(path)}"/>`).join('');
  const hatch = result.hatches.map(path => `<path d="${pointsToPath(path)}"/>`).join('');
  const outlines = result.outlines ?? [];
  const outline = result.silhouette && outlines.length
    ? `<path id="Silhouette" fill="#161616" fill-rule="evenodd" d="${outlines.map(strokeToPath).join('')}"/>`
    : outlines.length
      ? `<g id="Outline" stroke="#161616" stroke-width="${weight * 1.45}">${outlines.map(path => `<path d="${strokeToPath(path)}"/>`).join('')}</g>`
      : '';
  const hatchWeight = Math.max(weight * 0.55, 0.3);
  return `<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="${minX} ${minY} ${boxWidth} ${boxHeight}" overflow="visible" fill="none" stroke-linecap="round" stroke-linejoin="round"><g id="Hatch" stroke="#525252" stroke-width="${hatchWeight}">${hatch}</g><g id="Linework" stroke="#161616" stroke-width="${weight}">${linework}</g>${outline}</svg>`;
}
