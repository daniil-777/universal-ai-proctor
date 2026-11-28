import type * as Transformers from '@huggingface/transformers';
import { MODEL_DIRECTORY, MODEL_REVISION, RUNTIME_DIRECTORY } from '../../assets/semantic/pack.mjs';
import { hasVisualDetail } from './visual-detail.ts';

export type BrowserBackend = 'wasm' | 'webgpu';
export interface BrowserGenerationRequest {
  prompt: string;
  image?: Blob;
  backend?: 'auto' | BrowserBackend;
  maxTokens?: number;
}
export interface BrowserProgress {
  phase: 'loading' | 'generating';
  file?: string;
  loaded?: number;
  total?: number;
  backend?: BrowserBackend;
}
export interface BrowserGenerationOptions {
  assetBase: string;
  onProgress?: (event: BrowserProgress) => void;
}

type Runtime = typeof Transformers;
type Reporter = BrowserGenerationOptions['onProgress'];
type Session = { model: Transformers.PreTrainedModel; backend: BrowserBackend; vision: boolean };
type Context = { runtime: Runtime; processor?: Transformers.Processor; session?: Session };
const dtypes = { embed_tokens: 'int8', decoder_model_merged: 'q4', vision_encoder: 'q4' } as const;
const imageEdge = 512;
let context: { base: string; backend: BrowserBackend; value: Promise<Context> } | undefined;
let report: Reporter;
let loadingBackend: BrowserBackend | undefined;
let active = false;
let gpuFailed = false;
let gpuProbe: Promise<boolean> | undefined;

class EvidenceError extends Error {}

/** A uniformly blank image supplies no pixels from which to infer a process. */
export class InsufficientVisualEvidenceError extends Error {
  constructor() {
    super('The image has too little visible detail to describe.');
    this.name = 'InsufficientVisualEvidenceError';
  }
}

function semanticBase(assetBase: string): URL {
  if (typeof document !== 'undefined' || typeof location === 'undefined') {
    throw new Error('Run document model inference in a dedicated browser worker.');
  }
  const base = new URL(assetBase, location.href);
  if (!/^https?:$/.test(base.protocol) || base.origin !== location.origin || base.username || base.password || base.search || base.hash) {
    throw new Error('Document model assets require a same-origin HTTP(S) directory.');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return new URL('semantic/', base);
}

/** The Transformers.js hub normally supports arbitrary external models. This worker serves one static pack. */
function localFetch(base: URL): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), base);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || url.search || url.hash || method !== 'GET' || init?.body) {
      throw new Error('The document worker only reads fixed assets from its deployment.');
    }
    const response = await fetch(url, { ...init, method: 'GET', mode: 'same-origin', redirect: 'error', credentials: 'same-origin' });
    if (!report || !response.ok || !response.body || !url.pathname.endsWith('.onnx')) return response;
    const file = url.pathname.split('/').pop()!;
    const total = response.headers.has('content-encoding') ? undefined : Number(response.headers.get('content-length')) || undefined;
    let loaded = 0, notified = 0;
    const observer = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        loaded += chunk.byteLength;
        const now = performance.now();
        if (now - notified >= 150) {
          report?.({ phase: 'loading', file, loaded, total, backend: loadingBackend });
          notified = now;
        }
      },
      flush() { report?.({ phase: 'loading', file, loaded, total, backend: loadingBackend }); },
    });
    return new Response(response.body.pipeThrough(observer), { status: response.status, headers: response.headers });
  };
}

