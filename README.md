# Dr. Fixboi’s Traceform Entourager

Traceform Entourager turns drawings and photos into editable linework in your browser. Drop a PNG, JPG, WebP or SVG onto the preview, adjust the trace, and export SVG, DXF or DWG. A randomly generated animal cyclist drawing starts each session.

- **Basic** traces dark strokes in drawings and visible edges in photos. **Advanced** traces at higher resolution, detects long straight edges across photo fragments, and fits straight lines, arcs, circles, and Bézier curves where the source supports them. SVG keeps the fitted paths, and DXF and DWG export native lines, arcs, circles, and splines. Higher fidelity follows the source more closely. Photo-edge detection in Advanced uses [JSFeat](https://github.com/inspirit/jsfeat).
- **Trace mode** includes ink centerlines, photo edges, structural lines, tonal contours, and hybrids that blend tones with ink or photo detail. Use **Hybrid blend** to change the balance.
- **Straightening** controls how readily Advanced photo tracing fits long straight edges. It starts at 25%. Use 0% to follow photo contours, or raise it to connect straight edges across larger gaps.
- Adjust fidelity, threshold, line weight, smoothing, short-stroke removal, and hatch pattern. Smoothing keeps sharp corners and connected endpoints. Hatches trace broad shaded regions as editable paths on their own layer.
- **Scale guide** fits the bounds of the generated geometry. Select units and enter one known overall width or height. The other dimension follows proportionally. SVG exports carry physical width and height, and DXF and DWG carry model-space coordinates and insertion units. The guide stays in the preview. Files exported before calibration use pixel coordinates in SVG and unitless CAD coordinates.

## Guide the drawing

In **Advanced**, choose **Guide the drawing**. Enter short phrases for what to keep or exclude, click a subject, or drag a box around it. The preview shades the excluded pixels. Use the **Keep** and **Remove** tools to refine the mask, then choose **Trace selection**. **Subject trace** offers interior details, an outline, both, or a filled silhouette. A silhouette follows the kept pixels and preserves holes and removed areas. The mask and outline use the visible pixels of the source image, including when foreground objects occlude it.

The app runs [SlimSAM](https://huggingface.co/Xenova/slimsam-77-uniform) for click and box selection and [CLIPSeg](https://huggingface.co/Xenova/clipseg-rd64-refined) for short text prompts. Both use ONNX Runtime Web in a browser worker. Selections are refined on crops when possible, then matched to nearby edges in the source image at up to 3,000 pixels on the long edge. Progress is shown while processing and during the first text-model download. The pinned 139 MB text model downloads from Hugging Face on first use. Images and prompt text stay on the device. Bundled assets include their license and notice files under `vendor/isolation`.

## Experimental views

Choose **Experimental views** to generate a plan and front, right, rear, and left elevations. Select the closest source viewpoint and adjust the corner guides to match the visible faces. Traceform straightens those faces and estimates the outline of hidden sides. The plan depicts a roof or an estimated footprint. Set the depth and height relative to the width to refine the proportions.

Each selected view exports to SVG, DXF, or DWG. Scale calibration in an experimental view applies to the entire set. The interface and filenames identify inferred drawings.

## GitHub Pages

[Open Traceform](https://heyvian.github.io/dr-fixboi-entourager/). GitHub Pages serves the static files from the root of `main`.

## Run locally

Serve the repository root with `python -m http.server 3000` and navigate to `http://localhost:3000`. The app needs a browser with Canvas and Web Workers. No build, API keys, or user-installed packages are required. The original image and export data stay in the browser.

DWG and DXF exports use [acad-ts](https://github.com/node-projects/acad-ts) 3.10.0. The app bundles JSFeat 0.0.8 and three fonts shared with the Dr. FixBoi design language. Licenses are included alongside the vendored assets.
