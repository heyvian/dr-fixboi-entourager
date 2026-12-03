import { ACadVersion, Arc, BoundaryPathFlags, CadDocument, Circle, DwgWriter, DxfWriter, Hatch, HatchBoundaryPath,
  HatchBoundaryPathPolyline, HatchPatternType, Layer, Line, LwPolyline, Spline, SplineFlags, XY, XYZ } from './vendor/acad-ts.js';
import { flattenStroke, turn, wrapAngle } from './stroke-geometry.js?v=geometry-fit';

export function buildCad({ result, calibration, unit, format, weight }, { drawingScale, spans, units }) {
  const doc = new CadDocument();
  const { bounds, lines, hatches } = result;
  const { width, height } = spans(bounds);
  const scale = drawingScale(bounds, calibration);
  // AutoCAD 2000 supports unit metadata and lightweight polylines across CAD applications.
  doc.header.version = ACadVersion.AC1015;
  doc.header.insUnits = calibration ? units[unit].cad : 0;
  doc.header.measurementUnits = calibration && units[unit].cad < 3 ? 0 : 1;
  doc.header.modelSpaceExtMin = new XYZ(0, 0, 0);
  doc.header.modelSpaceExtMax = new XYZ(width * scale, height * scale, 0);

  const cadPoint = ([x, y]) => new XYZ((x - bounds.minX) * scale, (bounds.maxY - y) * scale, 0);

  function addSilhouette(outlines) {
    const layer = new Layer('Silhouette');
    doc.layers.add(layer);
    const fill = new Hatch();
    fill.isSolid = true;
    fill.patternType = HatchPatternType.SolidFill;
    fill.layer = layer;
    for (const stroke of outlines) {
      const points = flattenStroke(stroke);
      const loop = new HatchBoundaryPathPolyline();
      loop.isClosed = true;
      let area = 0;
      for (let i = 0; i < points.length - 2; i += 2) {
        area += points[i] * points[i + 3] - points[i + 2] * points[i + 1];
        loop.vertices.push(cadPoint([points[i], points[i + 1]]));
      }
      const boundary = new HatchBoundaryPath([loop]);
      boundary.flags = area > 0 ? BoundaryPathFlags.External : BoundaryPathFlags.Default;
      fill.paths.push(boundary);
    }
    doc.modelSpace.entities.add(fill);
  }

  function addLayer(name, strokes, displayWeight) {
    const layer = new Layer(name);
    layer.lineWeight = displayWeight;
    doc.layers.add(layer);
    function add(entity) {
      entity.layer = layer;
      doc.modelSpace.entities.add(entity);
    }
    for (const path of strokes) {
      if (!Array.isArray(path)) {
        let start = path.start;
        for (let i = 0; i < path.segments.length; i++) {
          const segment = path.segments[i];
          if (segment.kind === 'line') {
            add(new Line(cadPoint(start), cadPoint(segment.end)));
          } else if (segment.kind === 'arc') {
            const center = cadPoint(segment.center), radius = scale * segment.radius;
            if (Math.abs(segment.sweep) >= turn) {
              add(new Circle(center, radius));
            } else {
              const first = wrapAngle(-segment.angle), last = wrapAngle(-segment.angle - segment.sweep);
              add(segment.sweep > 0 ? new Arc(center, radius, last, first) : new Arc(center, radius, first, last));
            }
          } else {
            const spline = new Spline();
            spline.flags = SplineFlags.Planar;
            spline.controlPoints = [cadPoint(start)];
            spline.knots = [0, 0, 0, 0];
            let count = 0;
            while (path.segments[i]?.kind === 'curve') {
              const { first, second, end } = path.segments[i++];
              spline.controlPoints.push(cadPoint(first), cadPoint(second), cadPoint(end));
              spline.knots.push(++count, count, count);
            }
            spline.knots.push(count);
            add(spline);
            i--;
          }
          start = path.segments[i].end;
        }
        continue;
      }
      const isClosed = path.length > 6 && path[0] === path.at(-2) && path[1] === path.at(-1);
      const points = [];
      for (let i = 0; i < path.length - (isClosed ? 2 : 0); i += 2) {
        points.push(new XY((path[i] - bounds.minX) * scale, (bounds.maxY - path[i + 1]) * scale));
      }
      const entity = new LwPolyline(points);
      entity.isClosed = isClosed;
      add(entity);
    }
  }

  const lineWeights = [5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 60, 70, 80];
  function nearestWeight(value) {
    return lineWeights.reduce((best, candidate) => Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best);
  }
  addLayer('Hatch', hatches, nearestWeight(weight * 14.55));
  addLayer('Linework', lines, nearestWeight(weight * 26.46));
  if (result.outlines?.length) {
    if (result.silhouette) addSilhouette(result.outlines);
    else addLayer('Outline', result.outlines, nearestWeight(weight * 38.37));
  }
  if (format === 'dwg') return DwgWriter.writeToBuffer(doc);
  const chunks = [];
  DxfWriter.writeToStream({ write: chunk => chunks.push(chunk) }, doc);
  return chunks.join('');
}
