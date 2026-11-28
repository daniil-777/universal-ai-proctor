/**
 * Runtime-agnostic Qwen3.5-0.8B (ONNX) visual reader shared by the browser worker (WebGPU)
 * and the Node smoke test (CPU). It only runs the model; the server builds the prompt and
 * validates/corroborates the raw output, so nothing here is trusted.
 */
import type * as Transformers from "@huggingface/transformers";

export type VlmDtype = Record<"embed_tokens" | "vision_encoder" | "decoder_model_merged", string>;
export type VlmModelKey = "qwen3.5-0.8b" | "smolvlm-256m-surgical";
export interface VlmModelSpec {
  readonly key: VlmModelKey;
  readonly id: string;
  readonly revision: string;
  readonly fallbackId?: string;
  readonly host?: string | null;
  readonly arch: "qwen3_5" | "idefics3";
  readonly label: string;
  readonly license: string;
  readonly dtype: VlmDtype;
  readonly dtypeNoF16: VlmDtype;
  readonly dtypeQ4F16: VlmDtype;
  readonly downloadMB: number;
  readonly downloadMBQ4F16: number;
}

export const VLM_MODEL: VlmModelSpec = Object.freeze({
  key: "qwen3.5-0.8b",
  /** The OPT export keeps the Gated-DeltaNet layers on WebGPU: warm 1.9–3.5 s per question versus
   * 36–39 s for the plain export (same answers; M3 Pro, Chrome 154; evaluation/results/webgpu-browser-smoke.json). */
  id: "onnx-community/Qwen3.5-0.8B-ONNX-OPT",
  /** Pinned commit; consent and caches are keyed by id + revision. */
  revision: "fafab72d87a9e6be3925b38caf48286d2838f2d0",
  host: null,
  arch: "qwen3_5",
  label: "Qwen3.5-0.8B",
  license: "Apache-2.0",
  /** Model-card dtype map for WebGPU (q4 decoder/embeddings, fp16 vision encoder). */
  dtype: Object.freeze({ embed_tokens: "q4", vision_encoder: "fp16", decoder_model_merged: "q4" }),
  /** Without shader-f16 the vision encoder falls back to q4 (fp32 activations). */
  dtypeNoF16: Object.freeze({ embed_tokens: "q4", vision_encoder: "q4", decoder_model_merged: "q4" }),
  /** Smaller all-q4f16 variant (≈646 MB); requires shader-f16. */
  dtypeQ4F16: Object.freeze({ embed_tokens: "q4f16", vision_encoder: "q4f16", decoder_model_merged: "q4f16" }),
  /** One-time download for the default map (decoder q4 + embed q4 + vision fp16 + tokenizer), measured from the hub listing. */
  downloadMB: 853,
  /** One-time download for the all-q4f16 map (436 + 147 + 62 MB on the hub, 2026-10-10). */
  downloadMBQ4F16: 645,
});

/**
 * Compact 256M surgical VLM fine-tuned with LoRA on the frame-card contract (cueveris.frame-card/1) and quantized to 4-bit ONNX:
 * 72.5 MB decoder + 48.3 MB vision encoder + 15.2 MB token embeddings = 136 MB total (q4f16) / 143 MB (q4).
 */
export const SMOLVLM_SURGICAL_MODEL: VlmModelSpec = Object.freeze({
  key: "smolvlm-256m-surgical",
  id: "cueveris/SmolVLM-256M-Surgical-ONNX",
  revision: "20261016a0000000000000000000000000000256",
  fallbackId: "HuggingFaceTB/SmolVLM-256M-Instruct",
  host: "/models/",
  arch: "idefics3",
  label: "SmolVLM-256M Surgical",
  license: "Apache-2.0",
  dtype: Object.freeze({ embed_tokens: "q4", vision_encoder: "q4", decoder_model_merged: "q4" }),
  dtypeNoF16: Object.freeze({ embed_tokens: "q4", vision_encoder: "q4", decoder_model_merged: "q4" }),
  dtypeQ4F16: Object.freeze({ embed_tokens: "q4f16", vision_encoder: "q4f16", decoder_model_merged: "q4f16" }),
  downloadMB: 136,
  downloadMBQ4F16: 136,
});

