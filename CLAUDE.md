# MRI2Vid

A tool that renders a medical image volume into a scrolling video (MP4 or WebM) by
stepping through slices. Originally a Python CLI ([MRI2vid.py](MRI2vid.py)); the
active work is turning it into a 100% client-side, in-browser tool.

## The one rule that matters

The browser tool runs entirely in the page. The user drops in a DICOM folder, a NIfTI,
or an MGZ; picks orientation, frame rate, slice range, annotation, and format; windows
and previews; and downloads a video. Images are never uploaded and there is no backend for
them. The page does load anonymous page-view analytics (Google Analytics 4, ID
G-4Z9774J59Y, in web/js/analytics.js), which is the only external request and never sees the
images. Say "your images never leave your browser" and disclose the analytics honestly; do
not add any network call that sends image data anywhere.

## Reference behavior

[MRI2vid.py](MRI2vid.py) is the behavioral reference for the grayscale DICOM path.
Port it, do not reinvent it. Key points to match exactly:

- Load `.dcm`/`.ima` from a folder, split a single 3D/enhanced-multiframe file into 2D
  slices, sort by projection of ImagePositionPatient on the slice normal (then IPP z,
  then InstanceNumber, then filename).
- Rescale each slice `float32 * RescaleSlope + RescaleIntercept`, stack on axis -1 to a
  volume `(H, W, N)`.
- One global min/max normalize over the whole volume to 8-bit, with round-half-to-even
  (matches OpenCV cvRound), not round-half-away-from-zero.
- Six orientations are pure array-axis transpose/flip ops (not strictly anatomical); the
  frame axis is always axis 0 of the resliced array, each frame is (axis1, axis2).
- Slice range is `range(start, end, step)`, end exclusive, negative indices wrap.
- Annotation is "Slice {origIdx+1}/{total}" at bottom-left, white.

The reference also handles color now: a color slice is `(rows, cols, 3)`, so the trailing
axis is the RGB channel and not a slice axis. Detect color with SamplesPerPixel, never
with `pixel_array.ndim`, or a color-FA series raises "Multiple DICOMs contain 3D pixel
data". Color passes through as 8-bit RGB and is not min/max normalized, because rescaling
would change the direction colors.

Extensions beyond the reference (no Python golden exists for these, so they are validated
differently, see Testing): NIfTI and MGZ input, interactive windowing, multi-series DICOM
import with a ranked candidate, Siemens mosaic de-tiling with a 4D reduction, and frame
upscaling.

Siemens mosaic (fMRI, diffusion): one file tiles a whole volume into a square frame, so a
run of files is 4D. Tiles are row-major in spatial slice order on a `ceil(sqrt(n))` grid
(`n` = NumberOfImagesInMosaic, private tag 0019,100A), with the unused trailing cells
zero-filled. The run is collapsed to one 3D volume by first/mean/max, accumulated one file
at a time so only a single volume is ever held. Do not build the whole 4D array: a
620-timepoint 1024x1024 run is 2.6 GB and exhausts the tab.

## Architecture

Pure JavaScript, ES modules, no build step for the app itself, no Rust/WASM core. The
work is memory-bound (parse, normalize, transpose/gather, encode), so WASM buys nothing
here. Video encoding is native (WebCodecs). gzip is native (DecompressionStream). WASM is
reserved only for a possible future compressed-DICOM pixel decoder, isolated from the core.

All dependencies are vendored into `web/js/vendor/` with license headers. No CDN imports,
ever (a CDN dep would be an unvetted external request; the CSP only allows same-origin,
blob:, and the Google Analytics hosts). Vendored: NiiVue (windowing
viewer), an MP4 muxer, a WebM muxer.

Canonical data model: every reader (DICOM series, NIfTI, MGZ) produces one
`Volume { data, dims, dtype, channels, photometric, affine, rescale }`. The pipeline
(normalize, reslice, range, annotate, encode) is format-agnostic and runs on that.

Planned layout:

```
MRI2vid.py            reference CLI (kept, source of truth for grayscale DICOM)
web/
  index.html            drop zone, series selector, options, NiiVue viewer, preview, download
  js/
    readers/            dicom.js, nifti.js, mgz.js -> Volume
    pipeline.js         normalize -> reslice -> range -> 8-bit frames (Node-testable)
    series.js           SeriesInstanceUID grouping + rule-based ranker
    encode.js           WebCodecs MP4/WebM + MediaRecorder fallback
    worker.js           runs pipeline + encode off the UI thread (copy-transfer)
    app.js              controller, viewer wiring, ingest, download
    vendor/             NiiVue, mp4 muxer, webm muxer (gitignored build output or committed)
tools/
  gen_phantom.py        synthetic DICOM/NIfTI/MGZ phantoms (fully synthetic, zero PHI)
  gen_reference.py      dump reference pre-encode frame stack as golden
  vendor.sh             bundle NiiVue + muxers into web/js/vendor (no CDN)
  test/                 Node tests (reader parity, pipeline parity, series ranker)
```

## Commands

- Serve the app (static, no build): `cd web && python3 -m http.server 8000` then open
  `http://localhost:8000`.
- Python reference deps (for golden generation only): `pip install -r requirements.txt`.
- Generate golden: `python tools/gen_phantom.py && python tools/gen_reference.py`.
- Run tests: `node --test tools/test/`.
- Vendor dependencies (one time, or when updating): `bash tools/vendor.sh`.

## Testing and parity

- Grayscale DICOM is the hard parity gate: the browser pipeline's pre-encode 8-bit frame
  stack must match the reference frame stack with `max|diff| = 0` on the synthetic
  phantom. The encoded video is lossy and is not a parity target; check it functionally
  (frame count, dimensions, playback).
- NIfTI and MGZ readers are validated against nibabel (same array, same affine); the
  shared pipeline is already covered by the DICOM parity test.
- Series grouping is validated against pydicom; the ranker is checked on labeled
  synthetic series.
- Color/RGB has no Python golden for the frame stack; validate reslice and channel order
  with unit tests plus a visual check.
- Mosaic de-tiling and the 4D reductions are checked against a synthetic mosaic phantom
  (`tools/gen_phantom.py`), which builds the tiles from a formula and stores the expected
  first/mean/max arrays as goldens.
- Interpolation kernels are checked on properties, not goldens: output size, a constant
  frame staying constant (weights sum to 1, including at the borders), nearest inventing
  no new values, and the wide kernels staying in 8-bit range across a step edge.

## Conventions

- No em dashes or en dashes anywhere, in the page, docs, comments, or commit messages.
  Use hyphens, commas, periods, and parentheses.
- No marketing or AI tone. Plain, direct, concrete. README leads with what it is and the
  live site, not adjectives.
- Zero subject data (PHI) in the repo, ever. `*.dcm`, `*.ima`, `*.nii`, `*.nii.gz`,
  `*.mgz`, `*.mgh`, and `/data/` are gitignored. Keep real data outside the repo. Watch
  for PHI in filenames and in on-screen logs.
- Escape every user-controlled string put into innerHTML (filenames, series descriptions,
  warnings, download names). Prefer textContent or an esc() helper.
- Never commit or push. Draft a commit message when asked; the user runs git. End commit
  messages with the Co-Authored-By trailer when requested.
