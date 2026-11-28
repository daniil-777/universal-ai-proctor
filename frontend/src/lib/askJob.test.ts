import { describe, expect, it, vi } from "vitest";
import { askProgressive, groundOnDevice, type JobPoll } from "./askJob";

type A = { answer: string; refining?: boolean; warnings?: string[]; device_task?: { task_id: string; system: string; prompt: string; max_new_tokens: number; prefill?: string } | null };
const noSleep = () => Promise.resolve();

describe("20261007j progressive asks", () => {
  it("returns a fast answer directly without polling", async () => {
    const poll = vi.fn();
    expect(await askProgressive<A>(async () => ({ answer: "18 months" }), poll, { signal: new AbortController().signal, sleep: noSleep })).toEqual({ answer: "18 months" });
    expect(poll).not.toHaveBeenCalled();
  });
  it("shows the first answer immediately, polls, then returns the refined answer", async () => {
    const onPartial = vi.fn();
    const states: JobPoll<A>[] = [{ ok: true, status: "running" }, { ok: true, status: "done", answer: { answer: "refined" } }];
    const poll = vi.fn(async () => states.shift()!);
    const out = await askProgressive<A>(async () => ({ ok: true, job_id: "j1", status: "running", partial: { answer: "first", refining: true } }), poll, { signal: new AbortController().signal, onPartial, sleep: noSleep });
    expect(onPartial).toHaveBeenCalledWith({ answer: "first", refining: true });
    expect(poll).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ answer: "refined" });
  });
  it("keeps the first answer when refinement fails or the job is lost", async () => {
    const failed = await askProgressive<A>(async () => ({ ok: true, job_id: "j2", status: "running", partial: { answer: "first", refining: true, warnings: ["First answer from text matching; refining with meaning search."] } }),
      async () => ({ ok: true, status: "failed", status_code: 500, message: "boom" }), { signal: new AbortController().signal, sleep: noSleep });
    expect(failed).toMatchObject({ answer: "first", refining: false, warnings: ["boom"] });
    const lost = await askProgressive<A>(async () => ({ ok: true, job_id: "j3", status: "running", partial: { answer: "first" } }),
      async () => { throw new Error("This answer is no longer available. Ask the question again."); }, { signal: new AbortController().signal, sleep: noSleep });
    expect(lost).toMatchObject({ answer: "first", refining: false });
  });
  it("cancels the server job when the user stops", async () => {
    const controller = new AbortController(), cancel = vi.fn(async () => undefined);
    const sleep = (_: number, signal: AbortSignal) => new Promise<void>((_, reject) => { controller.abort(); reject(signal.reason); });
    await expect(askProgressive<A>(async () => ({ ok: true, job_id: "j4", status: "running" }), vi.fn(), { signal: controller.signal, cancel, sleep })).rejects.toBeDefined();
    expect(cancel).toHaveBeenCalledWith("j4");
  });
});

describe("20261007j on-device grounding", () => {
  const task = { task_id: "t1", system: "s", prompt: "p", max_new_tokens: 72, prefill: "{\"answer\": \"" };
  it("returns the verified on-device answer", async () => {
    const generate = vi.fn(async () => ({ raw: "{\"answer\": \"18 months\"}", elapsed_ms: 2100 }));
    const out = await groundOnDevice<A>({ answer: "passages", device_task: task }, { generate, cancel: vi.fn(), modelId: "m", submit: async () => ({ answer: "18 months" }) });
    expect(out.answer).toBe("18 months");
    expect(generate).toHaveBeenCalledWith({ system: "s", prompt: "p", images: [], max_new_tokens: 72, prefill: "{\"answer\": \"" });
  });
  it("keeps the first answer on timeout (and cancels the model), on a model error and on an unverified result", async () => {
    const cancel = vi.fn();
    const first: A = { answer: "passages", device_task: task };
    expect(await groundOnDevice<A>(first, { generate: () => new Promise(() => undefined), cancel, modelId: "m", submit: vi.fn(), timeoutMs: 20 })).toBe(first);
    expect(cancel).toHaveBeenCalled();
    expect(await groundOnDevice<A>(first, { generate: async () => { throw new Error("GPU lost"); }, cancel, modelId: "m", submit: vi.fn() })).toBe(first);
    expect(await groundOnDevice<A>(first, { generate: async () => ({ raw: "x", elapsed_ms: 1 }), cancel, modelId: "m", submit: async () => undefined })).toBe(first);
    expect(await groundOnDevice<A>({ answer: "no task" }, { generate: vi.fn(), cancel, modelId: "m", submit: vi.fn() })).toEqual({ answer: "no task" });
  });
});
