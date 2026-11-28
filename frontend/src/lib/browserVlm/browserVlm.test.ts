import { afterEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY, checkCapability, getBrowserVlm, hasConsent, setConsent, VLM_MODEL } from "./browserVlm";
import { DTYPE_PREFERENCE_KEY, MODEL_PREFERENCE_KEY, SMOLVLM_SURGICAL_MODEL, VLM_MODELS, generateVlm, isFatalGpuError, MAX_TASK_IMAGES, preferredDownloadMB, preferredDtype, preferredVlmModel, setPreferredVlmModel, stripThinking, type VlmLoaded } from "./engine";

class FakeWorker extends EventTarget {
  posted: Array<Record<string, unknown>> = [];
  terminated = false;
  postMessage(message: Record<string, unknown>) {
    this.posted.push(message);
    const reply = (data: Record<string, unknown>) => queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, ...data } })));
    if (message.type === "load") { reply({ type: "progress", file: "onnx/decoder_model_merged_q4.onnx_data", loaded: 5, total: 10, progress: 50, status: "progress" }); reply({ type: "ready", load_ms: 12, warm: false, dtype: VLM_MODEL.dtype, adapter: {} }); }
    if (message.type === "generate") reply((message.task as { prompt: string }).prompt === "fail" ? { type: "error", message: "boom" } : { type: "result", raw: "{}", elapsed_ms: 7, prefill_tokens: 700, new_tokens: 20 });
  }
  terminate() { this.terminated = true; }
}

afterEach(() => { getBrowserVlm(() => new FakeWorker() as unknown as Worker).dispose(); localStorage.clear(); });

describe("on-device visual reader service", () => {
  it("keys consent by exact model id and revision", () => {
    expect(CONSENT_KEY).toBe(`browser-vlm-consent:${VLM_MODEL.id}@${VLM_MODEL.revision}`);
    expect(VLM_MODEL.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(hasConsent()).toBe(false);
    setConsent(true);
    expect(hasConsent()).toBe(true);
    setConsent(false);
    expect(hasConsent()).toBe(false);
  });

  it("survives blocked storage", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    expect(hasConsent()).toBe(false);
    spy.mockRestore();
  });

  it("refuses without WebGPU, with no adapter, or on Save-Data", async () => {
    expect(await checkCapability({} as Navigator)).toMatchObject({ ok: false, reason: expect.stringMatching(/WebGPU/) });
    expect(await checkCapability({ gpu: { requestAdapter: async () => null } } as unknown as Navigator)).toMatchObject({ ok: false });
    expect(await checkCapability({ connection: { saveData: true }, gpu: { requestAdapter: async () => ({ features: new Set() }) } } as unknown as Navigator)).toMatchObject({ ok: false, reason: expect.stringMatching(/Data saver/) });
    expect(await checkCapability({ gpu: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } } as unknown as Navigator)).toEqual({ ok: true, f16: true });
  });

  it("loads with progress, generates, reports worker errors and reuses one warm worker", async () => {
    const fake = new FakeWorker();
    const vlm = getBrowserVlm(() => fake as unknown as Worker);
    expect(getBrowserVlm(() => { throw new Error("must reuse"); })).toBe(vlm);
    const progress = vi.fn();
    expect(await vlm.load(progress)).toMatchObject({ load_ms: 12, warm: false });
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ progress: 50 }));
    expect(await vlm.generate({ system: "s", prompt: "p", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 256 })).toEqual({ raw: "{}", elapsed_ms: 7, prefill_tokens: 700, new_tokens: 20 });
    await expect(vlm.generate({ system: "s", prompt: "fail", images: [], max_new_tokens: 16 })).rejects.toThrow("boom");
    vlm.cancel();
    expect(fake.posted.at(-1)).toEqual({ type: "cancel" });
    vlm.dispose();
    expect(fake.terminated).toBe(true);
  });

  it("strips reasoning blocks from raw output", () => {
    expect(stripThinking("<think>\n\n</think>\n\n{\"a\":1}")).toBe("{\"a\":1}");
    expect(stripThinking("partial</think>{\"a\":1}")).toBe("{\"a\":1}");
  });

  it("keeps the shared reader usable after one task fails", async () => {
    const fake = new FakeWorker();
    const vlm = getBrowserVlm(() => fake as unknown as Worker);
    await expect(vlm.generate({ system: "s", prompt: "fail", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 16 })).rejects.toThrow("boom");
    expect(await vlm.generate({ system: "s", prompt: "p", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 16 })).toMatchObject({ raw: "{}" });
  });
});

