# Real paper evaluation

Cueveris 0.4.0 was evaluated with the file picker and JSON export in production Chrome. The page receives image bytes, and a separate local scorer reads the references after export. The benchmark disables application APIs and blocks requests to other origins. The GNHK samples are actual photographs of handwritten English notes. CORD supplies photographs of Indonesian receipts with labeled summary rows. Both datasets use CC BY 4.0. [GNHK authors](https://github.com/GoodNotes/GNHK-dataset) · [CORD authors](https://github.com/clovaai/cord)

## Reading photographed paper

A normal document uses its native structure or the print OCR worker. When **Read English handwriting** is enabled, a full page uses the pinned PP-OCRv5 mobile detector to find writing beyond the print reader's boxes. The default English reader can also use it for a difficult colour paper photo. Video frame sampling skips this extra paper pass. A library consumer can pass `paperDetection: false` to `importDocuments` to use the earlier region selection.

The 4,826,518-byte detector runs in one WebAssembly thread. Its probability map is grouped into connected components, expanded and aligned to the ink. Short glyphs borrow the predominant page direction when their own orientation is ambiguous. Each proposed reading retains a box in the original image. The English CTC recognizer reads at most 72 regions and tries local illumination correction on at most 16 weak regions. The optional TrOCR decoder can read up to two remaining patches. A weak generative reading stays available for source review. A cropped handwritten line also gets a whole-strip reading to recover text between print OCR boxes. [PaddlePaddle checkpoint and inference configuration](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/tree/e6f4fa85f00e168c862bc462aebca69eef9b3d3d) · [Differentiable Binarization](https://arxiv.org/abs/1911.08947) · [Microsoft TrOCR](https://huggingface.co/microsoft/trocr-small-handwritten)

The field linker pairs an explicit payment label with a single complete amount on the same line or in a clear right-hand column. Two possible amounts or an intervening label prevent automatic pairing. It preserves the written currency, signs, separators, page and block IDs. The workflow reader uses line geometry and grammar to join interrupted OCR instructions. Each original line keeps its own citation and character offsets.

## Repeat the tests

The evaluated environment used Node 24.18, Python 3.12.4, Pillow 13.0.0 and PyArrow 26.0.1. The two packaged photos also ran in Chrome, Firefox and WebKit. The receipt produced three exact fields, and the note produced four cited stages in each browser. Run `node benchmarks/paper-browsers.mjs` for that check.

Use the supplied `Cueveris-real-paper-test-set.zip` or prepare the data using Python 3.11 or later with Pillow and PyArrow. The optional download fetches four pinned Parquet shards and verifies their SHA-256 values. It uses approximately 1.2 GB of temporary storage. The compact test archive already contains all selected full pages, line crops and reference manifests.

```sh
python3 -m pip install pillow pyarrow
python3 benchmarks/prepare-paper.py /tmp/cueveris-shards /tmp/cueveris-paper-data --download
```

Serve the production Cueveris app locally. Run the following from the library with Node 24, Chrome and the locked development dependencies installed. Use the extracted archive's `data` directory in place of `/tmp/cueveris-paper-data` if needed. Set `CUEVERIS_BENCH_ORIGIN` when the app is served on a port other than 8101.

```sh
npm ci
npm test
node benchmarks/real-paper.mjs /tmp/cueveris-paper-data hand-dev pages
node benchmarks/real-paper.mjs /tmp/cueveris-paper-data hand-test pages
node benchmarks/real-paper.mjs /tmp/cueveris-paper-data hand-test lines
node benchmarks/real-paper.mjs /tmp/cueveris-paper-data receipt-test pages
node benchmarks/paper-procedure.mjs /tmp/cueveris-paper-data
```

## Scoring

- Full handwriting pages require the correct case-folded word at the annotated position. At least 40% of the reference word box must overlap the emitted line box. Matches are one-to-one, with closer vertical centers preferred. All exported text tokens count as proposals. Surrounding printed text and unannotated symbols may reduce precision.
- Diagnostic lines use independently annotated crops. Character and word edit distances include insertions, deletions and substitutions after Unicode, case and whitespace normalization. Punctuation and spelling differences count. The recognizer receives only the pixels of each crop. Crop scores exclude the difficulty of finding the line on the full page.
- Receipt scoring requires the printed summary label and complete value from a single annotated row. Unicode, case and runs of whitespace are normalized. Currency punctuation and internal spacing are significant. Every automatically exported field counts as a proposal, including any field outside the benchmark's labeled summary rows.
- The scheduling note is one disclosed development example. Four manually annotated activity anchors were checked against the independent transcription, in order, with valid original citations. This case evaluates action content. It is too small to establish a general rate for handwritten procedures.

Development used six handwriting pages and eight receipts. The frozen release was then evaluated on six other notes and eight other receipts from the published test splits. Writers were not independently identified. Batch timings include startup and the UI export and varied with concurrent tests. The results are documented per image. [Measurements](results/real-paper-0.4.json) · [Ready-to-import samples](../examples/real-paper/)

