/**
 * Main-thread service for on-device visual reading. Imports nothing heavy: the worker (and
 * @huggingface/transformers + ONNX Runtime Web) is only fetched when the user opts in.
 */
import { VLM_MODEL, VLM_MODELS, SMOLVLM_SURGICAL_MODEL, MODEL_PREFERENCE_KEY, preferredVlmModel, setPreferredVlmModel, type VlmModelKey, type VlmModelSpec } from "./engine";

export { VLM_MODEL, VLM_MODELS, SMOLVLM_SURGICAL_MODEL, MODEL_PREFERENCE_KEY, preferredVlmModel, setPreferredVlmModel, type VlmModelKey, type VlmModelSpec };
export { CONSENT_KEY, hasConsent, setConsent } from "./consent";
export interface VlmTask { system: string; prompt: string; images: string[]; max_new_tokens: number; prefill?: string }
export interface VlmResult { raw: string; elapsed_ms: number; prefill_tokens: number; new_tokens: number }
export interface VlmScoreTask { system: string; prompt: string; images: string[]; candidates: Record<string, string[]> }
export interface VlmScores { scores: Record<string, number>; elapsed_ms: number; prefill_tokens: number }
export interface VlmSharedTask { system: string; images: string[]; probes: Array<{ id: string; prompt: string; candidates: Record<string, readonly string[]> }> }
export interface VlmSharedScores { results: Array<{ id: string; scores: Record<string, number> }>; elapsed_ms: number; prefill_tokens: number; suffix_tokens: number[]; prefix_ms: number }
export interface VlmProgress { file: string; loaded: number; total: number; progress: number; status: string }
export interface VlmReady { load_ms: number; warm: boolean; dtype: Record<string, string>; adapter: Record<string, string | undefined>; model?: string }
export type Capability = { ok: true; f16: boolean } | { ok: false; reason: string };


/** WebGPU adapter check; refuses on Save-Data because the first run downloads model weights. */
export async function checkCapability(nav: Navigator = navigator): Promise<Capability> {
  const connection = (nav as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return { ok: false, reason: "Data saver is on; the on-device model download is disabled." };
  const gpu = (nav as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return { ok: false, reason: "This browser does not support WebGPU." };
  try {
    const adapter = await gpu.requestAdapter();
    return adapter ? { ok: true, f16: adapter.features.has("shader-f16") } : { ok: false, reason: "No WebGPU adapter is available on this device." };
  } catch { return { ok: false, reason: "WebGPU could not be initialised." }; }
}

type Pending = { resolve: (value: VlmResult) => void; reject: (error: Error) => void; onProgress?: (progress: VlmProgress) => void };
export interface BrowserVlm { load(onProgress?: (progress: VlmProgress) => void, dtype?: Record<string, string>, model?: string): Promise<VlmReady>; generate(task: VlmTask, onProgress?: (progress: VlmProgress) => void): Promise<VlmResult>; score(task: VlmScoreTask): Promise<VlmScores>; /** Several probes on one image with one shared image encoding (frame cards). */ scoreShared(task: VlmSharedTask): Promise<VlmSharedScores>; cancel(): void; dispose(): void }

let shared: BrowserVlm | null = null;
/** One warm worker per page; the worker frees GPU memory itself after 3 minutes idle. */
export function getBrowserVlm(createWorker: () => Worker = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "browser-vlm" })): BrowserVlm {
  if (shared) return shared;
  const worker = createWorker();
  let next = 1;
  const pending = new Map<number, Pending & { kind: "load" | "generate" | "score" | "score-shared" }>();
  worker.addEventListener("message", (event: MessageEvent<{ type: string; id: number; message?: string; load_ms?: number } & VlmProgress & VlmResult>) => {
    const data = event.data, job = pending.get(data.id);
    if (!job) return;
    if (data.type === "progress") job.onProgress?.(data);
    else if (data.type === "ready" && job.kind === "load") { pending.delete(data.id); job.resolve(data as unknown as VlmResult); }
    else if (data.type === "result") { pending.delete(data.id); job.resolve({ raw: data.raw, elapsed_ms: data.elapsed_ms, prefill_tokens: data.prefill_tokens, new_tokens: data.new_tokens }); }
    else if (data.type === "scores" || data.type === "shared-scores") { pending.delete(data.id); job.resolve(data as unknown as VlmResult); }
    else if (data.type === "error") { pending.delete(data.id); job.reject(new Error(data.message || "On-device model failed")); }
  });
  worker.addEventListener("error", event => { for (const job of pending.values()) job.reject(new Error(event.message || "On-device model worker crashed")); pending.clear(); shared = null; });
  const call = <T,>(kind: "load" | "generate" | "score" | "score-shared", message: Record<string, unknown>, onProgress?: (progress: VlmProgress) => void) => new Promise<T>((resolve, reject) => {
    const id = next++;
    pending.set(id, { kind, resolve: resolve as (value: VlmResult) => void, reject, onProgress });
    worker.postMessage({ ...message, id });
  });
  // One model session: calls are serialized so a background frame-card probe never interleaves with a question's call.
  let chain: Promise<unknown> = Promise.resolve();
  const exclusive = <T,>(work: () => Promise<T>): Promise<T> => { const run = chain.then(work, work); chain = run.catch(() => undefined); return run; };
  shared = {
    load: (onProgress, dtype, model) => call<VlmReady>("load", { type: "load", ...(dtype ? { dtype } : {}), ...(model ? { model } : {}) }, onProgress),
    generate: (task, onProgress) => exclusive(() => call<VlmResult>("generate", { type: "generate", task }, onProgress)),
    score: task => exclusive(() => call<VlmScores>("score", { type: "score", score: task })),
    scoreShared: task => exclusive(() => call<VlmSharedScores>("score-shared", { type: "score-shared", shared: task })),
    cancel: () => worker.postMessage({ type: "cancel" }),
    dispose: () => { worker.terminate(); for (const job of pending.values()) job.reject(new Error("Disposed")); pending.clear(); shared = null; },
  };
  return shared;
}