describe("on-device engine (transformers.js 4.3.1 multi-image bug)", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  function fakeRuntime() {
    const seen: { images?: unknown[]; template?: unknown } = {};
    const tensor = (length: number) => ({ dims: [1, length], slice: () => tensor(length - 900) });
    const processor = Object.assign(async (_text: string, images: unknown[]) => {
      seen.images = images;
      // Mirrors 4.3.1: with two images image_grid_thw keeps one row and _call fails.
      if (images.length > 1) throw new TypeError("Cannot read properties of undefined (reading 'reduce')");
      return { input_ids: tensor(900) };
    }, { apply_chat_template: (conversation: unknown) => { seen.template = conversation; return "prompt"; }, batch_decode: () => ['{"answer":"14"}'] });
    const t = { RawImage: { fromBlob: async (blob: Blob) => ({ size: blob.size }) } } as unknown as typeof import("@huggingface/transformers");
    const loaded = { processor, model: { generate: async () => tensor(940) }, device: "webgpu", dtype: {} } as unknown as VlmLoaded;
    return { t, loaded, seen };
  }
  it("reads only the first (full-page) image of a task, so a two-image task cannot crash the processor", async () => {
    expect(MAX_TASK_IMAGES).toBe(1);
    const { t, loaded, seen } = fakeRuntime();
    const output = await generateVlm(t, loaded, { system: "s", prompt: "p", images: [png, png], max_new_tokens: 64 });
    expect(seen.images).toHaveLength(1);
    expect(JSON.stringify(seen.template).match(/"image"/g)).toHaveLength(1);
    expect(output).toMatchObject({ raw: '{"answer":"14"}', images_used: 1, prefill_tokens: 900, new_tokens: 40 });
  });
  it("reports processor failures as a clear per-task error", async () => {
    const { t, loaded } = fakeRuntime();
    (loaded as unknown as { processor: unknown }).processor = Object.assign(async () => { throw new TypeError("bad tensor"); }, { apply_chat_template: () => "prompt", batch_decode: () => [] });
    await expect(generateVlm(t, loaded, { system: "s", prompt: "p", images: [png], max_new_tokens: 64 })).rejects.toThrow(/could not prepare the page image \(bad tensor\)/);
    await expect(generateVlm(t, loaded, { system: "s", prompt: "p", images: [png, png, png, png, png], max_new_tokens: 64 })).rejects.toThrow(/one to four images/);
  });
  it("20261007j: runs a text-only grounded task through the tokenizer with the JSON prefill (no image, no processor call)", async () => {
    const { t, loaded, seen } = fakeRuntime();
    const texts: string[] = [];
    (loaded.processor as unknown as { tokenizer: unknown }).tokenizer = (text: string) => { texts.push(text); return { input_ids: { dims: [1, 900], slice: () => ({}) } }; };
    (loaded.processor as unknown as { batch_decode: unknown }).batch_decode = () => ['18 months", "evidence": "E1", "quote": "interval is 18 months"}'];
    const output = await generateVlm(t, loaded, { system: "s", prompt: "p", images: [], max_new_tokens: 72, prefill: '{"answer": "' });
    expect(seen.images).toBeUndefined();
    expect(texts[0]).toBe('prompt{"answer": "');
    expect(JSON.stringify(seen.template)).not.toMatch(/"image"/);
    expect(output).toMatchObject({ raw: '{"answer": "18 months", "evidence": "E1", "quote": "interval is 18 months"}', images_used: 0 });
  });
  it("recognizes GPU loss so the worker reloads instead of reusing a dead session", () => {
    expect(isFatalGpuError("GPUDevice was lost: device lost")).toBe(true);
    expect(isFatalGpuError("Out of memory while allocating buffer")).toBe(true);
    expect(isFatalGpuError("Cannot read properties of undefined (reading 'reduce')")).toBe(false);
  });
});

describe("per-browser dtype and model preference", () => {
  it("keeps the shipped map and size unless the preference is set", () => {
    expect(preferredDtype()).toBeUndefined();
    expect(preferredDownloadMB()).toBe(VLM_MODEL.downloadMB);
    localStorage.setItem(DTYPE_PREFERENCE_KEY, "q4f16");
    expect(preferredDtype()).toEqual({ embed_tokens: "q4f16", vision_encoder: "q4f16", decoder_model_merged: "q4f16" });
    expect(preferredDownloadMB()).toBe(645);
    localStorage.setItem(DTYPE_PREFERENCE_KEY, "fp16");
    expect(preferredDtype()).toBeUndefined();
  });
  it("lists both SmolVLM-256M Surgical (136 MB) and Qwen3.5-0.8B (853 MB) and switches preferred model", () => {
    expect(VLM_MODELS.map(m => m.key)).toEqual(["smolvlm-256m-surgical", "qwen3.5-0.8b"]);
    expect(SMOLVLM_SURGICAL_MODEL.downloadMB).toBe(136);
    expect(preferredVlmModel()).toBe(VLM_MODEL);
    expect(setPreferredVlmModel("smolvlm-256m-surgical")).toBe(SMOLVLM_SURGICAL_MODEL);
    expect(localStorage.getItem(MODEL_PREFERENCE_KEY)).toBe("smolvlm-256m-surgical");
    expect(preferredVlmModel()).toBe(SMOLVLM_SURGICAL_MODEL);
    expect(preferredDownloadMB()).toBe(136);
  });
  it("survives blocked storage", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); } };
    expect(preferredDtype(blocked)).toBeUndefined();
    expect(preferredDownloadMB(blocked)).toBe(VLM_MODEL.downloadMB);
    expect(preferredVlmModel(blocked)).toBe(VLM_MODEL);
    expect(preferredDtype(undefined)).toBeUndefined();
  });
});
