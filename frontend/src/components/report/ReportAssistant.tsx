import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowUp, BookOpen, ChevronDown, Cloud, Cpu, FilePlus2, Info, Loader2, MessageSquare, RefreshCw, ShieldCheck, Square, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { askProgressive, groundOnDevice, type DeviceTaskSpec, type JobPoll, type JobStarted } from "@/lib/askJob";
import { VLM_MODEL, VLM_MODELS, preferredDownloadMB, preferredDtype, preferredVlmModel, setPreferredVlmModel, type VlmModelKey } from "@/lib/browserVlm/engine";
import { hasConsent, setConsent } from "@/lib/browserVlm/consent";
import { engineStateOf, FALLBACK_NOTICE, setCloudStatus, useReportEngine, verificationText, type CloudStatus, type CloudVerification, type EngineFallback, type ReportEngine } from "@/lib/reportEngine";
import { EngineToggle } from "./EngineToggle";
import { EvidencePagePreview, ReportSearchControls, RetrievalNote, type EvidencePageRef, type RetrievalInfo, type SemanticStatus } from "./ReportSearch";
import { FrameCardGallery, OnDeviceReaderPanel, type CardDecision, type FrameCardView, type ScoredFrame } from "./OnDeviceReader";
import "./ReportAssistant.css";

type Mode = "sources" | "local" | "general";
interface Source {
  id: string; title: string; text: string; kind: string; provenance: string;
  page?: number; document_id?: string; event_id?: string;
}
interface Document {
  id: string; name: string; sha256: string; pages: number; chunks: number;
  method: string; warnings: string[];
}
interface PerformanceInsight {
  id: string;
  kind: "fact" | "comparison" | "threshold" | "trend" | "hint" | "limitation";
  text: string;
  evidence: { source_id: string; field: string }[];
}
interface PerformanceAnalysis {
  schema_version: "1.0";
  report_id: string;
  summary: { total_steps: number; confirmed_steps: number; operator_confirmed: number; ai_confirmed: number; unconfirmed_steps: number };
  conclusions: PerformanceInsight[];
  hints: PerformanceInsight[];
  limitations: PerformanceInsight[];
}
interface Snapshot {
  ok: boolean; corpus_hash: string; sources: Source[]; documents: Document[];
  achievements: { id: string; title: string; status: "confirmed" | "observed" | "reported"; provenance: string; source_ids: string[]; detail: string }[];
  summary: { confirmed: number; observations: number; unresolved: number };
  limitations: string[];
  analysis?: PerformanceAnalysis;
  page_refs?: EvidencePageRef[];
}
interface ModelStatus {
  ok: boolean; available: boolean; models: { name: string; size: number; digest: string; vision?: boolean }[];
  recommended_model: string; default_model: string; message: string; endpoint: string;
  semantic?: SemanticStatus;
  /** v0.7: OpenAI availability (key + last real call; never a probe) and the session's saved engine. */
  cloud?: CloudStatus; report_engine?: ReportEngine; report_engine_saved?: boolean;
}
interface Answer {
  ok: boolean; answer: string; mode: Mode | "abstained"; corpus_hash: string;
  answer_kind?: "checked" | "extractive" | "visual" | "timeline" | "grounded";
  /** 20261007j: concise verified answer (extractive or on-device), the passages behind "Show sources", progressive state. */
  grounded?: GroundedInfo; sources_answer?: string; device_task?: DeviceTaskSpec | null; refining?: boolean; device_outcome?: string;
  visual?: { corroboration: Corroboration; pages: { document_id: string; page: number; label?: string; sha256: string }[]; confidence?: Confidence; check?: { method: string; detail: string; agreement?: string }; model?: string };
  checked_status?: "answered" | "partial" | "needs_clarification" | "unsupported";
  retrieval?: RetrievalInfo;
  retrieval_pages?: (EvidencePageRef & { similarity: number })[];
  citations: { source_id: string; title: string; quote: string; page?: number; provenance: string }[];
  model?: string; elapsed_ms: number; warnings: string[]; follow_up?: string;
  /** v0.7: which engine produced the answer, its server-side verification and any automatic fallback. */
  engine?: ReportEngine; verification?: CloudVerification; engine_fallback?: EngineFallback; cloud?: CloudStatus;
}
interface GroundedInfo {
  source: "extractive" | "device"; outcome: string; answer: string; verification: CloudVerification;
  claims: { text: string; quote: string; evidence_ids: string[]; source_id?: string; title?: string; page?: number }[];
}
type Corroboration = "ocr-corroborated" | "visual-only" | "conflict" | "not-applicable";
type Confidence = "high" | "medium" | "low";
/** Bench-calibrated confidence of a checked on-device reading (closed-set agreement, overlay text, recap timeline). */
const CONFIDENCE_TEXT: Record<Confidence, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
/** Visible stage of a running question; the UI never shows a bare timeout. */
type Stage = { text: string; started: number };
interface Turn { id: number; question: string; result: Answer; /** Visible refinement in progress (meaning search, on-device check). */ pending?: string }
interface VisualTaskStep { id?: string; system: string; prompt: string; max_new_tokens: number; kind?: "score"; candidates?: Record<string, string[]> }
interface VisualTask { ok: boolean; task_id: string | null; system?: string; prompt?: string; images?: string[]; max_new_tokens?: number; steps?: VisualTaskStep[]; pages?: { label: string }[]; answer?: Answer }
/** Client budget for one question: long enough for first-time server indexing; on expiry the source passages are shown instead. */
const ASK_BUDGET_MS = 180_000;
type DeviceState = { phase: "off" | "unsupported" | "downloading" | "ready" | "reading"; progress?: number; message?: string };
const deviceLabel = (model?: string) => {
  const id = model?.replace(/^browser:/, "").replace(/@.*$/, "");
  const spec = id ? (VLM_MODELS.find(item => item.key === id || item.id === id) ?? VLM_MODEL) : VLM_MODEL;
  return `Visual reading on this device (${spec.label}, WebGPU)`;
};
const CORROBORATION_TEXT: Record<Corroboration, string> = {
  "ocr-corroborated": "Corroborated: the value also appears in the machine-read page text.",
  "visual-only": "Not corroborated: read from the image only — verify against the original image.",
  conflict: "Conflicts with the machine-read page text; the page text was not overridden.",
  "not-applicable": "The requested item was not found in the page images.",
};

const MODES: { value: Mode; label: string; description: string }[] = [
  { value: "sources", label: "Find in report", description: "Answers come from the checked session records and exact passages of your report. No model is needed." },
  { value: "local", label: "Search with local AI", description: "Frames and page images are read by the on-device reader in this browser; the server checks every reading against the record and links each answer to its evidence." },
  { value: "general", label: "General question", description: "A general question for a local text model, without the report and without report evidence." },
];
const MODE_LABELS = { sources: "Report sources", local: "Local AI · selected sources", general: "General knowledge · no report evidence", abstained: "Insufficient evidence" };
const MAX_FILE_BYTES = 12 * 1024 * 1024;