/** Available on-device reader models shown in the analysis model selector menu (compact surgical fine-tune + original 0.8B reader). */
export const VLM_MODELS: readonly VlmModelSpec[] = Object.freeze([SMOLVLM_SURGICAL_MODEL, VLM_MODEL]);

/**
 * Per-browser dtype preference (opt-in): `localStorage["cueveris.vlm.dtype"] = "q4f16"` loads the all-q4f16 map, ≈645 MB instead of
 * ≈853 MB. It also quantises the vision encoder to 4-bit, and no surgical-bench measurement of that variant exists yet
 * (docs/multimodal-model-survey-2026-10-10.md), so the default map stays unless the preference is set. Requires shader-f16; the worker
 * falls back to the default map otherwise.
 */
export const DTYPE_PREFERENCE_KEY = "cueveris.vlm.dtype";
export const MODEL_PREFERENCE_KEY = "cueveris.vlm.model";
type PreferenceStore = Pick<Storage, "getItem"> | undefined;
const defaultStore = (): PreferenceStore => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };
export function resolveVlmModel(keyOrSpec?: string | VlmModelSpec | null): VlmModelSpec {
  if (!keyOrSpec) return VLM_MODEL;
  if (typeof keyOrSpec === "object") return keyOrSpec;
  return VLM_MODELS.find(item => item.key === keyOrSpec || item.id === keyOrSpec) ?? VLM_MODEL;
}
export function preferredVlmModel(store: PreferenceStore = defaultStore()): VlmModelSpec {
  try { return resolveVlmModel(store?.getItem(MODEL_PREFERENCE_KEY)); } catch { return VLM_MODEL; }
}
export function setPreferredVlmModel(key: VlmModelKey): VlmModelSpec {
  const spec = resolveVlmModel(key);
  try { localStorage.setItem(MODEL_PREFERENCE_KEY, spec.key); } catch { /* storage blocked */ }
  return spec;
}
export function preferredDtype(store: PreferenceStore = defaultStore(), model: VlmModelSpec = preferredVlmModel(store)): VlmDtype | undefined {
  try { return store?.getItem(DTYPE_PREFERENCE_KEY) === "q4f16" ? { ...model.dtypeQ4F16 } : undefined; } catch { return undefined; }
}
export const preferredDownloadMB = (store: PreferenceStore = defaultStore(), model: VlmModelSpec = preferredVlmModel(store)): number =>
  preferredDtype(store, model) ? model.downloadMBQ4F16 : model.downloadMB;

export interface VlmTaskInput { system: string; prompt: string; images: string[]; max_new_tokens: number; /** Assistant-turn prefix (text-only grounded answers); the raw output starts with it. */ prefill?: string }
export interface VlmLoaded { processor: Transformers.Processor; model: Transformers.PreTrainedModel; device: string; dtype: VlmDtype; modelKey?: VlmModelKey }
export interface VlmProgress { file: string; loaded: number; total: number; progress: number; status: string }
export interface VlmOutput { raw: string; elapsed_ms: number; prefill_tokens: number; new_tokens: number; images_used?: number }
/** Likelihood scoring (frame-card contract): candidate groups of answer strings; each group's first tokens are log-sum-exp'd. */
export interface VlmScoreInput { system: string; prompt: string; images: string[]; candidates: Record<string, string[]> }
export interface VlmScoreOutput { scores: Record<string, number>; elapsed_ms: number; prefill_tokens: number }

/**
 * transformers.js 4.3.1's Qwen processor mishandles several images in one call: image_grid_thw keeps one row while the
 * template holds one <|image_pad|> per image, and Qwen2VLProcessor._call then reads undefined ("reading 'reduce'"). The server
 * sends one image; an older or foreign task with more is read from its first (full-page) image instead of crashing.
 */
export const MAX_TASK_IMAGES = 1;
/** GPU loss or exhaustion leaves the loaded session unusable; the worker drops it so the next task reloads cleanly. */
export const isFatalGpuError = (message: string) => /device (?:was |is )?lost|GPUDevice|out of memory|\bOOM\b|mapAsync|WebGPU (?:device|adapter)/iu.test(message);

