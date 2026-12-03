# docsight Studio in the browser

The web UI of docsight, a document-reading library, built here as a static app for GitHub Pages:
**https://daniil-777.github.io/universal-ai-proctor/docsight/**

Drop PDFs, scans, photos or Office files, ask for values ("invoice number and total"), and inspect what was read:
each page with its evidence boxes, every stage run and routing decision, the extracted records, a review queue for
corrections, and exports (JSON, CSV, XLSX, Markdown, HTML). Everything runs in the visitor's browser. No file
leaves the device, and there is no server, account or API key.

## Origin

`docsight-studio/` is the Studio of docsight (branch `hosted-mode`). The docsight service (Python, FastAPI) is not
deployed with it. The Studio has three ways to get data (`src/api/runtime.ts`):

| Mode | Where data comes from | Used by |
| --- | --- | --- |
| `live` | the docsight service on the same origin | `docsight serve` |
| `local` | the engine in `src/local`, which answers the service's REST paths in the browser | this Pages build (`VITE_DOCSIGHT_API=local`) |
| `mock` | the sample data in `src/api/mock.ts` | the design gallery (`/design`), unit tests, offline e2e tests |

## Heavy parts and their replacements

docsight's lite profile is mostly rules: the planner, field finders, normalisers, checks and scoring. These are ported
to TypeScript (`src/local/extract`). The parts that need models or native code are replaced by Cueveris's on-device
readers (`packages/document-intelligence`), which the Pages site already publishes under `document-readers/`:

| docsight (Python) | In the browser | Size |
| --- | --- | --- |
| pdfium / pdfplumber text layer | pdf.js 6.5 | 1.3 MB worker; fonts and character maps as a page needs them |
| RapidOCR PP-OCRv6 small (det 9.9 MB + rec 21 MB), onnxruntime, OpenCV | Tesseract.js 7 LSTM `best_int` (eng, deu, fra, ita, spa); for photographed English paper, PP-OCRv5 mobile (det 4.8 MB + rec 7.8 MB) on ONNX Runtime Web finds faint or rotated lines | 3.7 MB runtime, 0.7 to 3 MB per language, 12.7 MB PP-OCR, loaded only when a photo needs it |
| OpenCV page quality and enhancement | not ported; page quality is left empty | – |
| Whisper voice input (464 MB to 2.9 GB) | not offered | – |
| LLM extraction (standard, max and cloud profiles) | not offered; the browser runs the lite profile | – |

Everything runs on WebAssembly with one thread, so it works in Chrome, Edge, Firefox and Safari on any PC, without
WebGPU or cross-origin isolation. The languages and models load on first use. The Studio itself adds 2.5 MB to the
site.

## Where it differs from docsight

The port (`src/local/extract`) is tested against fixtures recorded from docsight's Python: 42 planner asks in four
languages, 137 normaliser cases, 15 end-to-end invoice cases (plan, type, every finder candidate, record and
decisions), 68 check cases, 115 VAT-number examples from python-stdnum and the review actions. What the browser
leaves out:

- Finders and parsers for company ids, MRZ, statement and line items, QR-bill and e-invoice payloads, and camt,
  MT940 and pain files. Their fields stay missing; list fields such as line items appear as missing.
- VAT-number validation for BG, CY, CZ, EE, HR, HU, LT, LV, MT, RO, SI, SK and the EU OSS numbers. That check skips.
- Checks that need those readers, a unit table or a model skip with `browser: true`; they never pass.
- A rule (`browser.labels`) reads fields that no finance finder covers, such as supplier and customer names, from
  their labels. docsight leaves those fields missing in the lite profile.
- Decision ids come from the scope, so a run repeats exactly; docsight's include time and random bits.

## Limits

- Per job: 100 files, 256 MB in total. Per file: 24 MB and the first 40 pages. Zip archives are unpacked one level deep.
- Readable: PDF, PNG, JPEG, GIF, BMP, WebP, AVIF, TIFF, HEIC, DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, Markdown, CSV,
  TSV and HTML. Email and legacy Office files are listed in the manifest as unsupported.
- Jobs, page images and events are kept in this browser's IndexedDB. A job still running when its tab closes is
  marked as interrupted on the next visit.
- Rerunning a stage, editing pipelines, voice input and model downloads need the docsight service, and the Studio
  says so where they would appear.

## Develop

```sh
npm ci --prefix docsight-studio
npm run lint --prefix docsight-studio   # eslint and the type check
npm test --prefix docsight-studio       # unit tests (vitest)
VITE_DOCSIGHT_API=local npm run dev --prefix docsight-studio
```

The dev server serves the readers from `packages/document-intelligence` source. A local engine run needs the reader
assets next to the app (`node packages/document-intelligence/scripts/prepare-assets.mjs <dir>/document-readers`).
`node scripts/build-pages.mjs` builds the whole Pages site, this app included (`scripts/build-docsight.mjs`).

Apache-2.0, as docsight.