async function openRuntime(base: URL, backend: BrowserBackend): Promise<Context> {
  const files = new URL(RUNTIME_DIRECTORY + '/', base);
  const script = new URL('transformers.min.js', files);
  // ORT 1.31 retains a rejected device-initialization promise for its whole JS
  // module. Distinct ESM instances let WASM recover from a failed GPU adapter.
  // The fragment never travels over HTTP, so both use the same immutable asset.
  script.hash = backend;
  const runtime: Runtime = await import(/* @vite-ignore */ script.href);
  const env = runtime.env;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  // Its tokenizer metadata probe classifies absolute HTTP URLs as remote, even on
  // the current origin. A rooted local pathname keeps that probe in local-only mode.
  env.localModelPath = base.pathname;
  env.cacheKey = 'cueveris-document-model-' + MODEL_REVISION;
  env.useWasmCache = false;
  env.fetch = localFetch(base);
  // Static HTTP caches and Cache Storage reuse immutable files across worker restarts.
  // A single WASM thread also works outside cross-origin-isolated deployments.
  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error('The document worker requires a WebAssembly-capable browser.');
  wasm.numThreads = 1;
  wasm.proxy = false;
  wasm.wasmPaths = {
    mjs: new URL('ort-wasm-simd-threaded.asyncify.mjs', files).href,
    wasm: new URL('ort-wasm-simd-threaded.asyncify.wasm', files).href,
  };
  return { runtime };
}

async function stateFor(base: URL, backend: BrowserBackend) {
  if (context && context.base !== base.href) {
    throw new Error('Create another document worker to switch asset directories.');
  }
  if (context && context.backend !== backend) {
    const previous = context;
    context = undefined;
    try { await (await previous.value).session?.model.dispose(); } catch { /* A lost device can reject release. */ }
  }
  context ??= { base: base.href, backend, value: openRuntime(base, backend) };
  try { return await context.value; }
  catch (error) { context = undefined; throw error; }
}

async function sessionFor(state: Context, backend: BrowserBackend, image: boolean) {
  const current = state.session;
  if (current?.backend === backend && (current.vision || !image)) return current.model;
  // Upgrading text-only -> vision replaces the decoder. This bounds steady-state
  // accelerator memory; the immutable decoder/embedding files are already cached.
  if (current) {
    state.session = undefined;
    await current.model.dispose();
  }
  loadingBackend = backend;
  report?.({ phase: 'loading', backend });
  const options = { local_files_only: true, device: backend, dtype: dtypes };
  // Transformers.js recognizes a causal wrapper over a multimodal checkpoint and
  // opens only its decoder and token embedding sessions for a text-only request.
  const loader = image ? state.runtime.Idefics3ForConditionalGeneration : state.runtime.LlamaForCausalLM;
  const loaded = await loader.from_pretrained(MODEL_DIRECTORY, options);
  // The causal wrapper selects exactly the two text sessions, but its upstream
  // forward pass binds a method supplied only by Idefics3. Reuse those sessions
  // with their native model class; only this wrapper owns and releases them.
  const model = image ? loaded : new state.runtime.Idefics3ForConditionalGeneration(loaded.config, loaded.sessions, loaded.configs);
  state.session = { model, backend, vision: image };
  return model;
}