type TransformersModule = typeof Transformers;

export async function loadVlm(t: TransformersModule, options: { device: "webgpu" | "cpu" | "wasm"; dtype?: VlmDtype; model?: string | VlmModelSpec; onProgress?: (progress: VlmProgress) => void }): Promise<VlmLoaded> {
  const spec = resolveVlmModel(options.model);
  const dtype = options.dtype || spec.dtype;
  const progress_callback = (info: Transformers.ProgressInfo) => {
    if (info.status === "progress") options.onProgress?.({ file: info.file, loaded: info.loaded, total: info.total, progress: info.progress, status: info.status });
    else if (info.status === "done") options.onProgress?.({ file: info.file, loaded: 0, total: 0, progress: 100, status: "done" });
  };
  const loaderClass = spec.arch === "idefics3"
    ? (t.AutoModelForVision2Seq ?? t.Idefics3ForConditionalGeneration ?? t.Qwen3_5ForConditionalGeneration)
    : t.Qwen3_5ForConditionalGeneration;
  const prevHost = t.env?.remoteHost;
  const prevTemplate = t.env?.remotePathTemplate;
  const loadFrom = async (modelId: string, revision: string, host: string | null | undefined) => {
    if (t.env && typeof location !== "undefined") {
      if (host) {
        t.env.remoteHost = new URL(host, location.origin).href;
        t.env.remotePathTemplate = `{model}/${encodeURIComponent(revision)}/`;
      } else {
        t.env.remoteHost = prevHost || "https://huggingface.co/";
        t.env.remotePathTemplate = prevTemplate || "{model}/resolve/{revision}/";
      }
    }
    const [processor, model] = await Promise.all([
      t.AutoProcessor.from_pretrained(modelId, { revision, progress_callback }),
      loaderClass.from_pretrained(modelId, { revision, dtype: dtype as never, device: options.device, progress_callback }),
    ]);
    return { processor, model, device: options.device, dtype, modelKey: spec.key };
  };
  try {
    return await loadFrom(spec.id, spec.revision, spec.host);
  } catch (error) {
    if (spec.host && spec.fallbackId) {
      return await loadFrom(spec.fallbackId, "main", null);
    }
    throw error;
  } finally {
    if (t.env && prevHost !== undefined) t.env.remoteHost = prevHost;
    if (t.env && prevTemplate !== undefined) t.env.remotePathTemplate = prevTemplate;
  }
}

async function toRawImage(t: TransformersModule, source: string): Promise<Transformers.RawImage> {
  if (!/^data:image\/(?:jpeg|png);base64,/.test(source)) throw new Error("Only inline JPEG/PNG images are accepted.");
  const blob = await (await fetch(source)).blob();
  return t.RawImage.fromBlob(blob);
}

/** Remove a reasoning block if the template or model opened one; the server strips it again. */
export const stripThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^[\s\S]*<\/think>/, "").trim();

