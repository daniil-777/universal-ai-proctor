/**
 * 20261007j: progressive report answers.
 * - askProgressive: POST /ask with async:true returns either the answer (fast path) or a job id plus an immediate text-evidence
 *   answer ("partial", marked refining). Short polls follow until the full answer is ready, so no request ever runs long enough
 *   for a proxy or client to cut it (60 s on HTTP/1.1). A failed or lost refinement keeps the first answer.
 * - groundOnDevice: runs the server's text-only grounded task on the browser model with a hard timeout; the server verifies the
 *   raw output with the same verifier as OpenAI. Any failure, timeout or unverified output keeps the answer already shown.
 */
export interface JobStarted<A> { ok: true; job_id: string; status: "running"; corpus_hash?: string; partial?: A }
export type JobPoll<A> = { ok: true; status: "running"; partial?: A } | { ok: true; status: "done"; answer: A } | { ok: true; status: "failed"; status_code?: number; message?: string };
export const isJobStarted = <A,>(value: unknown): value is JobStarted<A> => !!value && typeof value === "object" && typeof (value as { job_id?: unknown }).job_id === "string" && (value as { status?: unknown }).status === "running";

type Refinable = { refining?: boolean; warnings?: string[] };
export interface ProgressiveOptions<A> {
  signal: AbortSignal; onPartial?: (partial: A) => void;
  intervalMs?: number; maxWaitMs?: number;
  cancel?: (jobId: string) => Promise<unknown>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}
const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason ?? new DOMException("Aborted", "AbortError")); }, { once: true });
});

export async function askProgressive<A extends Refinable>(start: () => Promise<A | JobStarted<A>>, poll: (jobId: string) => Promise<JobPoll<A>>, options: ProgressiveOptions<A>): Promise<A> {
  const first = await start();
  if (!isJobStarted<A>(first)) return first;
  const sleep = options.sleep ?? defaultSleep;
  const interval = options.intervalMs ?? 1000, deadline = Date.now() + (options.maxWaitMs ?? 170_000);
  let partial = first.partial;
  if (partial) options.onPartial?.(partial);
  const keepFirst = (note: string): A => {
    if (!partial) throw new Error(note);
    return { ...partial, refining: false, warnings: [...(partial.warnings ?? []).filter(warning => !/refining/i.test(warning)), note] };
  };
  try {
    for (let misses = 0; ;) {
      await sleep(interval, options.signal);
      if (Date.now() > deadline) return keepFirst("The refined answer took too long; showing the first answer from text matching.");
      let state: JobPoll<A>;
      try { state = await poll(first.job_id); misses = 0; }
      catch (error) {
        if (options.signal.aborted) throw error;
        // A lost answer (server restarted, job expired) or repeated transport errors end the wait; the first answer stays.
        if (++misses >= 3 || /no longer available/i.test(error instanceof Error ? error.message : "")) return keepFirst("The refined answer is unavailable; showing the first answer from text matching.");
        continue;
      }
      if (state.status === "done") return state.answer;
      if (state.status === "failed") {
        if (state.status_code === 409) throw new Error(state.message || "The report changed while answering. Refresh the assistant and ask again.");
        return keepFirst(state.message || "Refining failed; showing the first answer from text matching.");
      }
      if (state.partial && !partial) { partial = state.partial; options.onPartial?.(partial); }
    }
  } catch (error) {
    if (options.signal.aborted) void options.cancel?.(first.job_id).catch(() => undefined);
    throw error;
  }
}

export interface DeviceTaskSpec { task_id: string; system: string; prompt: string; max_new_tokens: number; images?: string[]; prefill?: string }
export interface GroundOptions<A> {
  generate: (task: { system: string; prompt: string; images: string[]; max_new_tokens: number; prefill?: string }) => Promise<{ raw: string; elapsed_ms: number }>;
  submit: (body: { task_id: string; raw: string; model_id: string; elapsed_ms: number }) => Promise<A | undefined>;
  cancel: () => void; modelId: string; timeoutMs?: number; signal?: AbortSignal;
}
export const DEVICE_ANSWER_TIMEOUT_MS = 8000;
/** The verified on-device answer, or the given answer unchanged (timeout, model error, malformed or unverified output). */
export async function groundOnDevice<A extends { device_task?: DeviceTaskSpec | null }>(answer: A, options: GroundOptions<A>): Promise<A> {
  const task = answer.device_task;
  if (!task) return answer;
  const timeoutMs = options.timeoutMs ?? DEVICE_ANSWER_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const output = await Promise.race([
      options.generate({ system: task.system, prompt: task.prompt, images: [], max_new_tokens: task.max_new_tokens, ...(task.prefill ? { prefill: task.prefill } : {}) }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { options.cancel(); reject(new Error("timeout")); }, timeoutMs); }),
    ]);
    if (options.signal?.aborted) return answer;
    const refined = await options.submit({ task_id: task.task_id, raw: output.raw.slice(0, 8192), model_id: options.modelId, elapsed_ms: output.elapsed_ms });
    return refined ?? answer;
  } catch { return answer; }
  finally { clearTimeout(timer); }
}
