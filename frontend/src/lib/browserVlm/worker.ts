/// <reference lib="webworker" />
/**
 * Module worker: loads Qwen3.5-0.8B on WebGPU once, keeps it warm, and disposes it after 3 minutes idle.
 * Messages in:  {type:"load", id} | {type:"generate", id, task} | {type:"score", id, score} | {type:"score-shared", id, shared} | {type:"cancel"} | {type:"dispose"}
 * Messages out: {type:"progress", ...} | {type:"ready", id, load_ms, dtype, adapter} | {type:"result", id, ...VlmOutput} | {type:"scores", id, ...VlmScoreOutput} | {type:"error", id, message}
 */
import * as transformers from "@huggingface/transformers";
import { VLM_MODEL, generateVlm, isFatalGpuError, loadVlm, resolveVlmModel, scoreVlm, scoreVlmShared, type VlmDtype, type VlmLoaded, type VlmModelKey, type VlmScoreInput, type VlmSharedScoreInput, type VlmTaskInput } from "./engine";

const IDLE_MS = 3 * 60_000;
const scope = self as unknown as DedicatedWorkerGlobalScope;
transformers.env.allowLocalModels = false;
let loading: Promise<VlmLoaded> | null = null;
let loaded: VlmLoaded | null = null;
let currentModelKey: VlmModelKey = VLM_MODEL.key;
let stopping: transformers.InterruptableStoppingCriteria | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let adapterSummary: Record<string, string | undefined> = {};

async function dispose() {
  const current = loaded;
  loaded = null; loading = null;
  await (current?.model as { dispose?: () => Promise<unknown> } | undefined)?.dispose?.();
}
const touch = () => { clearTimeout(idle); idle = setTimeout(() => void dispose(), IDLE_MS); };

async function adapterInfo() {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; info?: Record<string, string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter) throw new Error("WebGPU is not available on this device.");
  return { f16: adapter.features.has("shader-f16"), info: { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, description: adapter.info?.description } };
}

function ensure(id: number, override?: VlmDtype, requestedModel?: string) {
  const spec = resolveVlmModel(requestedModel ?? currentModelKey);
  if (loaded && loaded.modelKey === spec.key) return Promise.resolve(loaded);
  if (!loading || currentModelKey !== spec.key) {
    currentModelKey = spec.key;
    loading = (async () => {
      if (loaded) await dispose();
      const adapter = await adapterInfo();
      adapterSummary = adapter.info;
      // An all-q4f16 override (per-browser preference) needs shader-f16; without it the default map applies.
      const result = await loadVlm(transformers, {
        device: "webgpu",
        model: spec,
        dtype: override && adapter.f16 ? override : (adapter.f16 ? spec.dtype : spec.dtypeNoF16),
        onProgress: progress => scope.postMessage({ type: "progress", id, ...progress }),
      });
      loaded = result;
      return result;
    })().catch(error => { loading = null; throw error; });
  }
  return loading;
}

scope.addEventListener("message", async (event: MessageEvent<{ type: string; id: number; task?: VlmTaskInput; score?: VlmScoreInput; shared?: VlmSharedScoreInput; dtype?: VlmDtype; model?: string }>) => {
  const { type, id } = event.data;
  try {
    if (type === "cancel") { stopping?.interrupt(); return; }
    if (type === "dispose") { await dispose(); return; }
    if (type === "load") {
      const targetSpec = resolveVlmModel(event.data.model ?? currentModelKey);
      const started = performance.now(), warm = !!loaded && loaded.modelKey === targetSpec.key;
      const model = await ensure(id, event.data.dtype, event.data.model); touch();
      scope.postMessage({ type: "ready", id, load_ms: Math.round(performance.now() - started), warm, dtype: model.dtype, adapter: adapterSummary, model: model.modelKey });
      return;
    }
    if (type === "score-shared" && event.data.shared) {
      // One image, many closed-set probes: the image and shared prompt run once; each probe scores only its own suffix.
      const model = await ensure(id);
      clearTimeout(idle);
      const output = await scoreVlmShared(transformers, model, event.data.shared);
      touch();
      scope.postMessage({ type: "shared-scores", id, ...output });
      return;
    }
    if (type === "score" && event.data.score) {
      const model = await ensure(id);
      clearTimeout(idle);
      const output = await scoreVlm(transformers, model, event.data.score);
      touch();
      scope.postMessage({ type: "scores", id, ...output });
      return;
    }
    if (type === "generate" && event.data.task) {
      const model = await ensure(id);
      clearTimeout(idle);
      stopping = new transformers.InterruptableStoppingCriteria();
      const output = await generateVlm(transformers, model, event.data.task, { stopping });
      const interrupted = stopping.interrupted;
      stopping = null; touch();
      if (interrupted) scope.postMessage({ type: "error", id, message: "Cancelled", cancelled: true });
      else scope.postMessage({ type: "result", id, ...output });
    }
  } catch (error) {
    // One failed task never takes the reader down: report it for this task id only; drop a GPU-lost session so the next task reloads.
    const message = error instanceof Error ? error.message.slice(0, 300) : String(error);
    stopping = null;
    if (type === "generate" && isFatalGpuError(message)) await dispose().catch(() => undefined);
    touch();
    scope.postMessage({ type: "error", id, message });
  }
});
