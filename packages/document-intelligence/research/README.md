# Edge document processing for Cueveris

## Browser release · 28 November 2026

The current release uses WebGPU or WASM for ambiguous images and passages. It includes form-field comparisons on the official FUNSD test split, browser-only natural-video trials, camera experiments and end-to-end timing. [Browser architecture and measurements](browser-architecture.md) · [Video decisions](video-decisions.md) · [Model evaluation](browser-semantic-model.md) · [Camera and review](camera-and-workspace.md)

## Initial release · 27 November 2026

The following sections document the earlier release and its native multimodal comparison.

## Decision

Recover explicit structure first. Spend recognition and generation time only on the regions that need them. Keep a citation for each extracted action and a separate record of what an operator observes in the video. This makes a five-line workcard fast to open and lets the operator inspect a doubtful reading before it affects a stage.

## What changed in the existing application

The original setup and sources drawer accepted a single text, Markdown or delimited file. The browser posted its bytes to the reference upload route. The backend extracted rows, stored the reference in the session and reused it in visual and question-answering prompts. The separate report-intelligence package already had server-side PDF and OCR utilities for its report assistant. Those utilities depend on host processes and solve a different part of the workflow. [Original upload path](../../../frontend/src/lib/guidanceState.ts) · [Reference and guidance routes](../../../backend/src/app.ts) · [Report document extraction](../../report-intelligence/src/documents.ts)

The new primary document action runs a batch in a browser worker. The operator can open a cited guide and apply it to local video or a camera within Cueveris. The initial recording selection is deferred so the operator can choose this workspace after selecting the recording. The original server workflow remains available through its labelled setup option. [Import worker](../../../frontend/src/lib/deviceGuide/reader.worker.ts) · [Document workspace](../../../frontend/src/components/documents/DocumentWorkspace.tsx)

## Research questions and implementation plan

