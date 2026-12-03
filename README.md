# Dr. FixBoi®’s Traceform

Traceform turns architectural drawings and photos into editable linework in your browser. Drop a PNG, JPG, WebP or SVG onto the preview, adjust the trace, and export SVG, DXF or DWG.

- **Basic** traces dark strokes in drawings and visible edges in photos. **Advanced** uses [JSFeat](https://github.com/inspirit/jsfeat) for photo-edge detection and can bridge short gaps between aligned strokes. The trace follows the geometry visible in the image.
- Adjust fidelity, threshold, line weight, and hatch pattern. Hatches trace broad shaded regions as editable paths on their own layer.
- **Scale guide** fits the bounds of the generated geometry. Select units and enter one known overall width or height. The other dimension follows proportionally. SVG exports carry physical width and height, and DXF and DWG carry model-space coordinates and insertion units. The guide stays in the preview. Files exported before calibration use pixel coordinates in SVG and unitless CAD coordinates.

## GitHub Pages

[Open Traceform](https://heyvian.github.io/dr-fixboi-enterouger/). GitHub Pages serves the static files from the root of `main`.

## Run locally

Serve the repository root with `python -m http.server 3000` and navigate to `http://localhost:3000`. The app needs a browser with Canvas and Web Workers. No build, API keys, or user-installed packages are required. The original image and export data stay in the browser.

DWG and DXF exports use [acad-ts](https://github.com/node-projects/acad-ts) 3.10.0. The app bundles JSFeat 0.0.8 and three fonts shared with the Dr. FixBoi design language. Licenses are included alongside the vendored assets.
