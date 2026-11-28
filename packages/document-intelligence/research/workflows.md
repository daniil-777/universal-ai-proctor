# Recovering process stages from mixed documents on the device

Research and local evaluation, 27 November 2026.

Cueveris can build editable, cited stages directly from the structure of a guide, assemble corroborating evidence from a second document and surface disagreements before a person applies the guide to video. The graph describes authored instructions. Video confirmation has a separate evidence trail. A 4 KiB trained English classifier extends coverage to some declarative prose. Ambiguous activities, branches and source conflicts need review.

## Evidence behind the design

**Treat activities, routing and acceptance as distinct questions.** Friedrich, Mendling and Puhlmann identify practical difficulties with passive voice, irrelevant examples, ordering and pronouns when building models from text. PET annotates activities, actors, resources, gateways, conditions and relations separately. Its CRF baseline achieved activity F1 of 0.81. It detected none of the rare parallel gateways in that evaluation. A high score for recognizing a verb gives little evidence for an order, a branch or its exit condition. [Friedrich et al.](https://frapu.de/pdf/caise2011.pdf) [Bellan et al., PET](https://arxiv.org/abs/2203.04860)

**A learned relation model needs labeled negative pairs.** The PET extension uses coreference resolution and a CatBoost relation classifier with entity types, distances and neighboring mentions. It reports a large excess of candidate pairs over positive relations and experiments with negative sampling. For this implementation I chose exact scoped labels and explicit connectors. A future relation model needs separate tests for absent, reversed, conditional and cyclic edges. [Beyond Rule-based Named Entity Recognition and Relation Extraction](https://arxiv.org/abs/2305.03960)

**Preserve diagram topology separately from OCR.** FlowLearn scores text recognition, node counts, connectors and reasoning separately. TextFlow uses an intermediate textual graph so errors in visual transcription and reasoning can be inspected independently. Cueveris uses authored connector endpoints from diagram formats and marks machine-read raster links for review. A simple decision with legible labeled exits becomes guarded edges carrying the incoming and outgoing citations. Disconnected labels provide no evidence of direction. Unlabeled decisions, joined decision chains and ambiguous endpoints surface in the review queue. [FlowLearn](https://arxiv.org/abs/2407.05183) [TextFlow](https://aclanthology.org/2025.naacl-long.180/)

**A generated model can be internally coherent while reporting the wrong procedure.** ProMoAI generates and refines formal process models interactively. Li et al. compared prompting and fine-tuning across increasing control-flow complexity. Fine-tuning performed best overall in their experiment, while their few-shot reasoning setup did well on complex or incomplete cases. I chose source passage selection for Cueveris's optional local language-model reader. Extractive suggestions can be compared with the original page, including quantities, negation and branch scope. A proposed activity cannot establish a video timestamp or a completion event. [ProMoAI](https://ijcai.org/proceedings/2024/1014) [Li et al.](https://aclanthology.org/2025.findings-ijcnlp.31/)

**Attach provenance to individual values and links.** W3C Web Annotation describes quote and position selectors. PROV-DM distinguishes derivation from source entities and activities. Cueveris stores the source ID, block ID, page, exact block quote and UTF-16 interval, with OCR method and bounding box when available. These are internal selectors. Quoted text indexes the extracted block, so OCR errors and parser-normalized table cells remain visible as such. [Web Annotation selectors](https://www.w3.org/TR/annotation-model/#selectors) [PROV-DM](https://www.w3.org/TR/prov-dm/)

## Implementation decisions

1. Read native structure first. The parser accepts explicit step headings, ordered stage numbers, labeled fields, native Office rows, quoted CSV/TSV and Markdown tables. It preserves the six editable Cueveris fields, processes source-local references in a second pass and retains global principles. Unstructured imperative and learned candidates carry a review flag.
2. Distinguish required predecessors, optional branch routes and presentation order. Explicit prerequisites block a stage until confirmed. Alternative incoming paths can converge. Combined AND and OR prerequisites with ambiguous grouping prompt review. A documented return remains visible without preventing entry into the first stage. Numbering expresses source order. It supplies no timestamp or proof that one physical event happened after another.
3. Match explicit stage names conservatively across files. Matching names with overlapping, identical detail can corroborate. Conflicting field values are withheld from the editable row and both versions are retained with citations. A supplement that omits a prerequisite must match both the written actions and acceptance criteria before sharing a stage. The combined stage keeps the stricter gate. A supplement compatible with two conflicting variants stays unassigned in the review queue. Identical names with different explicit guards stay separate. Repeated activities in one procedure retain distinct identities. A strongly connected component flags a possible repeat or a competing order.
4. Apply an English linear activity-head tagger as a fallback for narrative passages. It combines neighboring words, affixes and token shapes in 4,096 feature bins. Logistic regression uses AdaGrad and an L2 penalty. Quantization stores each weight in one signed byte. When a supported present-tense or passive construction passes the threshold, the candidate preserves the complete sentence for an operator. A recognized activity head alone cannot supply an edge.
5. Keep the inference path portable. The graph, rules, trained weights, readiness calculation and tests use ordinary JavaScript. Training runs with Node on CPU. No model or runtime network fetch is involved in this stage of processing.

## Measured behavior

| Evaluation | Local result | Interpretation |
| --- | --- | --- |
| Existing structured Cueveris guides | All 106 explicit stage titles returned in their original positions across 13 files, 12 byte-distinct | Checks compatibility with these formats. Wording and ordering have an explicit oracle. |
| Warm graph construction on Apple M3 Pro, Node 24.18.0 | Median 1.28 ms, 95th percentile 6.77 ms over 260 in-memory guide builds | Measures graph construction after ingestion. File access, document decoding, OCR and video inference have separate costs. |
| Quantized activity-head detector, held-out PET tokens | 45 true positives, 2 false positives, 41 missed activity heads among 1,041 tokens. Precision 95.7%, recall 52.3%, F1 67.7%. | Measures the first annotated token of an activity on 10 documents from two held-out families. |
| End-to-end sentence proposals on those same PET documents | 18 true positives, 1 false positive, 37 misses, 5 true negatives across 61 sentences. The imperative-only detector found zero of the 55 activity-bearing sentences. | Whole-sentence selection after grammatical safeguards. PET has few negative sentences in this split. Accuracy on arbitrary incoming documents remains an open measurement. |

The legacy comparison covers documents with explicit section headings. The mixed code-requirement and telemetry-table file in the repository is outside that comparison. The PET split groups document variants by the integer family before the dot. It uses 29 documents for training, six for validation and ten for final testing. Threshold selection used the validation set only, with a target precision of at least 88% and at least eight true positives. Repeating training reproduced the model bytes and evaluation counts. Results use Cueveris's own splits and activity-head task. The paper's published CRF experiment uses a different task and protocol. [Training measurements](../training/workflow/pet-evaluation.json) [Guide measurements](../training/workflow/guide-evaluation.json) [PET dataset card](https://huggingface.co/datasets/patriziobellan/PET)

## Run and reproduce

From the document-intelligence package, run the checked-in regression tests and compare the current handoff instructions with an older reader card.

```sh
node --test tests/workflow/*.test.js
node examples/workflow/run.mjs --conflict
```

For supervised training, the public PET v1.1 annotations contain 417 sentences. The authors list the data under MIT on the dataset card. The release here includes derived quantized weights and aggregate metrics. The training command reads only the supplied local JSONL file.

```sh
curl -fL https://raw.githubusercontent.com/patriziobellan86/PETv1.1/4bcacf71b5b191840789bb307c1a7f288a274ded/PETv1.1-entities.jsonl -o /tmp/cueveris-pet.jsonl
shasum -a 256 /tmp/cueveris-pet.jsonl
node training/workflow/train-activities.mjs /tmp/cueveris-pet.jsonl /tmp/cueveris-activity-model.js
cmp /tmp/cueveris-activity-model.js src/workflow/activity-model.js
node training/workflow/evaluate-guides.mjs /tmp/cueveris-pet.jsonl
```

The guide evaluator runs from a Cueveris checkout with the reference guide directory. The npm regression suite ships its own representative fixtures. Expected input SHA-256 is `11c42b268318529821a4e866926422507b078adfec839a967ce9baaa7ee11455`. Training accepts a third argument naming a local JSON split with `train`, `validation` and `test` arrays of document-family IDs. A site can train using consented local examples labeled with the same token schema. Keep revisions, templates and scans of one procedure together during splitting. For a new deployment, measure both activity recall and the false proposal rate on genuine nonprocedural pages, then independently score branch direction, conditions, source quote correctness and operator correction time. [Pinned annotations](https://github.com/patriziobellan86/PETv1.1/tree/4bcacf71b5b191840789bb307c1a7f288a274ded)

English narrative coverage is limited by the small business-process corpus. Explicit foreign-language step markers and native BPMN task declarations preserve source text. Free prose in other languages, conditional scope spanning pages, units or process thresholds hidden in graphics, parallel or nested gateways and indirect references can require operator interpretation. The applied model has no measured generalization claim for clinical or industrial operations.
