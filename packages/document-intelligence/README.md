# Cueveris Document Intelligence

Turn a collection of work instructions, forms, tables, scans and diagrams into a cited process graph and grounded **Key Findings & Proctor Supervision Brief** on the operator's device. Each stage retains its actions, objective, instruments, acceptance criteria, source passages, prerequisites and branch conditions, alongside a 5-layer local ML/layout analysis covering multi-column reading order, borderless/multi-page table recovery, procedural sequence & assertion classification, anomaly detection, calibrated HITL routing, and faithfulness-checked supervision summaries. The guide can be reviewed and corrected before anyone uses it to guide a video.

## Use it in Cueveris

1. Choose **Add documents** or **Scan pages** in session setup or **Sources & setup**. Select several files together, or use the rear-camera preview to capture, review and retake pages. The processing history shows which files needed recognition, which stages were found, and key findings highlights. Recognition settings let you select a printed language and enable English handwriting. **Try packing example** opens a two-document guide with its recording.
2. Open **Review document guide**. Review the grounded **Key Findings** supervision brief (executive summary, supervision checkpoints with Boolean pass/fail criteria trees, safety hazards & negated prohibitions, requirements inventory, cross-document conflicts/anomalies, and prioritized HITL checklist) alongside the stage graph. Select a stage or citation pill, expand **Source evidence**, and follow a citation to its original page, slide, sheet or text section. For PDF and raster sources the inspector displays the page and highlights an available bounding box. Correct a reading or add a stage from a page. A correction rebuilds the graph, refreshes `keyFindings` and `pipelineDiagnostics`, and clears confirmations based on the earlier version.
3. Choose a local video or camera. **Check current frame** matches distinctive printed labels, optional stage reference photos and local visual evidence. The ranking includes an evidence summary. **Check during playback** samples at eight-second intervals when the reader is free. A suggestion links to the candidate stage. Review its conditions and confirm it manually when the work has been observed.
4. **Export guide** downloads cited form fields, the graph, grounded `keyFindings`, `pipelineDiagnostics`, evidence, review decisions and timestamped manual confirmations as JSON; the Key Findings panel also supports copying or downloading an audit-ready Markdown Proctor Supervision Brief (`formatKeyFindingsMarkdown`). Files and the session live in tab memory. Export before closing the tab.

The on-device workspace runs without the Cueveris API or a provider key after the app and reader assets are available. The app's server-analysis workspace is an explicit alternative in setup. A recording selected during setup stays in the browser until the workspace is chosen.

## Supported sources

| Input | Evidence recovered |
| --- | --- |
| TXT, Markdown, CSV, TSV | Text, lists and table cells. Quoting, multiline cells, comma or semicolon exports, and spreadsheet separator declarations are supported. |
| HTML, XHTML | HTML5 lists, tables, definition lists and saved controls with visible labels, selected options or accessibility labels. |
| DITA task | Authored commands, substeps, prerequisites and results. A command that needs an external publishing map is flagged. |
| PDF | Visible filled AcroForm widgets, static captions in hybrid XFA forms, positioned text, numbered sections, tables and selectively rendered scans. |
| DOCX, PPTX, XLSX, ODT, ODP, ODS | Paragraphs, lists, table or sheet cells, slides and supported embedded images. Some native slide connectors carry both endpoints. |
| PNG, JPEG, TIFF, BMP, WebP, GIF, AVIF | Image text and coordinates at bounded resolution. TIFF supports multiple pages. Additional codecs such as HEIC depend on the browser. |
| BPMN, draw.io, Mermaid, SVG | Explicit workflow edges where the format supplies them, diagram labels and supported raster arrow evidence. |

Printed OCR ships with English, French, German, Italian and Spanish. The narrative activity model and the optional handwriting readers target English. A full page can include symbols, equations, handwriting or nested layouts that these readers cannot reliably interpret. Reader notes and source inspection are part of the workflow.