const VERIFICATION_TEXT = verificationText;
/** Small badge naming the engine that produced an answer, its verification and any fallback notice. */
export function EngineBadge({ answer }: { answer: Pick<Answer, "engine" | "model" | "verification" | "engine_fallback"> }) {
  const cloud = answer.engine === "openai";
  return <div className="ra-engine-row">
    <span className={`ra-engine-badge${cloud ? " ra-engine-cloud" : ""}`} data-engine={answer.engine ?? "device"}>
      {cloud ? <Cloud size={12} aria-hidden="true" /> : <Cpu size={12} aria-hidden="true" />}{cloud ? `OpenAI${answer.model ? ` · ${answer.model}` : ""}` : <>Cueveris on-device<span className="ra-engine-detail">{answer.model ? ` · ${answer.model.replace(/^browser:/, "").replace(/@.*$/, "")}` : " · from the record, no model"}</span></>}
    </span>
    {answer.verification && cloud && <span className={`ra-verify ra-verify-${answer.verification.status}`} data-status={answer.verification.status} data-basis={answer.verification.basis ?? "text"}><ShieldCheck size={12} aria-hidden="true" />{VERIFICATION_TEXT(answer.verification)}</span>}
    {answer.engine_fallback && <span className="ra-engine-notice" role="note"><Info size={12} aria-hidden="true" />{answer.engine_fallback.notice || FALLBACK_NOTICE}</span>}
  </div>;
}

function answerLabel(answer: Answer): string {
  if (answer.engine === "openai" && answer.mode !== "abstained") return answer.answer_kind === "checked" ? "Checked report answer · phrased by OpenAI" : "OpenAI report analysis";
  if (answer.mode === "abstained" || answer.checked_status === "unsupported") return "Insufficient evidence";
  if (answer.checked_status === "needs_clarification") return "Clarification needed";
  if (answer.checked_status === "partial") return "Partial checked answer";
  if (answer.answer_kind === "visual") return answer.model?.startsWith("browser:") ? deviceLabel(answer.model) : "Visual reading (local model)";
  if (answer.answer_kind === "timeline") return "Video recap timeline";
  if (answer.answer_kind === "grounded") return answer.grounded?.source === "device" ? "On-device answer · checked against the report" : "Answer from the report text · checked";
  return answer.answer_kind === "checked" ? "Checked report answer" : MODE_LABELS[answer.mode];
}

/** 20261007j: the verified claim behind a concise answer, then the original passages behind "Show sources". */
export function GroundedDetails({ answer }: { answer: Pick<Answer, "grounded" | "sources_answer"> }) {
  const grounded = answer.grounded!;
  const verification = grounded.verification;
  return <div className="ra-grounded">
    <span className={`ra-verify ra-verify-${verification.status}`} data-status={verification.status}><ShieldCheck size={12} aria-hidden="true" />
      {verification.status === "verified" ? "Checked: quote and numbers found in the report" : "Partly checked against the report"}{grounded.source === "device" ? " · on this device" : " · text extraction"}</span>
    {grounded.claims.length > 0 && <ul className="ra-grounded-claims">{grounded.claims.slice(0, 3).map((claim, index) => <li key={index}><blockquote>“{claim.quote}”</blockquote>{claim.title && <p className="ra-caption">{sourceTitle(claim.title, claim.page)}</p>}</li>)}</ul>}
    {answer.sources_answer && <details className="ra-show-sources"><summary>Show sources</summary><p className="ra-answer-text">{answer.sources_answer}</p></details>}
  </div>;
}

function sourceTitle(title: string, page?: number): string {
  return page != null && !new RegExp(`\\bpage\\s+${page}\\b`, "i").test(title)
    ? `${title} · Page ${page}` : title;
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
  const response = await apiFetch(url, init);
  const data = await response.json().catch(() => { throw new Error("The assistant returned an unreadable response. Try again."); });
  if (!response.ok || data.ok === false) throw new Error(data.error || `Request failed (${response.status}). Try again.`);
  return data as T;
}

