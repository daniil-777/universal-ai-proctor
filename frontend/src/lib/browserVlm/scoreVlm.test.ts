import { describe, expect, it } from "vitest";
import { scoreVlm } from "./engine";

// A transformers.js stand-in: generate() runs the caller's logits processors once over a full-size vocabulary (248,320 logits,
// as in Qwen3.5), which is where a spread-based log-sum-exp overflowed the call stack in the live browser (20261007f r4).
class LogitsProcessor { _call(_ids: unknown, logits: unknown) { return logits; } }
const VOCAB = 248_320;
const fake = (yesId: number, noId: number) => {
  const logits = new Float32Array(VOCAB).fill(-5);
  logits[yesId] = 6; logits[noId] = 2;
  const t = {
    LogitsProcessor,
    RawImage: { fromBlob: async () => ({}) },
  };
  const loaded = {
    processor: Object.assign(async () => ({ input_ids: { dims: [1, 321] } }), {
      apply_chat_template: () => "prompt",
      tokenizer: { encode: (text: string) => [text === "yes" || text === "Yes" ? yesId : text === "no" || text === "No" ? noId : 7] },
    }),
    model: { generate: async (options: { logits_processor: Array<{ _call(ids: unknown, logits: unknown): unknown }> }) => { for (const processor of options.logits_processor) processor._call([[1n]], { data: logits }); return {}; } },
  };
  return { t, loaded };
};

describe("scoreVlm (likelihood scoring in the worker)", () => {
  it("captures the first-step logits and returns log-softmax scores per candidate group over a full-size vocabulary", async () => {
    const { t, loaded } = fake(100, 200);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ blob: async () => new Blob() })) as never;
    try {
      const out = await scoreVlm(t as never, loaded as never, { system: "s", prompt: "p", images: ["data:image/jpeg;base64,AA=="], candidates: { yes: ["yes", "Yes"], no: ["no", "No"] } });
      expect(out.prefill_tokens).toBe(321);
      expect(out.scores.yes).toBeLessThanOrEqual(0);
      expect(out.scores.yes - out.scores.no).toBeCloseTo(4, 3);
      const z = Math.log(Math.exp(6) + Math.exp(2) + (VOCAB - 2) * Math.exp(-5));
      expect(out.scores.yes).toBeCloseTo(6 - z, 3);
    } finally { globalThis.fetch = originalFetch; }
  });
});