A collection accepts 12 sources and 64 MiB in total. Each source is limited to 24 MiB and 40 pages or sections. Individual readers apply additional bounds to expanded archives, image resolution and extracted text. A failed file returns a named notice. Other files in the selection can still contribute evidence.

## Library API

The npm package exposes ESM and TypeScript declarations. The graph and native-text APIs also run in Node 24. PDF rendering and image recognition use browser workers and canvas. Bundle the browser API with your app. Stage the supplied reader assets in a same-origin static directory during installation or build.

```js
// Build-time Node script. The target is served by your application.
import { prepareDocumentAssets } from '@cueveris/document-intelligence/prepare-assets';
await prepareDocumentAssets('public/document-readers');
```

```ts
import {createBrowserDocumentEngine} from '@cueveris/document-intelligence/browser';
import {extractDocumentFields} from '@cueveris/document-intelligence/fields';

const reader = createBrowserDocumentEngine({
  assetBase: new URL('document-readers/', document.baseURI).href,
});
try {
  const {guide, notices} = await reader.importDocuments(files, {
    language: 'eng',
    onProgress: event => showProgress(event),
  });
  const fields = guide.sources.flatMap(source => extractDocumentFields(source));
  const text = await reader.readFrame(frameBlob);
  const decision = await reader.judgeFrame(guide.graph, {
    text, image: frameBlob, seconds: video.currentTime,
  });
  displayGuide({guide, notices, fields, decision});
} finally {
  reader.dispose();
}
```

Keep one engine per open workspace and dispose it when the workspace closes. Imports, OCR and model jobs accept an AbortSignal. An interrupted job releases its worker. Subsequent queued requests can start a fresh worker. `processDocuments`, `createDocumentSession`, `assembleGuide`, `correctBlock`, `buildProcessGraph`, `assessStageReadiness`, `analyzeDocumentPipeline`, `generateKeyFindings`, and `formatKeyFindingsMarkdown` are available through the package root. Dedicated ESM subpaths provide focused imports:

- `/layout` — `[0, 1000]` spatial features (`extractSpatialBlockFeatures`), multi-column XY-Cut++ (`orderBlocksXyCutPlus`, `detectRunningHeadersFooters`), Split-and-Merge borderless/multi-page table recovery & arithmetic auditing (`recoverTables`, `validateTableArithmetic`), and quadrant k-NN spatial graphs (`buildSpatialGraph`, `extractSpatialKeyValueLinks`).
- `/pipeline` — 4-tier cascade quality & reference-free CER estimation (`assessDocumentCascade`, `assessPageQuality`, `estimateRasterQuality`) and the unified 5-layer orchestrator (`analyzeDocumentPipeline`).
- `/ml` — 15-state BIO Linear-Chain CRF (`extractCrfSpans`, `viterbiDecode`, `forwardBackward`), clause-scoped Assertion Status (`classifyAssertion`), canonical SI unit & heterogeneous entity graph (`buildHeterogeneousEntityGraph`), seeded Isolation Forest + Local-DIFFI (`detectBundleAnomalies`), and Platt/PAVA calibration + cost-sensitive 3-way HITL routing (`calibrateConfidence`, `routeHitlDecision`, `computeECE`).
- `/findings` — Hybrid BM25+dense RRF retrieval (`HybridEvidenceIndex`, `hybridRetrieve`), Boolean Criteria Decision Trees (`buildStageCriteriaTree`, `evaluateCriteriaTree`), 4-check Faithfulness/NLI Guardrail (`verifyClaimFaithfulness`, `enforceFaithfulnessGuardrail`), and the 8-section Proctor Supervision Brief (`generateKeyFindings`, `validateKeyFindingsSchema`, `formatKeyFindingsMarkdown`).
- `/fields` — Trainable field classifier and cited form-value extractor (`analyzeDocumentFields` returning `fields`, `reviewCandidates`, and distant `headerLinks`, plus multi-line wrapped value continuations).
- `/decision` — Pure video-stage decision API (`decideVideoStage`).
- `/limits` — Collection caps for a lightweight upload screen.

