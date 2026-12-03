import { drawingScale, spans, units } from './geometry.js';

self.onmessage = async ({ data }) => {
  try {
    const { buildCad } = await import('./cad.js?v=isolation');
    const file = buildCad(data, { drawingScale, spans, units });
    if (typeof file === 'string') self.postMessage({ file });
    else self.postMessage({ file }, [file.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
