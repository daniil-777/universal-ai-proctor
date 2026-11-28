# Reading process evidence on the device

27 November 2026

The document reader has two jobs. It must recover the wording and it must identify where that wording came from. An incorrect connection between two correctly transcribed instructions can change the workflow. Cueveris therefore preserves the original page, row, labels, visible connector direction and available reading bounds as distinct inputs to the process graph.

## Native structure

Office Open XML stores Word paragraphs, table cells, PowerPoint shapes, workbook cells and relationships in a packaged representation. OpenDocument provides analogous paragraph, list, table and drawing elements. Reading those records gives Cueveris an inexpensive first pass and preserves information a raster image can lose, including empty spreadsheet cells and explicit shape endpoints. The implementation resolves internal part references, follows the presentation or workbook's declared order and reads saved worksheet values. It never needs to execute formulas, macros or embedded programs. [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/) · [OpenDocument 1.3 schema](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part3-schema/OpenDocument-v1.3-os-part3-schema.html)

BPMN sequence flows identify their source and target by ID. A modelled connection is stronger evidence than two text boxes placed near each other. Cueveris preserves named gateway branches, follows draw.io endpoints and reads explicit arrowheads on PowerPoint connectors. SVG text and descriptions can be read as labels. An arbitrary collection of SVG paths requires visual review. [BPMN 2.0.2 and its machine-readable schemas](https://www.omg.org/spec/BPMN/2.0.2/)

PDF.js exposes positioned text items, drawing operations and independent page rendering. Cueveris first collects native glyph positions. A geometric pass rejoins runs, recognizes aligned rows with a procedural header and orders simple two-column material. An image placement on the same page triggers selective OCR of the figure. A scan or a short-label vector diagram triggers page rendering. Full-width headings, complex marginal notes, uncommon writing modes and untagged reading order still need operator inspection. The linked extraction tests describe the supported cases. [Mozilla PDF.js display API](https://github.com/mozilla/pdf.js/blob/master/src/display/api.js)

## Scan recognition and layout

Tesseract uses Leptonica preprocessing and supports multiple page-segmentation modes. Its maintainers document the effects of resolution, skew, shadows, transparency and table layout. Tesseract.js accepts local worker, WASM and language paths and can return structured OCR blocks. Cueveris uses its LSTM recognizer in a worker, normalizes line coordinates, tries sparse-text segmentation after a poor first pass, and carries each line's recognizer score to review. Treat the score as a relative signal for review. Probability calibration requires a labeled target corpus. The archive includes integer English, German, French, Italian and Spanish language packs. [Tesseract image-quality guide](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html) · [Tesseract.js local installation](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md) · [Tesseract.js recognition API](https://github.com/naptha/tesseract.js/blob/master/docs/api.md)

Printed tables, handwriting, formulae and line ordering should be scored separately. PP-StructureV3 combines layout detection, reading-order restoration and specialized table, chart and formula components. PubTables-1M supplies cell, structure and header supervision for table detection and structure recognition. Its source material is scientific articles, so target-domain work cards still need separate evaluation. DocLayNet adds human-annotated page regions across more varied sources. A detector trained on it is a candidate for complex layouts when Cueveris's geometric parser fails. Cueveris currently ships the geometric and lightweight OCR paths described above. [PP-StructureV3](https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/algorithm/PP-StructureV3/PP-StructureV3.en.md) · [PubTables-1M](https://arxiv.org/abs/2110.00061) · [DocLayNet](https://arxiv.org/abs/2206.01062)

## Recognition escalation

For weak English line crops the optional local reader evaluates PaddleOCR's lightweight recognizer. A crop detector and a recognizer solve different tasks. A legible line cropped through its ascenders or joined to another line can produce an incorrect result despite a high decoder score. Microsoft TrOCR is a relevant generative comparator for isolated handwritten lines trained on IAM. Applying it to an entire manual would first require line localization and reading-order reconstruction. [PaddleOCR recognition model documentation](https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/module_usage/text_recognition.en.md) · [Microsoft TrOCR model card](https://huggingface.co/microsoft/trocr-small-handwritten)

For complex figures, a compact vision-language model can generate structured markup. SmolDocling's authors describe a 256-million-parameter model that predicts localized page elements using DocTags. This makes it a candidate for symbol-heavy figures or difficult tables. Generated units, arrow directions and negations must be traceable to a visible region before an operator applies a proposed stage. OmniDocBench's multiple document sources and separate layout, text and order annotations offer a better evaluation design than one average OCR score. [SmolDocling](https://arxiv.org/abs/2503.11576) · [OmniDocBench](https://arxiv.org/abs/2412.07626)

## Evaluation design

Use held-out manuals, writers and devices. Annotate exact strings and line rectangles for photographed pages, cell coordinates for native tables, stage-to-stage edges including direction and guard, and evidence locators for the final guide. Include rotated camera images, faint handwriting, multipage TIFFs, blank sheets, watermarks over scans, a selectable PDF page with a scanned insert, conflicting documents and unlabeled connectors. Measure character error rate, stage precision and recall, directed-edge precision and recall, incorrect automatic proposals, review rate, cold and warm latency and peak memory. Split by document family and writer before any adaptation. These are proposed evaluation measures. The included synthetic fixtures establish functional behavior on this implementation.

## Measured reference run

Chromium 158.0.8127.88 ran the production-built reader on an Apple M3 Pro with 36 GiB of memory. Local HTTP served the installed engines and language data. Each timed file opened a fresh reader. The browser reused its asset cache within the run. These are single-file wall times with the fixture page already open. The test intercepted requests outside the local origin and recorded zero such requests and zero page errors. The same suite exercised a module worker, page previews and cancellation. [Executable browser test](../tests/formats/browser.mjs)

| Input | Verified recovery | Time |
| --- | --- | ---: |
| Printed PNG card | Both instructions and their normalized bounds | 510 ms |
| Three-page PDF | Native page, scan, and native text alongside an embedded scan | 1,053 ms |
| Word table with image | Native cells and OCR of the embedded card | 489 ms |
| Two-slide PowerPoint | Directed connector and source slide | 6 ms |
| Upward flowchart PNG | Three OCR labels and two upward connections | 334 ms |
| Two-page TIFF | Both instructions on both pages, including rotated storage | 574 ms |

The PDF and Office samples intentionally share text. Checking the file, page and method of each citation detects a duplicate attributed to the wrong input. The fixture has no real handwritten field, torn page or complex engineering schematic. Evaluating those materials requires labeled data from the intended workflow. [Reproducible format examples](../examples/formats/README.md)