export async function generateVlm(t: TransformersModule, loaded: VlmLoaded, task: VlmTaskInput, options: { stopping?: Transformers.InterruptableStoppingCriteria } = {}): Promise<VlmOutput> {
  const started = performance.now();
  // 20261007j: a text-only task (grounded report answer: numbered evidence pack, no image) runs the same decoder without pixels.
  if (task.images.length > 4) throw new Error("A visual task needs one to four images.");
  const images = await Promise.all(task.images.slice(0, MAX_TASK_IMAGES).map(source => toRawImage(t, source)));
  const systemContent = loaded.modelKey === "smolvlm-256m-surgical" ? [{ type: "text" as const, text: task.system }] : task.system;
  const conversation = [
    { role: "system", content: systemContent },
    { role: "user", content: images.length ? [...images.map(() => ({ type: "image" as const })), { type: "text" as const, text: task.prompt }] : [{ type: "text" as const, text: task.prompt }] },
  ];
  // Qwen3.5-0.8B is non-thinking by default; make it explicit so the template emits an empty <think></think>.
  const prefill = typeof task.prefill === "string" ? task.prefill.slice(0, 64) : "";
  const text = (loaded.processor.apply_chat_template(conversation as never, { add_generation_prompt: true, enable_thinking: false } as never) as unknown as string) + prefill;
  let inputs: Record<string, Transformers.Tensor>;
  if (!images.length) {
    const tokenizer = (loaded.processor as unknown as { tokenizer: (text: string, options: Record<string, unknown>) => Record<string, Transformers.Tensor> }).tokenizer;
    inputs = tokenizer(text, { add_special_tokens: false, return_tensor: true });
  } else try { inputs = await (loaded.processor as unknown as (text: string, images: Transformers.RawImage[]) => Promise<Record<string, Transformers.Tensor>>)(text, images); }
  catch (error) { throw new Error(`The on-device model could not prepare the page image (${error instanceof Error ? error.message.slice(0, 160) : String(error)}).`); }
  const prefillTokens = inputs.input_ids.dims.at(-1) ?? 0;
  const output = await loaded.model.generate({
    ...inputs, max_new_tokens: Math.min(Math.max(16, task.max_new_tokens | 0), 512), do_sample: false, repetition_penalty: 1.05,
    ...(options.stopping ? { stopping_criteria: options.stopping } : {}),
  } as never) as Transformers.Tensor;
  const generated = output.slice(null, [prefillTokens, null]);
  const raw = (loaded.processor.batch_decode(generated, { skip_special_tokens: true }) as string[])[0] ?? "";
  return { raw: (prefill + stripThinking(raw)).slice(0, 8192), elapsed_ms: Math.round(performance.now() - started), prefill_tokens: prefillTokens, new_tokens: (generated.dims.at(-1) ?? 0), images_used: images.length };
}

/**
 * Shared-prefix scoring (v0.8): one image, many closed-set probes. The system prompt, the image tokens and the common start of the
 * user text are run ONCE through the vision encoder and the decoder; each probe then runs only its own suffix (question + assistant
 * header, a few dozen tokens) against that cached state and reads the first-token log-probabilities, exactly as scoreVlm does.
 * transformers.js 4.3.1's Qwen2-VL family prepare_inputs_for_generation accepts a cache shorter than input_ids: it drops pixel_values,
 * recomputes the rotary positions for the full sequence and slices the uncached suffix (modeling_qwen2_vl). The cache tensors are
 * never passed through the generate loop (which would dispose them in place), only through forward(); every probe's own outputs are
 * disposed after the logits are read. Scores are identical to per-probe scoring up to floating point, measured by runCardBench.
 */
