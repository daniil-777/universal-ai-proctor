# A general vision-language model inside the Cueveris browser worker

The general model earned a narrow role. It named the main object in an unlabeled photograph. On short work instructions it confused two stations, invented a duration, and failed to copy a numbered instruction. Cueveris can use a short caption as a reviewable lead attached to a source image. Stage order, branch direction, prerequisites and timing need independent source evidence. The raw model passed 3 of 13 distinct challenge prompts on each backend. A classical check for nearly uniform images raised this to 4 of 13 by abstaining on a blank. The challenge set deliberately includes difficult negatives and describes these fixtures only. [Raw answers](browser-semantic-raw.json) · [Production answers and measurements](browser-semantic-model.json)

## Model and deployment

Hugging Face’s **SmolVLM-256M-Instruct** combines a vision encoder and a small autoregressive decoder. The publisher uses 64 visual tokens per 512 × 512 tile. Training includes interleaved image–text examples and document question answering. These tasks make it a candidate for captioning a photograph or interpreting a localized figure. An exact process graph also requires source spans, directed edges, alternate routes and the ability to identify insufficient evidence. Those are evaluated separately here. [Publisher’s model card](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct) · [SmolVLM paper](https://arxiv.org/abs/2504.05299) · [Docmatix dataset](https://huggingface.co/datasets/HuggingFaceM4/Docmatix)

The implementation serves the Apache-2.0 general instruction checkpoint from revision `d039ab0d4b9311b617e8ffec1d06c8464364aeb3`. It uses the publisher’s quantized ONNX graphs. The text path opens the embedding and decoder sessions. The worker opens the vision encoder with its first qualifying image, and reuses the existing cached files. Once vision is available, the same session also serves text. This build uses the released checkpoint parameters. The separately trained Cueveris diagram classifier has its own methodology and evaluation. [Pinned file manifest](../assets/semantic/files.json) · [Per-module quantization](https://huggingface.co/docs/transformers.js/en/guides/dtypes) · [Trained diagram and handwriting components](models.md)

| Installed component | Stored bytes | When needed |
| --- | ---: | --- |
| Q4 decoder | 86,562,901 | First model inference |
| INT8 token embeddings | 28,385,824 | First model inference |
| Q4 vision encoder | 63,784,987 | First image that passes the visual-detail check |
| Tokenizer, configuration and chat template files | 3,590,959 | Components read their respective files |
| Standalone Transformers.js, ONNX module and WASM binary | 27,501,064 | First model inference |

All checkpoint files total **182,324,671 bytes**. Text-only requests avoid the 63,784,987-byte vision graph. File sizes measure distribution storage. Runtime memory includes activations, decoded images, compiled kernels, caches and backend allocations. [Pinned file manifest](../assets/semantic/files.json)

The asset installer verifies byte length and SHA-256, writes temporary files and publishes a completed file with an atomic rename. A clean connected build successfully provisioned the entire pack from its pinned public revision. An air-gapped build successfully used the same files from a local directory. The worker uses local-only Transformers.js settings and same-origin URLs for the runtime, WASM and model. Model and reader assets are fetched with GET. User prompts and images stay inside the browser. Tests rejected an invalid offline checkpoint, captured zero external requests, and repeated the photo classification with browser networking switched off on both backends after loading. [Asset installer](../scripts/prepare-semantic-assets.mjs) · [Worker](../src/semantic/inference.ts) · [Transformers.js local deployment](https://huggingface.co/docs/transformers.js/en/custom_usage)

## Experiments on Apple M3 Pro

Chrome 158.0.8127.88 ran real dedicated module workers. The GPU adapter reported Apple Metal 3 and a hardware adapter. WebAssembly used a single thread, which supports deployment without cross-origin isolation. Every completion used greedy decoding with a 20-token cap. Each backend had a fresh browser context and cache for its first run. Elapsed time includes decoding, worker-side model loading when necessary and generation. The first blank check also includes the worker’s initial module import in the test harness. [Browser benchmark](../tests/semantic/model-browser.mjs) · [ONNX Runtime web configuration](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)

| Production operation | WebGPU | WASM |
| --- | ---: | ---: |
| First text request | 1,911 ms | 3,698 ms |
| First photo after text | 1,879 ms | 11,148 ms |
| Warm photo, same question, median of 3 | 498 ms | 11,951 ms |
| Range of those three repeats | 476–534 ms | 10,548–12,947 ms |
| Warm blank image, classical abstention | 4 ms | 8 ms |
| Cold uniformly white, wide black and near-flat fixtures | 3/3 abstained | 3/3 abstained |

The static origin served every asset. The three cold blank checks requested **zero model or runtime files**. A worker without a GPU adapter used WASM in 3,464 ms. A second worker saw a real adapter during its initial probe and then had its GPU initialization deliberately rejected. ONNX Runtime retained the rejection in its module. Isolating each backend in its own JavaScript module instance let the worker complete on WASM in 4,492 ms. The browser reused the same fixed asset URLs. [Network assertions, recovery and raw results](browser-semantic-model.json)

### One image tile or five

An independent worker called the publisher’s image processor and model directly. It used one photograph, one prompt, the same checkpoint and the same hardware. After warming each shape, it interleaved three timed samples per setting. One global tile gave **89 input tokens and a 435 ms median**. Four detail tiles plus a global tile gave **355 tokens and a 1,750 ms median**. All eight calls, including warmups, answered “Cup.” The production worker therefore preserves the photograph’s aspect ratio in one padded 512-pixel tile for coarse visual descriptions. Fine lettering still goes to higher-resolution text extraction. This experiment establishes the trade-off on the tested photograph. [Independent tiling experiment](../tests/semantic/tile-reference.mjs) · [Trial timings](browser-semantic-model.json)

## Which answers could guide a user

| Evidence | Raw response or observation | Product implication |
| --- | --- | --- |
| Unlabeled coffee photograph | “Cup.” on both backends and every repeat | A short object label can accompany a source image for review. |
| Same photograph, open caption | It called the contents tea. Asked whether a printed workflow was visible, it answered yes. | Require independent evidence for the substance and for any claimed procedure. |
| Fold, seal, attach | It chose folding as the action after folding. Numbering the steps and asking it to copy step 2 also failed. | Use source numbering, explicit connectors and verified textual spans for order. |
| One prose sentence per station | It returned the clean rack’s green color for used tools. With explicit key–value pairs it correctly returned blue. | Preserve the relationship between labels and values during extraction. |
| A duration absent from the work card | It supplied 20 minutes. Asking for a quote also failed. | Require a source span for each quantity before incorporating it in an instruction. |
| Mirrored arrows | It answered left for both. | Recover direction from endpoint geometry or a native diagram edge and retain its source. |
| Blank page | The raw model described red text. The production guard abstained. | Inspect the unpadded source thumbnail first, including opaque white, wide black and low-contrast frames. |

The RGB guard estimates each channel’s median and looks for spatially adjacent pixels at least 12 code values from the background in any channel. The required support scales from one to 16 adjacent pairs with image area. It retains sparse colored strokes in unit tests. Very faint, small features can fall below this threshold. A low-detail result keeps the page available for inspection and more specialized readers. [Visual-detail implementation](../src/semantic/visual-detail.ts) · [Noise and sparse-stroke regression](../tests/semantic/model-assets.test.mjs)

## Reproduce

Use Node 24, the package’s locked dependencies and Google Chrome. From the document-intelligence package, an offline operator sets `CUEVERIS_SEMANTIC_MODEL_DIR` to an unpacked copy matching the file manifest. A connected build retrieves the pinned assets automatically. A writable `CUEVERIS_SEMANTIC_CACHE` can be shared across build jobs. The browser downloads model weights on demand from the deployment’s asset directory.

```sh
npm ci
node scripts/prepare-semantic-assets.mjs ./public/document-readers
node --disable-warning=ExperimentalWarning --test tests/semantic/model-assets.test.mjs
CUEVERIS_SEMANTIC_METRICS=/tmp/cueveris-browser.json node tests/semantic/model-browser.mjs
CUEVERIS_SEMANTIC_METRICS=/tmp/cueveris-tiles.json node tests/semantic/model-browser.mjs tile-reference
```

The photo is Rachel Michetti’s CC0 image released in scikit-image, resized for the test. Prompts, blank frames and mirrored vector arrows were created for this evaluation. Repeated questions, injected provider failures and runs of the same model on a second backend are excluded from the unique quality denominator. The tests establish capability and expose failure modes on this laptop. Target-phone latency, memory, battery use and accuracy on independently annotated customer workflows require device- and site-specific measurements. [Photo provenance](../tests/semantic/PHOTO-NOTICE) · [Original fixture documentation](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.coffee)

### Packed consumer

An empty Vite application installed the published-format npm tarball, staged its own assets, and imported the package’s public browser entry. Its document worker recovered two named carton-packing stages from Markdown. From the three-page PDF it returned three native text blocks and four OCR blocks, with both raster pages correctly attributed. The WASM vision worker emitted “Cup filled with coffee.” for the supplied photograph. The test rejected application API requests, cross-origin traffic, request bodies and development-source URLs. Packaging the document lane as one module makes the default Vite worker output work without consumer aliases or special configuration. The distributed worker includes a dependency license inventory. Run `node tests/browser/packed-consumer.mjs` to build, install and exercise a fresh archive. [Packed-consumer smoke](../tests/browser/packed-consumer.mjs) · [Actual browser result](packed-browser-consumer.json)

## Training a domain adapter

A domain adapter needs paired source crops or excerpts, expected source-grounded answers, and explicit unknowns. Split by author, procedure and source document before creating crops or prompt variations. Include visually similar stations, mirrored diagrams, skipped steps, conflicting revisions and examples with missing quantities. Evaluate exact stage and edge precision, unsupported-claim rate, abstention coverage and time on the target device. The 13 prompts above are evaluation fixtures and too few for a credible domain fine-tune.

LoRA trains small low-rank updates while freezing base parameters. QLoRA applies a related approach over a quantized base during training. A local training experiment can learn adapters from permissioned examples, merge into compatible full-precision weights, export and quantize ONNX per component, and then repeat the browser evaluations against the released baseline. Published low-bit training results concern their reported architectures and training environments. The shipped browser pack uses the publisher’s original quantization and the generic reader’s measured failure profile above. [LoRA paper](https://arxiv.org/abs/2106.09685) · [QLoRA paper](https://arxiv.org/abs/2305.14314)