export function ReportAssistant({ active, apiBase, contextKey, onViewEvidence }: {
  active: boolean;
  apiBase: string;
  contextKey: string;
  onViewEvidence?: (eventId: string) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [model, setModel] = useState("");
  const [askMode, setMode] = useState<Mode>("sources");
  /** The mode shown and used for on-device answers; with OpenAI selected, report questions only. */
  const mode: Mode = askMode;
  const [semanticEnabled, setSemanticEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"ask" | "upload" | "remove" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [question, setQuestion] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState("");
  const [stage, setStage] = useState<Stage | null>(null);
  const stageStarted = useRef<number | null>(null);
  const [cards, setCards] = useState<{ done: number; total: number } | null>(null);
  const carded = useRef(new Set<string>());
  /** Measured on-device time per scored frame card (this browser), keyed by page hash; shown in the reader panel. */
  const cardTimings = useRef(new Map<string, { ms: number; probes: number }>());
  const [scoredFrames, setScoredFrames] = useState<ScoredFrame[]>([]);
  const [readerElapsed, setReaderElapsed] = useState(0);
  const [, setTick] = useState(0);
  const [includeVisualDescription, setIncludeVisualDescription] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [onDevice, setOnDevice] = useState(hasConsent);
  const [vlmModel, setVlmModel] = useState(preferredVlmModel);
  const [device, setDevice] = useState<DeviceState>({ phase: "off" });
  const reportEngine = useReportEngine(apiBase);
  const engine = reportEngine.engine;
  const cloudReady = reportEngine.cloud?.state !== "unavailable";
  const fileInput = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  const scope = `${apiBase}|${contextKey}|${active}|${expanded}|${refresh}`;
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const cancelOperation = useCallback(() => {
    operation.current?.abort();
    operation.current = null;
    // Invalidate even when a transport does not honor AbortSignal.
    requestId.current++;
  }, []);

  useEffect(() => {
    const invalidate = () => {
      cancelOperation();
      setRefresh(value => value + 1);
    };
    window.addEventListener("guidance-reference-updated", invalidate);
    return () => window.removeEventListener("guidance-reference-updated", invalidate);
  }, [cancelOperation]);

  useEffect(() => {
    const controller = new AbortController();
    cancelOperation();
    setSnapshot(null);
    setStatus(null);
    setTurns([]);
    setScoredFrames([]);
    setQuestion("");
    setPendingQuestion("");
    setIncludeVisualDescription(false);
    setError("");
    setNotice("");
    setBusy(null);
    setLoading(false);
    // The answer mode and "search by meaning" are the user's choices: a report refresh (new observation, reopen) keeps them.
    setModel("");
    if (!active || !expanded) return;
    setLoading(true);
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    void (async () => {
      const results = await Promise.allSettled([
        request<Snapshot>(`${apiBase}/api/assistant`, { signal: controller.signal }),
        request<ModelStatus>(`${apiBase}/api/assistant/status`, { signal: controller.signal }),
      ]);
      if (latestScope.current !== scope || (controller.signal.aborted && !timedOut)) return;
      const [reportResult, modelResult] = results;
      if (reportResult.status === "fulfilled" && Array.isArray(reportResult.value.sources) && reportResult.value.corpus_hash) {
        setSnapshot(reportResult.value);
      } else {
        setError(timedOut ? "Loading the assistant timed out. Check your backend connection and try again." : reportResult.status === "rejected" ? reportResult.reason.message : "The assistant returned an incomplete report. Refresh to try again.");
      }
      if (modelResult.status === "fulfilled") {
        setStatus(modelResult.value);
        setCloudStatus(modelResult.value.cloud);
        reportEngine.syncFromServer(modelResult.value.report_engine, modelResult.value.report_engine_saved);
        const models = modelResult.value.models ?? [];
        setModel(models.find(item => item.name === modelResult.value.default_model)?.name
          || models.find(item => item.name === modelResult.value.recommended_model)?.name || models[0]?.name || "");
      } else {
        setStatus({ ok: false, available: false, models: [], recommended_model: "", default_model: "", endpoint: "", message: "Local model status is unavailable. You can still search the report sources." });
      }
      setLoading(false);
      window.clearTimeout(timer);
    })();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      cancelOperation();
    };
  }, [active, expanded, apiBase, contextKey, refresh, scope, cancelOperation]);

  const runOperation = async (kind: "ask" | "upload" | "remove", action: (signal: AbortSignal) => Promise<Answer | Snapshot>, text?: string, fallback?: (signal: AbortSignal) => Promise<Answer>) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const sequence = ++requestId.current;
    setBusy(kind);
    setError("");
    setNotice("");
    setPendingQuestion(text || "");
    setStage({ text: kind === "ask" ? (engine === "openai" && cloudReady ? "Analysing the selected evidence with OpenAI…" : mode === "sources" ? "Finding source passages…" : "Selecting the relevant page…") : "Working…", started: Date.now() });
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, kind === "ask" ? ASK_BUDGET_MS : 120_000);
    const ticker = window.setInterval(() => setTick(value => value + 1), 1000);
    try {
      let result: Answer | Snapshot, usedFallback = false;
      try { result = await action(controller.signal); }
      catch (failure) {
        // A slow first question (server-side page indexing, a busy device) never ends in a bare timeout: show source passages.
        if (!(timedOut && kind === "ask" && fallback)) throw failure;
        setStage({ text: "The reading took too long; finding source passages instead…", started: Date.now() });
        const answer = await fallback(AbortSignal.timeout(30_000));
        result = { ...answer, warnings: [...(answer.warnings || []), "The visual reading did not finish within 3 minutes; these are source passages instead. Try the question again in a moment (page indexing continues in the background)."] };
        usedFallback = true;
      }
      if ((controller.signal.aborted && !usedFallback) || latestScope.current !== scope || requestId.current !== sequence) return;
      if (kind === "ask") {
        const answer = result as Answer;
        if (answer.corpus_hash !== snapshot?.corpus_hash) throw new Error("The report changed while answering. Refresh the assistant and ask again.");
        if (typeof answer.answer !== "string" || !Array.isArray(answer.citations)) throw new Error("The answer was incomplete. Please try again.");
        if (answer.cloud) setCloudStatus(answer.cloud);
        setTurns(previous => previous.some(turn => turn.id === sequence)
          ? previous.map(turn => turn.id === sequence ? { id: sequence, question: text!, result: answer } : turn)
          : [...previous, { id: sequence, question: text!, result: answer }]);
        setQuestion("");
      } else {
        setSnapshot(result as Snapshot);
        setTurns([]);
        setNotice(kind === "upload" ? "Document added. Your next answer will use the updated sources." : "Document removed. Conversation cleared to match the remaining sources.");
      }
    } catch (failure) {
      if (latestScope.current !== scope || requestId.current !== sequence) return;
      if (timedOut) setError(kind === "ask" ? "The assistant is still preparing this report. Try again in a moment, or use Find in report." : "This took longer than expected. Try again in a moment.");
      else if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The request failed. Please try again.");
    } finally {
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      if (latestScope.current === scope && requestId.current === sequence) {
        operation.current = null;
        setBusy(null);
        setPendingQuestion("");
        setStage(null);
      }
    }
  };

  // Lazy: the worker, transformers.js and ONNX Runtime Web load only after opt-in.
  const loadDevice = useCallback(async (modelOverride = vlmModel) => {
    setDevice(current => current.phase === "ready" ? current : { phase: "downloading", progress: 0 });
    const { checkCapability, getBrowserVlm } = await import("@/lib/browserVlm/browserVlm");
    const capability = await checkCapability();
    if ("reason" in capability) { setDevice({ phase: "unsupported", message: capability.reason }); throw new Error(capability.reason); }
    const vlm = getBrowserVlm();
    const files = new Map<string, [number, number]>();
    const dtypeArg = preferredDtype(undefined, modelOverride);
    const modelArg = modelOverride.key === VLM_MODEL.key ? undefined : modelOverride.key;
    await (modelArg ? vlm.load(progress => {
      if (progress.total) files.set(progress.file, [progress.loaded, progress.total]);
      const [loaded, total] = [...files.values()].reduce((sum, item) => [sum[0] + item[0], sum[1] + item[1]], [0, 0]);
      setDevice({ phase: "downloading", progress: total ? Math.min(99, Math.round(100 * loaded / total)) : undefined });
    }, dtypeArg, modelArg) : vlm.load(progress => {
      if (progress.total) files.set(progress.file, [progress.loaded, progress.total]);
      const [loaded, total] = [...files.values()].reduce((sum, item) => [sum[0] + item[0], sum[1] + item[1]], [0, 0]);
      setDevice({ phase: "downloading", progress: total ? Math.min(99, Math.round(100 * loaded / total)) : undefined });
    }, dtypeArg));
    setDevice({ phase: "ready" });
    return vlm;
  }, [vlmModel]);
  // Frame cards at ingest (cueveris.frame-card/1): once the on-device reader is ready, newly uploaded image pages are scored in the
  // background (one fixed probe set per page, cached on the server by page hash); questions always go first.
  useEffect(() => {
    if (!snapshot || !onDevice || device.phase !== "ready") return;
    const imageDocs = new Set(snapshot.sources.filter(source => /without machine-readable text/.test(source.provenance) && source.document_id).map(source => source.document_id!));
    // Uploaded image pages and the session's evidence frames (phase smoothing needs cards for several frames); at most 24 pages.
    // Frame refs carry no label; the gallery names them like the report does ("Evidence at 21.7s", the event source title).
    const titles = new Map(snapshot.sources.filter(source => source.id.startsWith("event:")).map(source => [source.id, source.title] as const));
    const pending = (snapshot.page_refs ?? []).filter(page => (imageDocs.has(page.document_id) || page.document_id.startsWith("event:")) && !carded.current.has(page.sha256)).slice(0, 24)
      .map(page => page.label || !titles.has(page.document_id) ? page : { ...page, label: titles.get(page.document_id) });
    if (!pending.length) return;
    let cancelled = false;
    void (async () => {
      const { getBrowserVlm } = await import("@/lib/browserVlm/browserVlm");
      const vlm = getBrowserVlm();
      let done = 0;
      setCards({ done, total: pending.length });
      for (const page of pending) {
        if (cancelled) return;
        carded.current.add(page.sha256);
        try {
          const task = await request<{ task_id: string; images: string[]; steps: VisualTaskStep[] }>(`${apiBase}/api/assistant/frame-card-task`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ corpus_hash: snapshot.corpus_hash, document_id: page.document_id, page: page.page, sha256: page.sha256 }) });
          while (operation.current && !cancelled) await new Promise(resolve => setTimeout(resolve, 400));
          if (cancelled) return;
          // v0.8: one shared image encoding for the whole probe set (measured 7-8x faster than one pass per probe, identical scores).
          const started = performance.now();
          const raws: string[] = []; let elapsed = 0;
          if (typeof vlm.scoreShared === "function") {
            const shared = await vlm.scoreShared({ system: task.steps[0].system, images: task.images, probes: task.steps.map(step => ({ id: step.id ?? step.prompt, prompt: step.prompt, candidates: step.candidates ?? {} })) });
            for (const [index] of task.steps.entries()) raws.push(JSON.stringify(shared.results[index]?.scores ?? {}));
            elapsed = shared.elapsed_ms;
          } else for (const step of task.steps) {
            if (cancelled) return;
            const scored = await vlm.score({ system: step.system, prompt: step.prompt, images: task.images, candidates: step.candidates ?? {} });
            raws.push(JSON.stringify(scored.scores)); elapsed += scored.elapsed_ms;
          }
          const timing = { ms: Math.round(performance.now() - started), probes: task.steps.length };
          cardTimings.current.set(page.sha256, timing);
          const response = await apiFetch(`${apiBase}/api/assistant/frame-card-result`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task_id: task.task_id, raws, model_id: `${vlmModel.id}@${vlmModel.revision.slice(0, 7)}`, elapsed_ms: elapsed }) });
          const result = await response.json().catch(() => null) as { ok?: boolean; card?: FrameCardView; decisions?: Record<string, CardDecision> } | null;
          if (response.ok && result?.card && !cancelled) setScoredFrames(previous => [...previous.filter(frame => frame.page.sha256 !== page.sha256), { page, card: result.card!, decisions: result.decisions, ...timing }]);
        } catch (failure) { console.error("frame card skipped", page.document_id, page.page, failure instanceof Error ? failure.message : failure); }
        done++; if (!cancelled) setCards({ done, total: pending.length });
      }
    })();
    return () => { cancelled = true; };
  }, [snapshot, onDevice, device.phase, apiBase, vlmModel]);
  const enableDevice = (enabled: boolean) => {
    setOnDevice(enabled);
    setConsent(enabled);
    if (!enabled) { void import("@/lib/browserVlm/browserVlm").then(module => module.getBrowserVlm().dispose()); setDevice({ phase: "off" }); return; }
    loadDevice().catch(failure => setDevice({ phase: "unsupported", message: failure instanceof Error ? failure.message : "On-device model unavailable" }));
  };
  const selectVlmModel = (key: string) => {
    const nextSpec = setPreferredVlmModel(key as VlmModelKey);
    setVlmModel(nextSpec);
    carded.current.clear();
    setScoredFrames([]);
    setCards(null);
    if (onDevice) {
      setDevice({ phase: "off" });
      loadDevice(nextSpec).catch(failure => setDevice({ phase: "unsupported", message: failure instanceof Error ? failure.message : "On-device model unavailable" }));
    }
  };
  const cancelDevice = () => { void import("@/lib/browserVlm/browserVlm").then(module => module.getBrowserVlm().cancel()); };
  // v0.8: a remembered consent warms the reader as soon as the assistant is open (cached model, ~2 s), so frame cards are ready
  // before the first question instead of loading lazily inside it.
  useEffect(() => {
    if (!active || !expanded || !snapshot || engine !== "device" || !onDevice || device.phase !== "off") return;
    loadDevice().catch(failure => setDevice({ phase: "unsupported", message: failure instanceof Error ? failure.message : "On-device model unavailable" }));
  }, [active, expanded, snapshot, engine, onDevice, device.phase, loadDevice]);
  useEffect(() => {
    if (device.phase !== "reading") { setReaderElapsed(0); return; }
    const started = Date.now();
    const ticker = window.setInterval(() => setReaderElapsed(Date.now() - started), 500);
    return () => window.clearInterval(ticker);
  }, [device.phase]);

  /** Server builds the task (no server model), the browser reads the pixels, the server validates. Any failure falls back to /ask. */
  const askOnDevice = async (text: string, history: unknown[], signal: AbortSignal, normal: () => Promise<Answer>, onProgress?: (result: Answer, pending: string) => void): Promise<Answer> => {
    const previewTimer = onProgress && snapshot ? window.setTimeout(() => {
      onProgress({ ok: true, answer: "Searching the report and preparing on-device reading…", mode: "local", corpus_hash: snapshot.corpus_hash, citations: [], elapsed_ms: 0, warnings: [], refining: true }, "Reading the image on this device…");
    }, 1200) : undefined;
    try {
      const task = await request<VisualTask>(`${apiBase}/api/assistant/visual-task`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: text, corpus_hash: snapshot!.corpus_hash, history, ...(status?.semantic ? { semantic: semanticEnabled && status.semantic.available } : {}) }) });
      if (task.answer?.ok) return task.answer;
      if (!task.task_id || !task.images?.length) { if (previewTimer) window.clearTimeout(previewTimer); setStage({ text: mode === "sources" ? "Finding source passages…" : "Searching the report…", started: Date.now() }); return await normal(); }
      const vlm = await loadDevice();
      const cancel = () => vlm.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      setDevice({ phase: "reading" });
      try {
        // v0.6: closed-set questions run two short steps on the same image (order-permuted check); all raw outputs go to the server.
        const steps = task.steps?.length ? task.steps : [{ system: task.system!, prompt: task.prompt!, max_new_tokens: task.max_new_tokens || 256 }];
        const raws: string[] = [];
        let elapsed = 0;
        try {
          if (steps.length > 1 && typeof vlm.scoreShared === "function" && steps.every(step => step.kind === "score" && step.candidates)) {
            // All closed-set probes share the one page image: encode it once and score every probe suffix (v0.8).
            setStage({ text: `Reading the image on this device (${steps.length} checks, one pass)…`, started: Date.now() });
            stageStarted.current = Date.now();
            const shared = await vlm.scoreShared({ system: steps[0].system, images: task.images, probes: steps.map(step => ({ id: step.id ?? step.prompt, prompt: step.prompt, candidates: step.candidates! })) });
            for (const [index] of steps.entries()) raws.push(JSON.stringify(shared.results[index]?.scores ?? {}));
            elapsed += shared.elapsed_ms;
          } else for (const [index, step] of steps.entries()) {
            setStage({ text: steps.length > 1 ? `Reading the image on this device (check ${index + 1} of ${steps.length})…` : "Reading the image on this device…", started: index === 0 ? Date.now() : (stageStarted.current ?? Date.now()) });
            if (index === 0) stageStarted.current = Date.now();
            if (step.kind === "score" && step.candidates) {
              // Likelihood-scored closed-set probe (frame-card contract): the server receives the answer log-probabilities.
              const scored = await vlm.score({ system: step.system, prompt: step.prompt, images: task.images, candidates: step.candidates });
              raws.push(JSON.stringify(scored.scores)); elapsed += scored.elapsed_ms;
            } else {
              const result = await vlm.generate({ system: step.system, prompt: step.prompt, images: task.images, max_new_tokens: step.max_new_tokens || 256 });
              raws.push(result.raw.slice(0, 8192)); elapsed += result.elapsed_ms;
            }
            signal.throwIfAborted();
          }
        }
        catch (failure) {
          // This question's on-device reading failed; the reader stays available for the next one and the server answer is shown.
          if (signal.aborted) throw failure;
          if (previewTimer) window.clearTimeout(previewTimer);
          const fallback = await normal();
          return { ...fallback, warnings: [...(fallback.warnings || []), `On-device reading failed for this question (${failure instanceof Error ? failure.message.slice(0, 160) : "model error"}); showing the server answer instead.`] };
        }
        signal.throwIfAborted();
        setStage({ text: "Checking the reading against the report…", started: Date.now() });
        const response = await apiFetch(`${apiBase}/api/assistant/visual-result`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task_id: task.task_id, raw: raws[0], ...(raws.length > 1 ? { raws } : {}), model_id: `${vlmModel.id}@${vlmModel.revision.slice(0, 7)}`, elapsed_ms: elapsed }) });
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.ok) return data as Answer;
        if (data.fallback?.ok) return data.fallback as Answer;
        return await normal();
      } finally { signal.removeEventListener("abort", cancel); setDevice(current => current.phase === "reading" ? { phase: "ready" } : current); }
    } catch (failure) {
      if (signal.aborted) throw failure;
      if (previewTimer) window.clearTimeout(previewTimer);
      console.error("on-device task failed, using the server answer", failure instanceof Error ? failure.message : failure);
      return normal();
    } finally {
      if (previewTimer) window.clearTimeout(previewTimer);
    }
  };

  const ask = (value = question) => {
    const text = value.trim();
    const cloudSelected = engine === "openai";
    // With OpenAI selected the question is always a report question; "general" stays an on-device mode.
    const mode = cloudSelected && askMode === "general" ? "sources" : askMode;
    if (!text || text.length > 2000 || !snapshot || busy || (mode === "general" && !status?.available)) return;
    setQuestion(text);
    // Source search and local selection share one report conversation, including
    // local-model fallbacks. General knowledge stays outside the report history.
    const history = turns.filter(turn => mode === "general"
      ? turn.result.mode === "general"
      : turn.result.mode === "sources" || turn.result.mode === "local")
      .slice(-6).map(turn => ({ question: turn.question, answer: turn.result.answer.slice(0, 6000), mode: turn.result.mode }));
    // 20261007j: progressive answers. The first (text-evidence) answer is shown while the full answer refines; with the browser
    // model ready, a concise answer is then checked on this device (8 s budget) and verified by the server.
    const sequence = requestId.current + 1;
    const deviceReady = onDevice && device.phase === "ready" && mode !== "general";
    const progress = (result: Answer, pending: string) => {
      if (requestId.current !== sequence || latestScope.current !== scope) return;
      setTurns(previous => previous.some(turn => turn.id === sequence)
        ? previous.map(turn => turn.id === sequence ? { ...turn, result, pending } : turn)
        : [...previous, { id: sequence, question: text, result, pending }]);
    };
    const normal = async (signal: AbortSignal, engineChoice: ReportEngine = "device"): Promise<Answer> => {
      const answer = await askProgressive<Answer>(
        () => request<Answer | JobStarted<Answer>>(`${apiBase}/api/assistant/ask`, {
          method: "POST", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: text, mode, model: model || undefined, corpus_hash: snapshot.corpus_hash, history, ...(mode !== "general" && status?.semantic ? { semantic: semanticEnabled && status.semantic.available } : {}), ...(engineChoice === "openai" ? { engine: "openai" } : {}), async: true, ...(deviceReady ? { device: true } : {}) }),
        }),
        jobId => request<JobPoll<Answer>>(`${apiBase}/api/assistant/ask-jobs/${encodeURIComponent(jobId)}`, { signal }),
        { signal, onPartial: partial => progress(partial, "Refining with meaning search…"), cancel: jobId => apiFetch(`${apiBase}/api/assistant/ask-jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }) },
      );
      if (!answer.device_task || !deviceReady || signal.aborted) return answer;
      progress(answer, "Checking a concise answer on this device…");
      setStage({ text: "Checking a concise answer on this device…", started: Date.now() });
      const { getBrowserVlm } = await import("@/lib/browserVlm/browserVlm");
      const vlm = getBrowserVlm();
      return groundOnDevice<Answer>(answer, {
        generate: task => vlm.generate(task), cancel: () => vlm.cancel(), signal, modelId: `${vlmModel.id}@${vlmModel.revision.slice(0, 7)}`,
        submit: async body => {
          const response = await apiFetch(`${apiBase}/api/assistant/answer-result`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          const data = await response.json().catch(() => ({}));
          return response.ok && data.ok && typeof data.answer === "string" ? { ...(data as Answer), device_task: null } : undefined;
        },
      });
    };
    const sources = (signal: AbortSignal) => request<Answer>(`${apiBase}/api/assistant/ask`, {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: text, mode: "sources", corpus_hash: snapshot.corpus_hash, history: history.filter(turn => turn.mode !== "general"), semantic: false }),
    });
    const onDeviceAnswer = (signal: AbortSignal) => mode === "local" && onDevice && device.phase !== "unsupported" ? askOnDevice(text, history, signal, () => normal(signal), progress) : normal(signal);
    // OpenAI selected: the server verifies the cloud answer and falls back on device by itself; when OpenAI is already known
    // to be unavailable, the on-device path runs directly (including browser visual reading) with the same notice.
    const action = !cloudSelected ? onDeviceAnswer
      : cloudReady ? (signal: AbortSignal) => normal(signal, "openai")
        : async (signal: AbortSignal) => { const answer = await onDeviceAnswer(signal); return { ...answer, engine: "device" as const, engine_fallback: { from: "openai" as const, reason: reportEngine.cloud?.reason ?? "unavailable", notice: FALLBACK_NOTICE } }; };
    void runOperation("ask", action, text, mode === "general" ? undefined : sources);
  };
  const upload = (file?: File) => {
    if (!file) return;
    if (!/\.(pdf|txt|md|png|jpe?g|webp)$/i.test(file.name)) {
      setError("Choose a PDF, TXT, Markdown, PNG, JPEG or WebP file.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) { setError("This file is larger than 12 MB. Choose a smaller document."); return; }
    const body = new FormData();
    if (includeVisualDescription) body.append("include_visual_description", "true");
    if (model) body.append("model", model);
    body.append("file", file);
    void runOperation("upload", signal => request<Snapshot>(`${apiBase}/api/assistant/documents`, { method: "POST", body, signal }));
  };
  const stop = () => {
    cancelOperation();
    setBusy(null);
    setPendingQuestion("");
    setNotice("Answer stopped. You can edit your question or try again.");
  };
  const sourceLinks = (sourceIds: string[]) => sourceIds.map(sourceId => snapshot?.sources.find(source => source.id === sourceId)).filter((source): source is Source => !!source);
  const conclusions = snapshot?.analysis?.conclusions.filter(insight => insight.kind !== "limitation" && insight.kind !== "hint") ?? [];
  const practiceHints = snapshot?.analysis?.hints ?? [];
  const answerPages = (answer: Answer) => {
    const pages: (EvidencePageRef & { related?: boolean })[] = [
      ...(answer.visual?.pages ?? []),
      ...(answer.retrieval_pages ?? []).map(page => ({ ...page, related: true })),
    ];
    for (const citation of answer.citations) {
      const source = snapshot?.sources.find(item => item.id === citation.source_id);
      if (!source?.document_id) continue;
      const page = snapshot?.page_refs?.find(item => item.document_id === source.document_id && item.page === (citation.page ?? source.page));
      if (page) pages.push(page);
    }
    return pages.filter((page, index) => pages.findIndex(item => item.document_id === page.document_id && item.page === page.page && item.sha256 === page.sha256) === index);
  };
  const pageGallery = (answer: Answer) => {
    const pages = answerPages(answer);
    return pages.length > 0 && <div className="ra-page-gallery" aria-label="Source page previews">{pages.map(page => <EvidencePagePreview key={`${page.document_id}:${page.page}:${page.sha256}`} page={page} apiBase={apiBase} corpusHash={snapshot!.corpus_hash} related={page.related} />)}</div>;
  };
  const lastRetrieval = [...turns].reverse().find(turn => turn.result.mode !== "general" && turn.result.retrieval)?.result.retrieval;
  const insightItem = (insight: PerformanceInsight) => <li key={insight.id}>
    <p>{insight.text}</p>
    {insight.evidence.length > 0 && <details className="ra-insight-evidence"><summary>View evidence</summary>
      {[...new Set(insight.evidence.map(item => item.source_id))].map(sourceId => {
        const source = snapshot?.sources.find(item => item.id === sourceId);
        return <div key={sourceId}>
          {source ? <><p className="ra-source-title">{sourceTitle(source.title, source.page)}</p><blockquote>{source.text}</blockquote><p className="ra-caption">{source.provenance}</p>
            {source.event_id && onViewEvidence && <button type="button" className="ra-text-button" onClick={() => onViewEvidence(source.event_id!)}>Open evidence record</button>}</>
            : <p className="ra-caption">The supporting source is not retained in this snapshot.</p>}
        </div>;
      })}
    </details>}
  </li>;
  const insightGroup = (title: string, items: PerformanceInsight[]) => items.length > 0 && <div className="ra-insight-group">
    <h4>{title}</h4><ul>{items.slice(0, 3).map(insightItem)}</ul>
    {items.length > 3 && <details className="ra-more-insights"><summary>{items.length - 3} more {title === "Practice focus" ? "practice suggestions" : "insights"}</summary><ul>{items.slice(3).map(insightItem)}</ul></details>}
  </div>;

  return <section className="report-assistant" data-open={expanded ? "true" : "false"} aria-labelledby={`${id}-title`} data-report-section="assistant" tabIndex={-1}>
    <div className="ra-heading">
      <span className="ra-heading-icon"><MessageSquare size={20} aria-hidden="true" /></span>
      <div><p className="report-kicker">AI report assistant</p><h3 id={`${id}-title`}>Ask your report</h3><p className="ra-caption">Ask about operation quality, what to improve, surgical exposure, or recorded evidence.</p></div>
      <button className="ra-toggle" type="button" aria-expanded={expanded} aria-controls={`${id}-panel`} onClick={() => setExpanded(value => !value)}>
        {expanded ? "Close assistant" : "Open assistant"}<ChevronDown size={16} aria-hidden="true" className={expanded ? "ra-rotated" : ""} />
      </button>
    </div>
    {expanded && active && <div id={`${id}-panel`} className="ra-panel">
      {loading && <p role="status" className="ra-loading"><Loader2 size={16} className="ra-spin" aria-hidden="true" />Reading the current report and checking local models…</p>}
      {error && <div className="ra-error" role="alert">{error}<button type="button" className="ra-text-button" disabled={!!busy || loading} onClick={() => setRefresh(value => value + 1)}>Refresh assistant</button></div>}
      {notice && <p className="ra-notice" role="status">{notice}</p>}
      {busy && busy !== "ask" && <p className="ra-loading" role="status"><Loader2 size={16} className="ra-spin" aria-hidden="true" />{busy === "upload" ? "Reading your document and updating the sources…" : "Removing the document from this conversation…"}</p>}
      {snapshot && <>
        <div className="ra-composer-shell">
          {engine === "device" && <>
            <fieldset className="ra-modes" disabled={!!busy}><legend>Answer mode</legend>{MODES.map(item => <label key={item.value} className={mode === item.value ? "ra-mode-selected" : ""}><input type="radio" name={`${id}-mode`} value={item.value} checked={mode === item.value} onChange={() => setMode(item.value)} /><span>{item.label}</span></label>)}</fieldset>
            <p className="ra-mode-description" id={`${id}-mode-description`}>{MODES.find(item => item.value === mode)?.description}</p>
          </>}
          {engine === "openai" && <p className="ra-mode-description" id={`${id}-mode-description`}>OpenAI answers from a numbered evidence pack of this report. The server checks every cited passage, quote and number before showing the answer; checked session records always win.</p>}
          {engine === "device" && mode !== "local" && onDevice && <p className="ra-caption ra-reader-hint">Frame and page questions are read on this device in “Search with local AI”.</p>}
          {engine === "device" && (mode !== "sources" || includeVisualDescription) && !(onDevice && (device.phase === "ready" || device.phase === "reading") && !status?.models.length)
            // With no installed local model, the on-device reader panel already says how "Search with local AI" answers.
            && !(mode === "local" && !includeVisualDescription && !status?.models.length && device.phase !== "unsupported") && <div className="ra-model-choice">{status?.models.length ? <><label htmlFor={`${id}-model`}>Local model</label><select id={`${id}-model`} value={model} disabled={!!busy} onChange={event => setModel(event.target.value)}>{status.models.map(item => <option key={item.name} value={item.name}>{item.name}{item.vision ? " · vision" : ""}</option>)}</select><p className="ra-caption">Also used when an uploaded document needs image interpretation.</p></> : <p className="ra-caption">{includeVisualDescription ? "Connect an installed vision model to analyze charts and images." : mode === "general" ? "Connect an installed local model to ask general questions." : "No local model is connected. Answers will fall back to exact report sources."}</p>}</div>}

          <form className="ra-compose" onSubmit={event => { event.preventDefault(); ask(); }}>
            <label htmlFor={`${id}-question`}>{mode === "general" ? "Ask a general question" : "Ask about your report"}</label>
            <textarea id={`${id}-question`} rows={3} maxLength={2000} value={question} disabled={!!busy} aria-describedby={`${id}-mode-description`} placeholder={mode === "general" ? "What would you like to understand?" : "Ask how the operation went, what to improve, how surgical exposure looks, or which criteria are confirmed…"} onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); ask(); } }} />
            <div className="ra-compose-footer"><span>{question.length}/2000 · Ctrl/⌘ + Enter to send</span>{busy === "ask" ? <button type="button" className="ra-button" onClick={stop}><Square size={13} aria-hidden="true" />Stop answer</button> : <button type="submit" className="ra-button ra-send" disabled={!!busy || !question.trim() || (mode === "general" && !status?.available)}>Ask<ArrowUp size={16} aria-hidden="true" /></button>}</div>
          </form>

          {turns.length === 0 && !busy && <div className="ra-prompts" aria-label="Suggested report questions">{["How was my operation and what should I improve?", "How is the surgical exposure in this frame?", "What have I achieved?", "What still needs review?", "Summarize the evidence."].map(prompt => <button type="button" key={prompt} disabled={mode === "general" && !status?.available} onClick={() => ask(prompt)}>{prompt}</button>)}</div>}
        </div>

        {pendingQuestion && !turns.some(turn => turn.id === requestId.current && turn.pending) && <div className="ra-pending" role="status"><p>{pendingQuestion}</p><span><Loader2 size={14} className="ra-spin" aria-hidden="true" />{stage?.text ?? (mode === "sources" ? "Finding source passages…" : "Waiting for the local model…")}{stage && Date.now() - stage.started > 4000 && <span className="ra-elapsed">{Math.round((Date.now() - stage.started) / 1000)} s</span>}</span>
          {stage && Date.now() - stage.started > 15_000 && <span className="ra-caption">First questions on new uploads can take up to a minute while the server indexes page images; later questions reuse the index.</span>}</div>}

        {turns.length > 0 && <div className="ra-conversation" aria-label="Report assistant conversation" aria-live="polite" aria-relevant="additions">{turns.map(turn => <article key={turn.id} className="ra-turn"><div className="ra-question"><span>You</span><p>{turn.question}</p></div><div className="ra-answer"><p className="ra-answer-label">{answerLabel(turn.result)}{turn.result.model && turn.result.engine !== "openai" && !turn.result.model.startsWith("browser:") && <span>{turn.result.model}</span>}</p><EngineBadge answer={{ ...turn.result, model: turn.result.model ?? turn.result.visual?.model }} />{turn.result.retrieval && turn.result.mode !== "general" && <RetrievalNote retrieval={turn.result.retrieval} />}{!!turn.result.retrieval_pages?.length && turn.result.answer_kind !== "visual" && pageGallery(turn.result)}{turn.pending && <p className="ra-refining" role="status"><Loader2 size={12} className="ra-spin" aria-hidden="true" />{turn.pending}</p>}<p className={`ra-answer-text${turn.result.answer_kind === "grounded" ? " ra-answer-concise" : ""}`}>{turn.result.answer}</p>{turn.result.answer_kind === "grounded" && turn.result.grounded && <GroundedDetails answer={turn.result} />}
          {turn.result.visual?.confidence && <p className="ra-caption ra-confidence" data-confidence={turn.result.visual.confidence}><span className={`ra-tag ra-tag-confidence-${turn.result.visual.confidence}`}>{CONFIDENCE_TEXT[turn.result.visual.confidence]}</span> {turn.result.visual.check ? `${turn.result.visual.check.method === "closed-set" ? "Checked on device" : turn.result.visual.check.method === "overlay" ? "Checked against the text printed on the image" : `Checked by ${turn.result.visual.check.method}`}: ${turn.result.visual.check.detail}.` : ""}</p>}
          {turn.result.answer_kind === "visual" && turn.result.visual && <p className="ra-caption" data-corroboration={turn.result.visual.corroboration}><span className={`ra-tag${turn.result.visual.corroboration === "ocr-corroborated" ? " ra-tag-confirmed" : ""}`}>{turn.result.visual.corroboration}</span> {CORROBORATION_TEXT[turn.result.visual.corroboration] ?? ""}{turn.result.visual.pages.length > 0 && ` Read from: ${turn.result.visual.pages.map(page => page.label || `${page.document_id} · page ${page.page}`).join("; ")}.`}</p>}
          {turn.result.citations.length > 0 && <details className="ra-citations"><summary>{turn.result.citations.length} {turn.result.citations.length === 1 ? "source" : "sources"} · inspect exact quotes</summary><ol>{turn.result.citations.map((citation, index) => <li key={`${citation.source_id}-${index}`}><p className="ra-source-title">[{index + 1}] {sourceTitle(citation.title, citation.page)}</p><blockquote>{citation.quote}</blockquote><p className="ra-caption">{citation.provenance} · {citation.source_id}</p>{onViewEvidence && snapshot.sources.find(source => source.id === citation.source_id)?.event_id && <button type="button" className="ra-text-button" onClick={() => onViewEvidence(snapshot.sources.find(source => source.id === citation.source_id)!.event_id!)}>Open evidence record</button>}</li>)}</ol></details>}
          {(!turn.result.retrieval_pages?.length || turn.result.answer_kind === "visual") && pageGallery(turn.result)}
          {turn.result.warnings?.filter(warning => !(turn.result.engine_fallback && warning === FALLBACK_NOTICE))
            // The corroboration line above already says "verify against the original image"; repeated hedges are dropped.
            .filter(warning => !(turn.result.answer_kind === "visual" && turn.result.visual && /verify against the (?:original )?image\.?$/iu.test(warning)))
            .map((warning, index) => <p className="ra-document-warning" key={index}>{warning}</p>)}{turn.result.follow_up && <p className="ra-caption">{turn.result.follow_up}</p>}
        </div></article>)}</div>}

        <div className="ra-overview">
          <div><h4>Achievements in this report</h4><p className="ra-caption">Confirmations, observations and uploaded claims keep their original provenance.</p></div>
          <dl className="ra-counts"><div><dt>Confirmed records</dt><dd>{snapshot.summary.confirmed}</dd></div><div><dt>Recorded observations</dt><dd>{snapshot.summary.observations}</dd></div><div><dt>Unresolved items</dt><dd>{snapshot.summary.unresolved}</dd></div></dl>
          {snapshot.achievements.length ? <details className="ra-achievements"><summary>Inspect {snapshot.achievements.length} extracted {snapshot.achievements.length === 1 ? "achievement" : "achievements"}</summary><ul>{snapshot.achievements.map(achievement => <li key={achievement.id}>
            <div className="ra-record-heading"><strong>{achievement.title}</strong><span className={`ra-tag ra-tag-${achievement.status}`}>{achievement.status === "confirmed" ? "Confirmed record" : achievement.status === "reported" ? "Reported in document" : "Recorded observation"}</span></div>
            <p>{achievement.detail}</p><p className="ra-caption">{achievement.provenance}</p>
            {!!achievement.source_ids.length && <details className="ra-source-detail"><summary>View supporting sources</summary>{sourceLinks(achievement.source_ids).map(source => <div key={source.id}><p className="ra-source-title">{sourceTitle(source.title, source.page)}</p><blockquote>{source.text}</blockquote><p className="ra-caption">{source.provenance}</p>{source.event_id && onViewEvidence && <button type="button" className="ra-text-button" onClick={() => onViewEvidence(source.event_id!)}>Open evidence record</button>}</div>)}</details>}
          </li>)}</ul></details> : <p className="ra-empty">No supported achievements have been extracted yet. Add a report or collect confirmed workflow records to begin.</p>}
          {!!snapshot.limitations.length && <details className="ra-limitations"><summary>Scope and limitations</summary><ul>{snapshot.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul></details>}
        </div>

        {(conclusions.length > 0 || practiceHints.length > 0) && <div className="ra-analysis" aria-label="Checked performance insights">
          {insightGroup("Performance insights", conclusions)}
          {insightGroup("Practice focus", practiceHints)}
        </div>}

        <div className="ra-tools-grid">
          <EngineToggle value={engine} onChange={reportEngine.setEngine} disabled={!!busy} onRetry={() => void reportEngine.retry()}
            states={{ device: engineStateOf("device", null, loading || device.phase === "downloading"), openai: engineStateOf("openai", reportEngine.cloud, loading || !status) }} />
          {engine === "device" && <>
            <OnDeviceReaderPanel phase={device.phase} progress={device.progress} message={device.message} enabled={onDevice} busy={!!busy} downloadMB={preferredDownloadMB(undefined, vlmModel)} modelLabel={vlmModel.label} license={vlmModel.license}
              modelKey={vlmModel.key} models={VLM_MODELS.map(item => ({ key: item.key, label: item.label, downloadMB: preferredDownloadMB(undefined, item) }))} onSelectModel={selectVlmModel}
              cards={cards ? { ...cards, avgMs: scoredFrames.length ? Math.round(scoredFrames.reduce((sum, frame) => sum + frame.ms, 0) / scoredFrames.length) : undefined } : null} onEnable={enableDevice} onCancel={cancelDevice} elapsedMs={readerElapsed} />
            {snapshot && <FrameCardGallery frames={scoredFrames} apiBase={apiBase} corpusHash={snapshot.corpus_hash} />}
            {(status?.available || status?.models?.length || !status) && <div className="ra-model-status"><Cpu size={16} aria-hidden="true" /><p>{status?.message || "Checking your local model connection…"}</p><button type="button" className="ra-icon-button" disabled={!!busy} aria-label="Refresh local model status and report" onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} aria-hidden="true" /></button></div>}
          </>}
          {mode !== "general" && status?.semantic && <ReportSearchControls status={status.semantic} enabled={semanticEnabled} busy={!!busy} searching={busy === "ask"} lastRetrieval={lastRetrieval} onChange={setSemanticEnabled} />}
          <div className="ra-documents">
            <div className="ra-row"><div><h4>Sources for this conversation</h4><p className="ra-caption">{snapshot.sources.length} passages · Current report{snapshot.documents.length ? ` + ${snapshot.documents.length} uploaded ${snapshot.documents.length === 1 ? "document" : "documents"}` : ""}</p></div><button type="button" className="ra-button" disabled={!!busy} onClick={() => fileInput.current?.click()}><FilePlus2 size={16} aria-hidden="true" />{busy === "upload" ? "Reading file…" : "Add document"}</button></div>
            <input ref={fileInput} type="file" aria-label="Add a report document" className="ra-file-input" accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp" disabled={!!busy} onChange={event => { upload(event.target.files?.[0]); event.target.value = ""; }} />
            <p className="ra-caption">PDF, TXT, Markdown or images · Up to 12 MB · Text in images and scanned PDFs is read with OCR.</p>
            <label className="ra-visual-option"><input type="checkbox" checked={includeVisualDescription} disabled={!!busy} onChange={event => setIncludeVisualDescription(event.target.checked)} aria-describedby={`${id}-visual-hint`} /><span>Analyze charts and images</span></label>
            <p className="ra-caption" id={`${id}-visual-hint`}>Adds visual descriptions alongside extracted text. Uses a local model and may take longer.</p>
            {!!snapshot.documents.length && <ul className="ra-document-list">{snapshot.documents.map(document => <li key={document.id}><BookOpen size={16} aria-hidden="true" /><div><strong>{document.name}</strong><p className="ra-caption">{document.pages} {document.pages === 1 ? "page" : "pages"} · {document.chunks} passages · {document.method}</p>{document.warnings?.map((warning, index) => <p className="ra-document-warning" key={index}>{warning}</p>)}</div><button type="button" className="ra-icon-button" aria-label={`Remove ${document.name}`} disabled={!!busy} onClick={() => void runOperation("remove", signal => request<Snapshot>(`${apiBase}/api/assistant/documents/${encodeURIComponent(document.id)}`, { method: "DELETE", signal }))}><Trash2 size={16} aria-hidden="true" /></button></li>)}</ul>}
          </div>
        </div>
        <p className="ra-footer">{engine === "openai" ? "OpenAI receives only the selected evidence passages (and page images for visual questions). Source quotes let you check each answer. Changing the report clears this conversation." : "Uses your connected backend and its local model. Source quotes let you check each answer. Changing the report clears this conversation."}</p>
      </>}
    </div>}
  </section>;
}