## Photographed paper

Enable **Read English handwriting** for handwritten notes. For paper receipts, use the default English reader. A mobile text detector locates faint or rotated lines, and the source inspector retains the original position of each reading. Ambiguous amounts and low-confidence text can be checked against the page. Try the two photographed examples or rerun the full evaluation using the licensed test set. [Real paper examples](examples/real-paper/) · [Methods, tests and limitations](research/real-paper.md)


## Choosing a reader

Use `analyzeDocumentFields(source, {page})` from the fields entry point to retrieve `fields` and `reviewCandidates`. Candidates retain their label and value block IDs and the reason they need inspection. The guide export includes them under `fieldReviewCandidates`. Named PDF controls keep the designer's caption and the original reading after a correction. `retainEligibleConfirmations` replays operator observations after a dependency or condition changes.

The inspection desk example combines an authored procedure with a saved HTML form. Upload both files in one selection. [Procedure](examples/inspection-desk/inspection.dita) · [Inspection record](examples/inspection-desk/record.html)

The app first uses native text, form widgets, table cells, OCR or directed connectors. English narrative actions can use the small trained linear activity classifier. In **Analyze this page**, **Find action passages** returns complete sentences with their original conditions. **Describe this figure** uses legible source evidence where available. The source inspector can run SmolVLM-256M locally for unresolved evidence. Text generation can select only numbered input sentences. The operator reviews every visual proposal against its page. [Browser model experiments](research/browser-semantic-model.md)

The build installs a SHA-verified SmolVLM checkpoint at an immutable revision. For an air-gapped build, set `CUEVERIS_SEMANTIC_MODEL_DIR` to a pre-provisioned copy structured like the pinned Hugging Face model directory. At runtime the tab fetches static files from the same origin. A device with WebGPU uses its GPU, and compatible CPU-only devices use WebAssembly. Turn off browser vision for a session that needs only OCR and matching. The application and assets must be reachable on first use. [Model asset manifest](assets/semantic/files.json)

Enable **Read English handwriting** to try the bundled Paddle recognizer on uncertain lines. Run `node scripts/install-handwriting-pack.mjs` before the frontend build to provision the optional TrOCR reader. Its alternative is shown alongside the original reading. The repository includes training and held-out results for the activity tagger, arrow classifier and handwriting adapter. The generic visual model retains its publisher weights. [Model training](research/models.md)

Use `addStageReference(graph, stageId, image)` to learn the appearance of a stage from operator-labelled reference photos. Reference descriptors live in the current guide session. Selecting a reference candidate shows its visual evidence and leaves completion to the operator.

## Examples and verification

- Import the label station's Markdown instruction and CSV workcard, then open its four-second recording. The second stage requires the first. Check both visible workcard cues with the application APIs disabled. [Label station](examples/label-station/)
- Import the mixed PDF, a scanned calibration card, Word workcard, PowerPoint flow, BPMN and draw.io examples together. Compare native and OCR evidence in the inspector. [Format examples](examples/formats/)
- Import a filled AcroForm and corroborating CSV, follow a value back to its widget and export its evidence. [Dispatch release](examples/field-station/)
- Follow the conditional packing route, a return for relabelling, and a corroborating workcard. [Branching process](examples/workflow/)

```sh
# In this package, using Node 24+
npm ci
npm test
npm run build
npm run test:formats:browser
npm pack
# In guidance-app/frontend, after the normal project setup
npm run build
npm run test:documents
# Include real WebGPU/WASM inference in the normal application
CUEVERIS_TEST_BROWSER_MODEL=1 npm run test:documents
```

The [research and validation report](research/README.md) explains the implementation sequence, model choices, measurements, and remaining field-validation work. The [5-layer ML & DL pipeline technical reference](research/ML_DL_DOCUMENT_PIPELINE.md) details the spatial layout, CRF/assertion/entity-graph/anomaly/calibration layers, and the grounded Key Findings & Proctor Supervision Brief engine.