/** Letterbox a local photo into one global tile and release the original decoded bitmap. */
async function visualRaster(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = imageEdge / Math.max(bitmap.width, bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
    const source = new OffscreenCanvas(width, height);
    const original = source.getContext('2d');
    if (!original) throw new Error('The worker cannot prepare the image.');
    original.fillStyle = 'white';
    original.fillRect(0, 0, width, height);
    original.drawImage(bitmap, 0, 0, width, height);
    const unpadded = original.getImageData(0, 0, width, height);
    if (!hasVisualDetail(unpadded)) throw new InsufficientVisualEvidenceError();
    if (width === imageEdge && height === imageEdge) return unpadded;
    const context = new OffscreenCanvas(imageEdge, imageEdge).getContext('2d');
    if (!context) throw new Error('The worker cannot prepare the image.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, imageEdge, imageEdge);
    context.drawImage(source, (imageEdge - width) / 2, (imageEdge - height) / 2);
    return context.getImageData(0, 0, imageEdge, imageEdge);
  } finally { bitmap.close(); }
}

async function infer(state: Context, backend: BrowserBackend, prompt: string, raster: ImageData | undefined, maxTokens: number) {
  const t = state.runtime;
  const processor = state.processor ??= await t.AutoProcessor.from_pretrained(MODEL_DIRECTORY, { local_files_only: true });
  const tokenizer = processor.tokenizer;
  if (!tokenizer) throw new Error('The document tokenizer could not be loaded.');
  // User text may contain printed chat markers. Keep it inside its single user turn.
  const plain = prompt.replace(/<(?:image|global-img|fake_token_around_image|end_of_utterance|\|im_(?:start|end)\|)>/giu, (s) => '‹' + s.slice(1, -1) + '›');
  const content = [...(raster ? [{ type: 'image' as const }] : []), { type: 'text' as const, text: plain }];
  const formatted = processor.apply_chat_template([{ role: 'user', content }], { add_generation_prompt: true, tokenize: false });
  if (typeof formatted !== 'string') throw new Error('The document model chat template is invalid.');
  let inputs: Record<string, Transformers.Tensor> = {};
  let generated: Transformers.Tensor | undefined;
  try {
    if (raster) {
      if (processor.image_processor) processor.image_processor.size = { longest_edge: imageEdge };
      const pixels = new t.RawImage(raster.data, raster.width, raster.height, 4);
      // The checkpoint defaults to a 2048px tiled page. OCR has already handled
      // fine text; one 512px tile bounds visual inference time and retained memory.
      inputs = await processor(formatted, [pixels], { do_image_splitting: false });
    } else {
      // Idefics3Processor 4.3.1 requires image_inputs.rows. Bypass it for text.
      inputs = tokenizer(formatted, { add_special_tokens: false });
    }
    const inputLength = inputs.input_ids.dims.at(-1) ?? 0;
    if (inputLength + maxTokens > 8192) throw new EvidenceError('This evidence exceeds the model’s 8192-token context. Submit a shorter excerpt.');
    const model = await sessionFor(state, backend, !!raster);
    report?.({ phase: 'generating', backend });
    const output = await model.generate({ ...inputs, max_new_tokens: maxTokens, do_sample: false, repetition_penalty: 1.05 });
    if (!(output instanceof t.Tensor)) throw new Error('The document model returned an invalid token sequence.');
    generated = output;
    const ids = Array.from(generated.data.slice(inputLength), Number);
    return tokenizer.decode(ids, { skip_special_tokens: true }).trim();
  } finally {
    generated?.dispose();
    for (const value of Object.values(inputs)) if (value instanceof t.Tensor) value.dispose();
  }
}

async function gpuAvailable(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  try { return !!(gpu && await gpu.requestAdapter()); } catch { return false; }
}

/**
 * Generate a local model candidate from an excerpt or a single local image.
 * Keep the owning worker alive to reuse its model. Terminate it to interrupt ONNX
 * execution. The caller schedules one request at a time and reviews model output.
 */
export async function generateInBrowser(request: BrowserGenerationRequest, options: BrowserGenerationOptions):
  Promise<{ text: string; backend: BrowserBackend; elapsedMs: number }> {
  if (active) throw new Error('The document model worker is already generating.');
  if (typeof request.prompt !== 'string' || !request.prompt.trim()) throw new Error('A document model prompt is required.');
  if (request.backend && !['auto', 'wasm', 'webgpu'].includes(request.backend)) throw new Error('Unknown document model backend.');
  if (request.image !== undefined && !(request.image instanceof Blob)) throw new Error('The model expects a local image Blob.');
  if (request.maxTokens !== undefined && (!Number.isFinite(request.maxTokens) || request.maxTokens < 1)) throw new Error('maxTokens must be positive.');
  const base = semanticBase(options.assetBase);
  const maxTokens = Math.min(256, Math.floor(request.maxTokens ?? 48));
  const started = performance.now();
  active = true;
  report = options.onProgress;
  try {
    const raster = request.image ? await visualRaster(request.image) : undefined;
    const automatic = !request.backend || request.backend === 'auto';
    let backend: BrowserBackend = automatic ? (!gpuFailed && await (gpuProbe ??= gpuAvailable()) ? 'webgpu' : 'wasm') : request.backend as BrowserBackend;
    const generate = async (device: BrowserBackend) => infer(await stateFor(base, device), device, request.prompt, raster, maxTokens);
    let text: string;
    try { text = await generate(backend); }
    catch (error) {
      if (!automatic || backend !== 'webgpu' || error instanceof EvidenceError) throw error;
      gpuFailed = true;
      backend = 'wasm';
      text = await generate(backend);
    }
    return { text, backend, elapsedMs: Math.round(performance.now() - started) };
  } finally { active = false; report = undefined; loadingBackend = undefined; }
}
