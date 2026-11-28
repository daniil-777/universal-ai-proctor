# Recognizing a documented stage in edge-device video

28 November 2026

Cueveris can identify a workcard that says “scan blue barcode” and decline a frame that shows two competing workcards. The same matcher faces a different problem when a video shows an object without a readable label or recognizable action. This evaluation measures those cases separately. A stage suggestion names a possible scene. Completion remains an operator action governed by the source graph.

## Research and design decisions

Fielded retrieval assigns different importance to a title, an observable acceptance criterion and a general objective. Svore and Burges studied how BM25-style ranking behaves across fields. Cueveris borrows inverse document frequency and field weighting. Each guide supplies its own vocabulary, so a recurring tray or tool receives less weight than a distinguishing label. The score here caps term frequency at one to prevent an OCR echo or repeated guide text from acting as a second witness. It is an inspectable ranking score without probability calibration. [Svore and Burges, 2009](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/LearningBM25MSRTechReport.pdf)

The TREC confusion track tested information retrieval on optically recognized documents. It found that retrieval could compensate for a range of OCR errors. Short video labels offer much less redundant evidence than complete documents. Cueveris therefore restricts approximate matching to OCR words already present in the current guide. Boundary-marked character bigrams and trigrams retrieve candidates. A one-edit check admits a single insertion, deletion, substitution or adjacent transposition. A tie between plausible neighbors keeps the word unresolved. An alphanumeric asset ID must match the source ID exactly. Generated captions use exact normalized tokens. [Voorhees and Garofolo, Retrieving Noisy Text](https://www.nist.gov/publications/retrieving-noisy-text)

Temporal models can suppress rapid fluctuations and also smear real action boundaries. MS-TCN learns frame classifications and a smoothing loss on labeled action sequences. VINA grounds instructional articles in video using narration, visual features and order. Cueveris has no representative labeled action clips for each newly uploaded guide, and a user can scrub directly to any time. It uses a four-second, strictly forward continuity window. The preceding stage can support a slightly weaker current match with two independent current terms. Empty frames, exact ties, repeated timestamps and backward or distant seeks receive no temporal evidence. [Abu Farha and Gall, MS-TCN](https://arxiv.org/abs/1903.01945) [Mavroudi et al., VINA](https://openaccess.thecvf.com/content/ICCV2023/papers/Mavroudi_Learning_to_Ground_Instructional_Articles_in_Videos_through_Narrations_ICCV_2023_paper.pdf)

Selective prediction trades coverage for risk among answered cases. Both quantities matter. A system can be completely wrong on the few frames it accepts, or appear error-free by abstaining on every frame. For this reason the evaluation publishes every decision, the number of wrong suggestions and the number of positive cases left unanswered. [Geifman and El-Yaniv, SelectiveNet](https://proceedings.mlr.press/v97/geifman19a.html)

A compact vision-language model offers an additional observation for photos and footage with little legible text. The shipped 256M-parameter SmolVLM model has an English model card, Apache 2.0 weights and ONNX support. Its caption can omit a decisive tool, confuse two related motions or name an object that the frame does not resolve. The library submits a guide-blind visual question and retrieves against the returned text locally. [SmolVLM model card](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct)

## Implemented decision

The weakly cached stage index weighs the title at 1.00, criteria at 0.92, actions at 0.83, tools at 0.48 and objectives at 0.42. An in-place edit or reorder rebuilds the index. Each query token contributes its maximum field weight, normalized guide IDF and OCR similarity. The score combines weighted query coverage with a saturating evidence-mass term. Whole-input repetition cannot inflate either. Timestamps embedded in guide fields are stripped before indexing.

A suggestion needs at least two different matched terms and either a distinctive title term or two distinctive action or criterion terms. A purely spatial cue such as “right side” is insufficient. The default acceptance floor is 0.54 with a lead of at least 0.105 over the runner-up. A continuous preceding match can lower those floors to 0.51 and 0.06 respectively. These are development-set operating points. Scores and up to five candidates remain available for inspection. [Retrieval](../src/decision/retrieval.ts) [Decision](../src/decision/index.ts)

The detector scopes common English negatives, hypothetical clauses, questions and references to past frames. Independent OCR and visual descriptions that name different current actions produce an abstention. Explicitly incompatible colors, directions and same-prefix part numbers reject otherwise plausible matches. Source review, hard prerequisites, condition checks and alternative prerequisite routes use the same readiness rules as the manual workflow. Clear evidence can still identify a later stage encountered out of order. The returned reason describes pending requirements and confirmation state is untouched. [Readiness rules](../src/workflow/readiness.js) [Regression cases](../tests/decision/video-stage.test.ts)

## Comparable results

The four artificial development guides provided 24 positive and 24 deliberately ambiguous, negative or unrelated observations. The first hybrid implementation selected 21 correct stages, made two false selections and missed three positives. Inspection found isolated equipment/position cues and accidental fuzzy matching in generated captions. Corrections restricted OCR expansion to the OCR channel, required a stronger field anchor and broadened common glyph handling. The final fixed three-guide evaluation contains 30 independently written cases across darkroom work, bicycle hubs and weaving. A separate 23-observation serial challenge includes deliberately constructed boundary cases to exercise continuity. These studies compare decision policies on known inputs. They do not estimate a production error rate.

| Evidence and policy | Correct stage | Wrong stage | Missed positive | Correct abstention |
| --- | ---: | ---: | ---: | ---: |
| Development guides, existing exact overlap | 18 | 15 | 6 | 9 |
| Development guides, final | 24 | 0 | 0 | 24 |
| Three held-out guides, existing exact overlap | 12 | 11 | 3 | 4 |
| Three held-out guides, fielded exact matching and rejection | 12 | 0 | 3 | 15 |
| Three held-out guides, OCR character recovery | 15 | 0 | 0 | 15 |
| Serial challenge, existing exact overlap | 12 | 7 | 0 | 4 |
| Serial challenge, final with continuity disabled | 11 | 0 | 1 | 11 |
| Serial challenge, final with continuity enabled | 12 | 0 | 0 | 11 |
| Two decoded printed-label video frames, all four methods | 2 | 0 | 0 | 0 |
| 32 natural-video frames, Tesseract-only, all four methods | 0 | 0 | 32 | 0 |
| 32 archived multi-frame captions, existing exact overlap | 16 | 5 | 11 | 0 |
| 32 archived multi-frame captions, final | 9 | 1 | 22 | 0 |

The three unseen guides produced 15 returned stages from 30 inputs with 15 correct rejections. The existing matcher returned 23 stages, including 11 false selections. On the serial challenge, one continued weak frame with fresh stage terms benefited from history. The fixed set also tested that an equivalent weak cue after a seek or at a repeated timestamp was declined. [Controlled inputs](../training/decisions/controlled.json) [Held-out inputs](../training/decisions/held-out.json) [Serial inputs](../training/decisions/serial.json) [Case-level results](video-decision-results.json)

For natural video, the evaluation took the latest frozen JPEG at or before each annotation, with a 50 ms tolerance, and verified its SHA-256. The 32 labeled cases span five existing videos covering construction, manufacturing, exercise, dance and surgical presentation. Sparse-layout Tesseract 5.5.3 often produced no words or isolated marks. No method selected a stage using those OCR outputs. Consequently conditional precision for this condition is undefined. A separately generated four-second workcard recording allowed both stages to be recovered after actual FFmpeg decoding and Tesseract OCR. It is a legibility control.

The archived multi-frame descriptions came from a previous guide-conditioned provider evaluation. This comparison used only each archived visual summary and excluded the direct stage answer, criteria, time windows and annotation text. The previous provider saw the guide and multiple frames. The source of its caption cannot be treated as a browser benchmark. The selective matcher answered ten of 32 cases and got nine right, or 90% precision and 28.1% recall. It confused the second exercise phase with the first because grip and bar vocabulary applied to both. The original matcher answered 21, with 76.2% precision and 50% recall. Adding native OCR to the summaries changed no outcomes. [Frozen-frame extraction](../training/decisions/read-frozen-frames.py) [Per-case outputs and frame hashes](video-decision-results.json)

## Guide-blind end-to-end browser vision

A dedicated Chrome 158 worker generated one fresh description for each of the 32 frozen JPEGs. It received only pixels and the exact production question asking for the visible action and distinctive objects. No guide, expected stage, case name, timestamp, earlier frame or previous generated text reached the model. The harness subsequently loaded the guides into the browser to score the captions. It blocked external origins and requests with a body. Both complete passes fetched three ONNX files from a static local origin and recorded zero prohibited requests. [Browser experiment](../training/decisions/video-browser.mjs) [Pinned model card](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct)

| 32 labeled natural frames | Correct stage | Wrong stage | Abstained |
| --- | ---: | ---: | ---: |
| Existing overlap, new SmolVLM caption | 1 | 0 | 31 |
| Existing overlap, caption plus native OCR | 2 | 0 | 30 |
| Initial selective matcher, new SmolVLM caption | 1 | 1 | 30 |
| Initial selective matcher, caption plus native OCR | 0 | 1 | 31 |
| Revised selective matcher, new SmolVLM caption | 1 | 0 | 31 |
| Revised selective matcher, caption plus native OCR | 1 | 0 | 31 |

The first run exposed a camera-framing error. It counted “close-up” as two independent guide terms and suggested an incorrect phase. Unrelated OCR noise also diluted a separate caption that correctly described people around a drawing board. The revision treats the camera phrase as incidental and excludes unmatched words from a wholly ungrounded source when combining channels. A complete second device run generated identical captions on all 32 frames. It corrected both errors on this diagnostic set. Natural-frame coverage was still only 1/32. The correction was informed by these cases, so its natural-domain generalization requires fresh recordings. [First complete run](video-local-vlm.json) [Repeat after corrections](video-local-vlm-final.json)

Typical failures originated in perception. The compact model described presented fasteners as coins, an industrial display as a blood pressure reading, and some dance footage as walking. A few generic words cannot establish the guide's distinctive criterion. The 24-token, 512-pixel, single-frame WebGPU worker on an Apple M3 Pro took 4.11 seconds including initial load and first generation on the repeat run. Its remaining 31 generations took 542 ms median and 724 ms p95. The first run measured 3.64 seconds, 552 ms and 699 ms respectively. Every accepted result remains an operator-reviewable candidate. [Per-frame captions, decisions and timing](video-local-vlm-final.json)

## Calibrated, operator-labeled reference photos

The optional reference matcher uses a registered photograph from the operator's own workstation. A 48 × 48 grid aggregates opponent hue or neutral color, lightness, unsigned gradient directions and rotation-invariant local binary patterns. One global region and a 3 × 3 spatial grid distinguish left and right arrangements that share a palette. The output is a 370-number descriptor. The matcher retains no pixels. Spatial color matching, orientation histograms and spatial pooling have well-established precedents. This handcrafted descriptor requires no extra model weights. [Swain and Ballard, Color Indexing](https://www.cs.utexas.edu/~dana/Swain1.pdf) [Dalal and Triggs, Histograms of Oriented Gradients](https://doi.org/10.1109/CVPR.2005.177) [Lazebnik, Schmid and Ponce, Spatial Pyramid Matching](https://mplab.ucsd.edu/~marni/Igert/Lazebnik_06.pdf) [Ojala et al., Local binary patterns](https://doi.org/10.1109/TPAMI.2002.1017623) [Implementation](../src/decision/reference.ts)

Each region/field is normalized to a probability histogram and embedded with square roots. The resulting distance is a weighted Hellinger distance. One nearest exemplar per label can vote. A stage needs an absolute similarity of 0.78, a 0.045 lead over the best other stage and a distance ratio at most 0.72. A final radius is calibrated against the winning exemplar's nearest differently labeled photo. With a single enrolled stage, only similarity at least 0.965 can return a near-reproduction. Blank images and equal competing prototypes are rejected. The thresholds were fixed before scoring the natural frames. Similarity describes appearance and supplies no evidence of a movement, torque, time interval, orientation outside the view or completed action. [Nearest-neighbor ratio test in feature matching](https://www.cs.ubc.ca/~lowe/papers/ijcv04.pdf) [Reference tests](../tests/decision/reference.test.ts)

The evaluation enrolls one gallery prototype per known stage, without using any query as its own prototype. For each of the existing labeled natural timestamps, it compares the latest JPEG to the earliest or latest preceding eligible gallery JPEG in that stage's documented window. The nearer condition requires at least half a second of separation and the farther condition requires two seconds. Both positive sets use the same recording; shared lighting, background and shot composition can make recognition easier. An out-of-gallery control rotates each query to another video's gallery. A separate file-level split enrolls rendered packaging stages from one orientation and tests the other independently encoded viewport, in both directions. Both viewports use the same scripted artwork. There is no independent naturally filmed repetition of every labeled stage across sites in this checkout. [Reference evaluator](../training/decisions/references.mjs)

| Gallery and policy | Correct stage | Wrong stage | Missed positive | Correct rejection |
| --- | ---: | ---: | ---: | ---: |
| Near natural, global-color 1-NN | 23 | 9 | 0 | 0 |
| Near natural, guarded global color | 20 | 2 | 10 | 0 |
| Near natural, spatial 1-NN | 26 | 6 | 0 | 0 |
| Near natural, calibrated spatial match | 19 | 0 | 13 | 0 |
| Far natural, global-color 1-NN | 9 | 23 | 0 | 0 |
| Far natural, guarded global color | 5 | 5 | 22 | 0 |
| Far natural, spatial 1-NN | 14 | 18 | 0 | 0 |
| Far natural, calibrated spatial match | 6 | 1 | 25 | 0 |
| Unrelated source, guarded global color | 0 | 4 | 0 | 28 |
| Unrelated source, calibrated spatial match | 0 | 0 | 0 | 32 |
| Other rendered viewport, spatial 1-NN | 12 | 0 | 0 | 2 |
| Other rendered viewport, calibrated spatial match | 0 | 0 | 12 | 2 |

All 32 natural timestamps remain in the denominator. Thirty had an eligible near prototype and 26 had an eligible far prototype. Neither gallery contained a byte-identical copy of a query. Far separations ranged from 2.30 to 7.97 seconds. The one incorrect calibrated far match confused neighboring exercise phases. The change in recall from 19/32 to 6/32 shows how quickly the fixed-camera appearance cue can disappear after a cut or motion. The 12 unguarded matches on separately rendered viewports were all correct on this tiny set, yet the calibrated policy deferred every one. Broadening its acceptance radius would need independent real-workspace controls. [Predictions, frame separations and metrics](video-reference-results.json)

On 102 distinct decoded images, Node's descriptor took 0.90 ms median and 2.50 ms p95. Matching the small registered galleries took 0.011/0.108 ms median/p95. Chrome 158 on Apple M3 Pro took 0.7/1.2 ms to describe a predecoded 1280 × 720 RGBA frame over 60 passes. Matching 100 synthetic unit-normalized reference vectors took 0.3/0.4 ms over 200 passes. These browser measurements exclude canvas readback and decoding. The browser matcher timing sample used one true reference plus synthetic rivals, and supplies no accuracy estimate. [Browser CPU timings](video-reference-browser.json)

## Edge performance

Chrome 158 on this Apple silicon Mac produced the same 30 held-out decisions as Node 24. For a 100-stage guide, cold index construction plus one two-channel decision took 1.3 ms median and 2.6 ms p95 over 24 fresh graph objects. Reusing the index took 0.3 ms median and 0.5 ms p95 over 200 decisions. The test intercepted local module requests in memory and observed zero external requests. Node's corresponding cold median/p95 was 1.45/3.14 ms and warm was 0.57/1.66 ms. These times exclude frame decoding, OCR, model generation, fetching weights and UI rendering. Device load and timer resolution affect these short samples. [Chrome measurements](video-decision-browser.json) [Node measurements](video-decision-results.json)

## Reproduce

Run from the package root with Node 24, Tesseract English, FFmpeg, package development dependencies and Chrome installed. The synthetic guides ship with the package. The frozen-video condition additionally needs the existing Cueveris checkout and its licensed reference images. The experiment scripts read these files locally.

```sh
node --test tests/decision/video-stage.test.ts
node training/decisions/evaluate.mjs --output /tmp/cueveris-synthetic-summary.json
node training/decisions/browser.mjs --output /tmp/cueveris-browser-summary.json
node training/decisions/references.mjs --evaluation-root ../../evaluation --output /tmp/cueveris-reference-summary.json
python3 training/decisions/read-frozen-frames.py ../../evaluation/open-video-scenarios /tmp/cueveris-frame-ocr.json
node training/decisions/evaluate.mjs --scenario-root ../../evaluation/open-video-scenarios --frame-ocr /tmp/cueveris-frame-ocr.json --output /tmp/cueveris-video-summary.json
node training/decisions/video-browser.mjs --scenario-root ../../evaluation/open-video-scenarios --assets ../../frontend/public/document-readers --frame-ocr /tmp/cueveris-frame-ocr.json --output /tmp/cueveris-local-video.json
```

For deployment evaluation, collect operator-annotated clips with genuine transitions, concurrent activity, held objects with no action, camera changes, multilingual signage and missing evidence. Keep a recording and all revisions of its guide within one split. Record time-to-first-correct suggestion as well as wrong suggestions per hour, coverage, operator corrections and missed prerequisite warnings. A supervised visual or temporal model can then be compared on those same withheld guides and sites. Printed English controlled examples provide little evidence about such transfer.
