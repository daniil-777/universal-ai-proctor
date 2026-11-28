# Browser architecture and experiment design

28 November 2026 · Cueveris Document Intelligence 0.2

## Implementation sequence

1. Trace intake → extraction → evidence graph → video suggestion → operator confirmation → export. Freeze the previous package and record a browser baseline with its native model running.
2. Retain directly available evidence. Parse native form widgets, rows, paragraphs and directed connectors. Prefer cited syntax, OCR, the trained activity classifier and deterministic constraints when they recover the requested information.
3. Give document parsing and optional generation separate serial workers. Cache exact evidence in bounded memory, reuse warm recognizers and terminate interrupted workers. Load only the model components needed for the request. A weak or absent observation can request more evidence. Conflicting observations require review.
4. Test the published workers, normal application entry points, camera acquisition and failure paths. Measure field recognition, field linking, phase retrieval, model grounding, cold start and warm latency separately. Report errors and abstentions alongside successful outputs.

## What goes into the browser

The source reader handles native Office structures, PDF glyph positions, visible filled AcroForm controls, delimited text and process notations. A mixed PDF can have usable native text and scanned regions on the same page. The library keeps their page positions and OCR confidence where available. Printed OCR supports English, French, German, Italian and Spanish. English handwriting uses a small CTC recognizer and an optional second reading from TrOCR. [Format evaluation](formats.md) · [Recognition and training](models.md)

Two-field rows, labelled values within one line and spatially aligned OCR boxes supply form data. The field router recognizes 11 known process-field types. Exact aliases run first. A multinomial naive Bayes classifier uses word identity and character trigrams to generalize to inflections. Explicit delimiters can also establish an unfamiliar printed field name. The router retains literal values, including unit strings, date order and leading zeros. Labels and values each carry a source block ID. [Classifier implementation](../src/fields/labels.ts) · [McCallum and Nigam](https://www.cse.iitb.ac.in/~soumen/readings/papers/McCallumN1998event.pdf)

The graph distinguishes source order, hard prerequisites and conditional routes. The activity tagger was trained using document-family splits. A graph revision invalidates prior confirmations in the workspace. Text selection by the model accepts only numbered sentences from the source. Figure captions are operator-reviewed proposals. [Process extraction and PET](https://arxiv.org/abs/2203.04860) · [Graph experiments](workflows.md)

The quantized generic model runs locally using Transformers.js and ONNX Runtime. Chrome used the Apple GPU and also executed single-thread WASM inference with WebGPU disabled. A nearly uniform frame needs no model. Data saver or a reported memory budget of 2 GiB or less defers automatic generation. The source inspector offers an explicit override. [ONNX Web performance](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html) · [Transformers.js local assets](https://huggingface.co/docs/transformers.js/custom_usage) · [Measured costs](browser-semantic-model.md)

## Field experiments

In an authored 88-header set, 66 labels referred to supported field types and 22 were open-set negatives. An English exact-key baseline recognized 6 positives. The multilingual dictionary recognized 24. The statistical classifier and the shipped combination each recognized 50, with zero incorrect accepted labels in this set. The probe mixes known aliases and unseen spellings and measures classification given a label. Actual value linking is a separate task. [Labels, negatives and scoring](../benchmarks/fields.mjs) · [Full results](results/fields.json)

The external experiment uses all 50 forms in the original FUNSD test split and all 837 distinct directed question–answer links. The production linker receives gold text and normalized entity boxes. All gold roles and links are stripped before inference. On this split dictionary plus alignment produced 25 correct and 9 incorrect links. Adding the learned classifier produced 40 correct and 18 incorrect. Recognizing unfamiliar printed delimiters produced 219 correct and 50 incorrect, with 26.2% recall across all gold links and 81.4% precision. This uses the original annotations and measures linking independently of OCR. The last routing variant was added after inspecting the earlier aggregate results, so this split serves as a development audit for that change. No FUNSD content or learned weights from it are distributed. [FUNSD dataset](https://guillaumejaume.github.io/FUNSD/) · [Evaluation code](../benchmarks/funsd.mjs) · [Complete counts](results/funsd.json)

## Timing

Five fresh Chrome contexts used the same two native workcards, scan, prerequisite check and labelled figure in both versions of the app. Each figure had to return the barcode before the clock stopped. The earlier version called the native model twice per context. The browser release loaded zero semantic weights and made zero inference requests for the same work. Median elapsed times were 1,915 → 218 ms for the native guide, 3,326 → 828 ms for the scan, and 1,851 → 56 ms for the first figure review. The slowest new first scan took 16,992 ms. OS caching, local file hydration and concurrent work affect wall-clock measurements. These timings include the UI and automation. [Baseline runs](results/browser-v0.1.json) · [Browser runs](results/browser-v0.2.json)

## Reproduction

The native two-document guide, blocked prerequisite and scanned barcode also passed in Firefox 155 and WebKit 26.5. Both used local production assets with application APIs unavailable. The camera and model experiments used Chrome. [Cross-engine results](results/portability.json)

Use Node 24 and Chrome. Run `npm ci` and `npm run build` in the library. Stage reader assets and build the frontend before the UI tests. `node benchmarks/fields.mjs` runs the field classifier. `node benchmarks/funsd.mjs /path/to/dataset.zip` runs the public form-linking benchmark. `node benchmarks/browser.mjs` measures the running app at port 8101. Set `CUEVERIS_BENCH_ORIGIN` to compare a different serving origin. Run `CUEVERIS_TEST_BROWSER_MODEL=1 npm run test:documents` in the frontend for the complete document and camera workflow. [Reproducible examples](../examples/) · [Video and decision experiments](video-decisions.md) · [Camera experiments](camera-and-workspace.md)