| Question | Implementation decision | Evidence to check |
| --- | --- | --- |
| What structure survives without OCR? | Read native PDF positions, Office text and cell relationships, BPMN/draw.io endpoints and explicit stage references. Render a region when the native representation lacks usable visual text. | Verify reading order, page provenance, original cell boundaries and connector direction separately. [Format research](formats.md) |
| How much can classical methods recover? | Use geometric ordering, segmentation, explicit syntax, a small trained arrow classifier and a quantized linear activity tagger. Preserve competing values and review flags across source merges. | Hold out diagram styles and document families. Measure activity and relationship extraction independently. [Workflow research](workflows.md) · [Model experiments](models.md) |
| When does local neural inference help? | Use Tesseract LSTM for printed text, Paddle CTC for weak English line crops and optional TrOCR for a second reading. Ask a local multimodal model about difficult figures or clauses only on request. | Measure character errors, wrong words, latency, and incorrect stage proposals. [Handwriting experiments](models.md) · [TrOCR paper](https://arxiv.org/abs/2109.10282) |
| How should Cueveris apply a guide? | Keep document order, obligations and conditional routes distinct. Video OCR and vision return candidates. The operator records completion against the video clock. | Check the entire path with server APIs disabled, including a rejected prerequisite, uncertain OCR, keyboard correction and JSON export. [Browser tests](../../../frontend/tests/document-import.spec.ts) |

## Method comparison

**Layout and tables.** Native tables and identified diagram endpoints are often already encoded in the document. Visual recovery is necessary when a scanner removes them. Table Transformer learns table detection and cell structure from page images. LayoutLMv3 jointly pretrains on language and layout-aware image features. Both are useful candidates for dense page structure when fine-tuned for the target documents. Neither directly supplies a verified procedure graph. The shipped reader handles ordinary layouts geometrically and retains the page image for inspection. [Microsoft Table Transformer](https://github.com/microsoft/table-transformer) · [LayoutLMv3](https://arxiv.org/abs/2204.08387)

**End-to-end page models.** SmolDocling and Granite-Docling can translate page images into structured markup, including complicated tables and figures. They are credible candidates for a future hard-page benchmark. Generating a whole page can introduce transcription or ordering errors, and parameter count alone gives no latency estimate for a particular device. We implemented selective recognition and evaluated a local multimodal fallback on a specific review task. [SmolDocling paper](https://openaccess.thecvf.com/content/ICCV2025/papers/Nassar_SmolDocling_An_ultra-compact_vision-language_model_for_end-to-end_multi-modal_document_conversion_ICCV_2025_paper.pdf) · [Granite-Docling model card](https://huggingface.co/ibm-granite/granite-docling-258M)

**Activities and relationships.** The PET annotations distinguish activities, actors, gateways and relationships. A classifier identifying a verb has less evidence than a numbered prerequisite or a named connector. The library uses its English activity tagger to propose complete source sentences. Explicit references establish directed edges. Revisions or complementary workcards can repeat a stage while disagreeing on a condition. The merger requires corroborating evidence before combining a gated stage with an unqualified entry. [PET dataset](https://pdi.fbk.eu/pet-dataset/) · [Cueveris training and error analysis](workflows.md)

**Grounded local generation.** The optional llama.cpp adapter constrains output to a small JSON schema. Text proposals must identify a real source block and quote a matching passage. The validator recovers the full sentence so a cropped quote cannot discard a negation. Operators inspect visual descriptions against their images. A schema constrains form and leaves semantic verification to the evidence and the reviewer. [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) · [Local adapter](../src/localReader.ts)

## Findings from iteration

1. A mixed PDF needed different reading methods on different pages, including a page with both native text and a raster figure. The browser format tests check all three paths. A clean printed calibration card and an embedded scan are included so this can be repeated on another device. [Format fixtures and measurements](formats.md)
2. A handwritten surname exposed a two-character error despite a plausible CTC score. The optional local TrOCR pass proposed the reference surname. Fresh synthetic arrow testing also exposed closed diamond shapes that resembled arrowheads. The detector now rejects those shapes. One public handwriting line and synthetic connectors measure mechanisms. Writer-diverse scans and full photographed diagrams are still needed for field accuracy. [Model experiments](models.md)
3. A CSV workcard repeated the Markdown guide's exact action and acceptance criterion but omitted its prerequisite column. The first implementation created an unqualified duplicate. The corrected graph has two stages in either upload order and preserves the gate. It also detects when a neutral card could incorrectly connect two differently qualified stages. [Regression tests](../tests/workflow/graph.test.js)
4. The local 4-bit Qwen3.5-4B initially selected the desk's opening hours alongside an action. After tightening the prompt and checking background text, the retest returned the full conditional barcode sentence. On this Mac the three warm calls took 2.63 s for passage selection, 1.30 s for the figure and 1.62 s for the video candidate. The figure described a carton barcode and the frame returned the documented scanning stage. These are three calls on one synthetic workcard from a warm server, with no claim about general scene accuracy. [Reproducible example](../examples/label-station/test-local-model.mjs) · [Qwen model card](https://huggingface.co/Qwen/Qwen3.5-4B)

5. An in-place correction to a stage title originally detached the instructions that followed it. Corrections now retain native table columns, source roles and adjacent instructions. A separate video test reproduced Chromium reporting its first paused frame ready while canvas still returned an empty image. Cueveris retries the same timestamp once with its warm reader, shows the words it recognized and abstains when evidence stays insufficient. [Collection regression tests](../tests/integration/collection.test.mjs) · [Video regression test](../../../frontend/tests/document-import.spec.ts)

## Verification on the running app

All 53 library tests and 401 frontend unit tests passed. The existing 13 browser workflows passed against the local deterministic backend. We ran the three new desktop and phone-viewport scenarios three times each against the production build, with remote origins blocked and application API requests returning an offline response. All nine runs passed. A fourth scenario used the real local Qwen3.5 4B vision projector to read the packing card. The operator reviewed the suggestion against the image and the exported guide retained the model reading and the reviewed stage. [Browser tests](../../../frontend/tests/document-import.spec.ts) · [Packing fixture](../examples/label-station/)

An independent Node 24 consumer loaded all six public entry points from the npm tarball and compiled against its declarations in strict TypeScript. It reconstructed the two-source packing guide, retained the prerequisite, and matched the blue-barcode frame text. The browser and model measurements were collected on a Mac. Phone layout was exercised at 390 CSS pixels. Target phone latency and peak memory remain unmeasured.

## What the measurements support

The structured legacy evaluation recovered 106 of 106 explicit stage titles in order across 13 guides. On a separate PET split the quantized tagger identified 45 correctly labelled activity heads, produced two false positives and missed 41. The complete conservative sentence pipeline proposed 18 of 55 annotated activity-bearing sentences. Unstructured prose can therefore omit important stages even when the suggestions look convincing. The source inspector lets the operator add a stage and retain the original passage. [Workflow evaluation](workflows.md)

Production qualification needs a corpus of the site's real SOPs, associated recordings and independent annotations. Evaluate scans by writer, language, lighting and camera. Score text with character error rate, pages by reading order and cell or table structure, graphs by stage and directed-edge precision/recall, and video candidates by stage confusion and abstention. Report cold/warm latency and peak memory on each target phone or workstation. OmniDocBench is a useful model for evaluating document components individually. Model-card scores and synthetic fixtures cannot establish those site-specific results. [OmniDocBench](https://openaccess.thecvf.com/content/CVPR2025/papers/Ouyang_OmniDocBench_Benchmarking_Diverse_PDF_Document_Parsing_with_Comprehensive_Annotations_CVPR_2025_paper.pdf)
