/** Dev-only harness for webgpu-smoke.html; driven by Playwright through window.runVlmSmoke. */
import { checkCapability, getBrowserVlm, VLM_MODEL, type VlmTask, type VlmSharedTask } from "./browserVlm";

const log = (line: string) => { const el = document.getElementById("log"); if (el) el.textContent += `\n${line}`; };
async function adapterReport() {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; limits: Record<string, number>; info?: Record<string, string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return adapter ? { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, device: adapter.info?.device, description: adapter.info?.description, shader_f16: adapter.features.has("shader-f16"), maxBufferSize: adapter.limits.maxBufferSize } : null;
}
(window as unknown as Record<string, unknown>).runVlmSmoke = async (tasks: Array<{ id: string; question: string; gold: string; wire: VlmTask }>) => {
  const report: Record<string, unknown> = { user_agent: navigator.userAgent, model: VLM_MODEL.id, revision: VLM_MODEL.revision, capability: await checkCapability(), adapter: await adapterReport() };
  if (!(report.capability as { ok: boolean }).ok) return report;
  const vlm = getBrowserVlm();
  let lastLog = 0;
  const t0 = performance.now();
  const variant = new URLSearchParams(location.search).get("dtype");
  report.dtype_variant = variant || "default";
  const ready = await vlm.load(progress => { if (performance.now() - lastLog > 5000) { lastLog = performance.now(); log(`${progress.file} ${Math.round(progress.progress)}%`); } }, variant === "q4f16" ? { ...VLM_MODEL.dtypeQ4F16 } : undefined);
  report.cold_load = { ...ready, wall_ms: Math.round(performance.now() - t0) };
  log(`ready in ${ready.load_ms} ms`);
  report.warm_reload = await vlm.load();
  const runs = [];
  for (const task of tasks) {
    const started = performance.now();
    const output = await vlm.generate(task.wire);
    runs.push({ id: task.id, question: task.question, gold: task.gold, wall_ms: Math.round(performance.now() - started), ...output });
    log(`${task.id}: ${output.elapsed_ms} ms ${output.raw.slice(0, 120)}`);
  }
  report.runs = runs;
  const again = performance.now();
  const repeat = await vlm.generate(tasks[0].wire);
  report.repeat_first = { wall_ms: Math.round(performance.now() - again), elapsed_ms: repeat.elapsed_ms, raw: repeat.raw };
  return report;
};
log("ready for runVlmSmoke(tasks)");

/** Frame-card bench: per-probe scoring (17 forward passes with the image) versus shared-prefix scoring (one image pass + 17 suffix passes). */
(window as unknown as Record<string, unknown>).runCardBench = async (tasks: Array<{ id: string; shared: VlmSharedTask }>, options: { repeats?: number; baseline?: boolean } = {}) => {
  const report: Record<string, unknown> = { user_agent: navigator.userAgent, model: VLM_MODEL.id, revision: VLM_MODEL.revision, capability: await checkCapability(), adapter: await adapterReport() };
  if (!(report.capability as { ok: boolean }).ok) return report;
  const vlm = getBrowserVlm();
  const t0 = performance.now();
  const ready = await vlm.load(progress => { log(`${progress.file} ${Math.round(progress.progress)}%`); });
  report.load = { ...ready, wall_ms: Math.round(performance.now() - t0) };
  const frames = [];
  for (const task of tasks) {
    const row: Record<string, unknown> = { id: task.id, probes: task.shared.probes.length };
    if (options.baseline !== false) {
      const per: Array<{ id: string; scores: Record<string, number>; elapsed_ms: number; prefill_tokens: number }> = [];
      const started = performance.now();
      for (const probe of task.shared.probes) {
        const scored = await vlm.score({ system: task.shared.system, prompt: probe.prompt, images: task.shared.images, candidates: probe.candidates as Record<string, string[]> });
        per.push({ id: probe.id, ...scored });
      }
      row.baseline = { wall_ms: Math.round(performance.now() - started), probes: per };
    }
    const runs = [];
    for (let repeat = 0; repeat < (options.repeats ?? 2); repeat++) {
      const started = performance.now();
      const shared = await vlm.scoreShared(task.shared);
      runs.push({ wall_ms: Math.round(performance.now() - started), ...shared });
    }
    row.shared = runs;
    if (row.baseline) {
      const base = (row.baseline as { probes: Array<{ id: string; scores: Record<string, number> }> }).probes;
      const last = runs.at(-1)!;
      row.max_abs_delta = Math.max(...base.map(probe => { const other = last.results.find(item => item.id === probe.id)!; return Math.max(...Object.keys(probe.scores).map(key => Math.abs(probe.scores[key] - other.scores[key]))); }));
      const yesNo = (scores: Record<string, number>) => "yes" in scores ? (scores.yes - scores.no) : null;
      row.max_abs_logodds_delta = Math.max(...base.map(probe => { const other = last.results.find(item => item.id === probe.id)!; const a = yesNo(probe.scores), b = yesNo(other.scores); return a === null || b === null ? 0 : Math.abs(a - b); }));
    }
    frames.push(row);
    log(`${task.id}: baseline ${(row.baseline as { wall_ms?: number } | undefined)?.wall_ms ?? "-"} ms, shared ${runs.map(run => run.wall_ms).join("/")} ms, max |Δ log-odds| ${row.max_abs_logodds_delta ?? "-"}`);
  }
  report.frames = frames;
  return report;
};
