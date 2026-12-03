import { drawingScale, spans, svgGeometry, units } from './geometry.js?v=photo-structure';

self.onmessage = async ({ data }) => {
  try {
    if (data.format === 'svg') {
      self.postMessage({ file: svgGeometry(data.result, data) });
      return;
    }
    const { buildCad } = await import('./cad.js?v=photo-structure');
    const file = buildCad(data, { drawingScale, spans, units });
    if (typeof file === 'string') self.postMessage({ file });
    else self.postMessage({ file }, [file.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