export interface VlmSharedScoreInput { system: string; images: string[]; probes: Array<{ id: string; prompt: string; candidates: Record<string, readonly string[]> }> }
export interface VlmSharedScoreOutput { results: Array<{ id: string; scores: Record<string, number> }>; elapsed_ms: number; prefill_tokens: number; suffix_tokens: number[]; prefix_ms: number }
type CacheEntries = Record<string, Transformers.Tensor>;
const PRESENT_TO_PAST: Array<[string, string]> = [["present_ssm", "past_ssm"], ["present_conv", "past_conv"], ["present_recurrent", "past_recurrent"], ["present_compressor", "past_compressor"], ["present_indexer", "past_indexer"], ["present", "past_key_values"]];
const pastName = (name: string) => { for (const [from, to] of PRESENT_TO_PAST) if (name.includes(from)) return name.replace(from, to); return name; };
/** Minimal cache wrapper: the tensors as own enumerable keys (what forward() spreads into the session), get_seq_length as a hidden method. */
function cacheView(entries: CacheEntries): Record<string, unknown> {
  const view: Record<string, unknown> = Object.create(null);
  for (const name in entries) view[name] = entries[name];
  Object.defineProperty(view, "get_seq_length", { enumerable: false, value: () => { for (const name in entries) if (name.startsWith("past_key_values.")) return entries[name].dims.at(-2) ?? 0; throw new Error("Unable to determine the cached sequence length."); } });
  return view;
}
const disposeAll = (tensors: Iterable<Transformers.Tensor | undefined>) => { for (const tensor of tensors) try { (tensor as { dispose?: () => void } | undefined)?.dispose?.(); } catch { /* already released */ } };
export async function scoreVlmShared(t: TransformersModule, loaded: VlmLoaded, task: VlmSharedScoreInput): Promise<VlmSharedScoreOutput> {
  const started = performance.now();
  if (!task.images.length || !task.probes.length || task.probes.length > 64) throw new Error("A shared scoring task needs one image and 1..64 probes.");
  const images = await Promise.all(task.images.slice(0, MAX_TASK_IMAGES).map(source => toRawImage(t, source)));
  const processor = loaded.processor as unknown as ((text: string, images: Transformers.RawImage[]) => Promise<Record<string, Transformers.Tensor>>) & { tokenizer: { encode(text: string, options?: { add_special_tokens?: boolean }): number[] }; apply_chat_template: (conversation: unknown, options: unknown) => unknown };
  const model = loaded.model as unknown as { prepare_inputs_for_generation: (ids: Transformers.Tensor, inputs: Record<string, unknown>, config: unknown) => Record<string, unknown>; forward: (inputs: Record<string, unknown>) => Promise<Record<string, Transformers.Tensor>>; generation_config: unknown };
  const systemContent = loaded.modelKey === "smolvlm-256m-surgical" ? [{ type: "text" as const, text: task.system }] : task.system;
  const render = (prompt: string) => processor.apply_chat_template([
    { role: "system", content: systemContent },
    { role: "user", content: [...images.map(() => ({ type: "image" as const })), { type: "text" as const, text: prompt }] },
  ], { add_generation_prompt: true, enable_thinking: false }) as string;
  // Probe 0 goes through the full processor (image preprocessing + image-token expansion); the others are tokenised and expanded the same way.
  const rendered0 = render(task.probes[0].prompt);
  let inputs0: Record<string, Transformers.Tensor>;
  try { inputs0 = await processor(rendered0, images); }
  catch (error) { throw new Error(`The on-device model could not prepare the page image (${error instanceof Error ? error.message.slice(0, 160) : String(error)}).`); }
  const ids0 = Array.from(inputs0.input_ids.data as BigInt64Array, value => Number(value));
  const counts = new Map<number, number>(); for (const id of ids0) counts.set(id, (counts.get(id) ?? 0) + 1);
  const [padId, padCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (padCount < 4) throw new Error("The processor did not expand the image tokens.");
  const rawIds0 = processor.tokenizer.encode(rendered0, { add_special_tokens: false });
  const at0 = rawIds0.indexOf(padId);
  const imageSpan = at0 >= 0 ? ids0.slice(at0, ids0.length - (rawIds0.length - at0 - 1)) : Array<number>(padCount).fill(padId);
  const expand = (prompt: string): number[] => {
    const ids = processor.tokenizer.encode(render(prompt), { add_special_tokens: false });
    const at = ids.indexOf(padId);
    if (at < 0) throw new Error("A probe prompt lost its image placeholder.");
    return [...ids.slice(0, at), ...imageSpan, ...ids.slice(at + 1)];
  };
  const sequences = task.probes.map((probe, index) => index === 0 ? ids0 : expand(probe.prompt));
  let prefixLen = sequences[0].length;
  for (const ids of sequences) { let i = 0; while (i < prefixLen && i < ids.length && ids[i] === sequences[0][i]) i++; prefixLen = i; }
  const lastPad = ids0.lastIndexOf(padId);
  if (prefixLen <= lastPad + 1) throw new Error("The probes share no prefix beyond the image.");
  // Keep one token for every probe suffix (the cache must stay shorter than each full sequence).
  prefixLen = Math.min(prefixLen, ...sequences.map(ids => ids.length - 1));
  const int64 = (values: number[], dims: number[]) => new t.Tensor("int64", BigInt64Array.from(values.map(BigInt)), dims);
  const onesMask = (length: number) => new t.Tensor("int64", BigInt64Array.from({ length }, () => 1n), [1, length]);
  // 1) Prefix pass: system + image + shared text, no cache. Outputs: logits (unused) and the present.* cache tensors.
  const prefixInputs: Record<string, unknown> = {
    input_ids: int64(ids0.slice(0, prefixLen), [1, prefixLen]),
    attention_mask: onesMask(prefixLen),
    pixel_values: inputs0.pixel_values,
    ...(inputs0.image_grid_thw ? { image_grid_thw: inputs0.image_grid_thw } : {}),
    ...(inputs0.pixel_attention_mask ? { pixel_attention_mask: inputs0.pixel_attention_mask } : {}),
  };
  const prefixPrepared = model.prepare_inputs_for_generation(prefixInputs.input_ids as Transformers.Tensor, prefixInputs, model.generation_config);
  const prefixOut = await model.forward(prefixPrepared);
  const shared: CacheEntries = {};
  for (const name in prefixOut) { if (name.startsWith("present")) shared[pastName(name)] = prefixOut[name]; }
  disposeAll([prefixOut.logits, prefixInputs.input_ids as Transformers.Tensor, prefixInputs.attention_mask as Transformers.Tensor, prefixPrepared.input_ids as Transformers.Tensor, prefixPrepared.attention_mask as Transformers.Tensor, prefixPrepared.position_ids as Transformers.Tensor]);
  const prefix_ms = Math.round(performance.now() - started);
  const includeSpaceCandidates = loaded.modelKey === "smolvlm-256m-surgical";
  const expandCandidateStrings = (strings: readonly string[]) =>
    includeSpaceCandidates ? [...strings, ...strings.map(v => v.startsWith(" ") ? v : ` ${v}`)] : strings;
  const tokenCache = new Map<string, number>();
  const firstTokenId = (value: string): number => {
    let id = tokenCache.get(value);
    if (id === undefined) {
      id = processor.tokenizer.encode(value, { add_special_tokens: false })[0] ?? -1;
      tokenCache.set(value, id);
    }
    return id;
  };
  const results: VlmSharedScoreOutput["results"] = [], suffix_tokens: number[] = [];
  try {
    for (const [index, probe] of task.probes.entries()) {
      const ids = sequences[index];
      const inputs: Record<string, unknown> = {
        input_ids: int64(ids, [1, ids.length]),
        attention_mask: onesMask(ids.length),
        ...(inputs0.image_grid_thw ? { image_grid_thw: inputs0.image_grid_thw } : {}),
        past_key_values: cacheView(shared),
      };
      const prepared = model.prepare_inputs_for_generation(inputs.input_ids as Transformers.Tensor, inputs, model.generation_config);
      // prepare_inputs_for_generation nulls pixel_values; the generic forward still treats a present (null) key as an image to
      // encode when more than one new token arrives, so the key is removed: the suffix is text only, the image lives in the cache.
      delete prepared.pixel_values;
      suffix_tokens.push((prepared.input_ids as Transformers.Tensor).dims.at(-1) ?? 0);
      const out = await model.forward(prepared);
      const logitsTensor = out.logits;
      const vocab = logitsTensor.dims.at(-1) ?? 0;
      const rawLogits = logitsTensor.data as Float32Array;
      const logits = rawLogits.subarray(rawLogits.length - vocab);
      const logZ = logSumExp(logits);
      const scores: Record<string, number> = {};
      for (const [label, strings] of Object.entries(probe.candidates || {})) {
        const tokenIds = [...new Set(expandCandidateStrings(strings).map(firstTokenId).filter(id => Number.isInteger(id) && id >= 0 && id < logits.length))];
        if (!tokenIds.length) throw new Error(`No token for candidate ${label}.`);
        scores[label] = Math.min(0, logSumExp(tokenIds.map(id => logits[id])) - logZ);
      }
      results.push({ id: probe.id, scores });
      disposeAll([...Object.values(out), inputs.input_ids as Transformers.Tensor, inputs.attention_mask as Transformers.Tensor, prepared.input_ids as Transformers.Tensor, prepared.attention_mask as Transformers.Tensor, prepared.position_ids as Transformers.Tensor]);
    }
  } finally {
    disposeAll(Object.values(shared));
    disposeAll([inputs0.input_ids, inputs0.attention_mask, inputs0.pixel_values, inputs0.pixel_attention_mask]);
  }
  return { results, elapsed_ms: Math.round(performance.now() - started), prefill_tokens: prefixLen, suffix_tokens, prefix_ms };
}

/** Iterative log-sum-exp: the vocabulary has ~248k logits, so spreading them into Math.max overflows the call stack. */
const logSumExp = (values: ArrayLike<number>) => {
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += Math.exp(values[i] - max);
  return max + Math.log(sum);
};
/**
 * One forward pass (prompt + image, first generated position) and the log-probabilities of each candidate group. transformers.js
 * 4.3.1 does not return scores from generate(), so a logits processor appended after the built-in ones captures the step-1 logits;
 * repetition penalty is off (1.0) as in the bench scorer, so the scores match evaluation/surgical-video-bench/scripts/run_score_mlx.py.
 */
export async function scoreVlm(t: TransformersModule, loaded: VlmLoaded, task: VlmScoreInput): Promise<VlmScoreOutput> {
  const started = performance.now();
  const groups = Object.entries(task.candidates || {});
  if (!task.images.length || groups.length < 2 || groups.length > 12) throw new Error("A scoring task needs one image and 2..12 candidate groups.");
  const images = await Promise.all(task.images.slice(0, MAX_TASK_IMAGES).map(source => toRawImage(t, source)));
  const systemContent = loaded.modelKey === "smolvlm-256m-surgical" ? [{ type: "text" as const, text: task.system }] : task.system;
  const conversation = [
    { role: "system", content: systemContent },
    { role: "user", content: [...images.map(() => ({ type: "image" as const })), { type: "text" as const, text: task.prompt }] },
  ];
  const text = loaded.processor.apply_chat_template(conversation as never, { add_generation_prompt: true, enable_thinking: false } as never) as unknown as string;
  let inputs: Record<string, Transformers.Tensor>;
  try { inputs = await (loaded.processor as unknown as (text: string, images: Transformers.RawImage[]) => Promise<Record<string, Transformers.Tensor>>)(text, images); }
  catch (error) { throw new Error(`The on-device model could not prepare the page image (${error instanceof Error ? error.message.slice(0, 160) : String(error)}).`); }
  let captured: Float32Array | null = null;
  class CaptureFirstLogits extends t.LogitsProcessor {
    _call(_ids: bigint[][], logits: Transformers.Tensor) { if (!captured) captured = Float32Array.from(logits.data as Float32Array); return logits; }
  }
  await loaded.model.generate({ ...inputs, max_new_tokens: 1, do_sample: false, repetition_penalty: 1.0, logits_processor: [new CaptureFirstLogits()] } as never);
  if (!captured) throw new Error("The on-device model returned no logits for scoring.");
  const logits: Float32Array = captured;
  const logZ = logSumExp(logits);
  const tokenizer = (loaded.processor as unknown as { tokenizer: { encode(text: string, options?: { add_special_tokens?: boolean }): number[] } }).tokenizer;
  const includeSpaceCandidates = loaded.modelKey === "smolvlm-256m-surgical";
  const expandCandidateStrings = (strings: readonly string[]) =>
    includeSpaceCandidates ? [...strings, ...strings.map(v => v.startsWith(" ") ? v : ` ${v}`)] : strings;
  const scores: Record<string, number> = {};
  for (const [label, strings] of groups) {
    const ids = [...new Set(expandCandidateStrings(strings).map(value => tokenizer.encode(value, { add_special_tokens: false })[0]).filter(id => Number.isInteger(id) && id >= 0 && id < logits.length))];
    if (!ids.length) throw new Error(`No token for candidate ${label}.`);
    scores[label] = Math.min(0, logSumExp(ids.map(id => logits[id])) - logZ);
  }
  return { scores, elapsed_ms: Math.round(performance.now() - started), prefill_tokens: inputs.input_ids.dims.at(-1) ?? 0 };
}
