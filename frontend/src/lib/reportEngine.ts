import { useCallback, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api";

/** Report-analysis engine: Cueveris on-device (default) or OpenAI (cloud). Shared by the report assistant and the debrief. */
export type ReportEngine = "device" | "openai";
export type EngineState = "ready" | "loading" | "unavailable";
export interface CloudStatus {
  engine: "openai"; model: string; configured: boolean; state: "ready" | "unavailable";
  reason?: string; retry_in_s?: number; message: string;
}
export interface CloudVerification {
  status: "verified" | "partly_verified" | "not_verified"; passages: number;
  claims_total: number; claims_verified: number; dropped: { text: string; reason: string }[];
  unsupported_numbers: string[]; confidence: "high" | "medium" | "low"; prose: "model" | "claims" | "checked";
  /** 20261007l: page images sent to OpenAI, claims read from them without text verification, and those whose numbers matched OCR text. */
  images?: number; image_claims?: number; ocr_checked?: number; basis?: "text" | "page_image" | "mixed";
}
/** 20261007l: label for answers read from an attached page image that no machine-readable page text could confirm. */
export const IMAGE_READ_TEXT = "Read from the page image (not text-verified)";
/** Badge text for a verified cloud answer: text verification first, page-image readings named as such. */
export function verificationText(v: CloudVerification): string {
  const passages = `${v.passages} ${v.passages === 1 ? "passage" : "passages"}`;
  if (v.status !== "not_verified" && v.basis === "page_image") return IMAGE_READ_TEXT;
  if (v.status !== "not_verified" && v.basis === "mixed") return `Partly verified · ${passages} · ${v.image_claims ?? 1} read from the page image (not text-verified)`;
  return v.status === "verified" ? `Verified against ${passages}` : v.status === "partly_verified" ? `Partly verified · ${passages}` : "Not verified";
}
export interface EngineFallback { from: "openai"; reason: string; notice: string }
export const CLOUD_UNAVAILABLE = "Cloud analysis unavailable — credits or connection";
export const FALLBACK_NOTICE = "OpenAI unavailable — answered on device.";
export const PRIVACY_NOTE = "Selected report text and page images are sent to OpenAI.";

const KEY = "cueveris.report-engine";
const isEngine = (value: unknown): value is ReportEngine => value === "device" || value === "openai";
function readLocal(): ReportEngine {
  try { const value = window.localStorage.getItem(KEY); return isEngine(value) ? value : "device"; } catch { return "device"; }
}
let state: { engine: ReportEngine; cloud: CloudStatus | null } = { engine: readLocal(), cloud: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const isCloudStatus = (value: unknown): value is CloudStatus => !!value && typeof value === "object" && (value as CloudStatus).engine === "openai" && ((value as CloudStatus).state === "ready" || (value as CloudStatus).state === "unavailable");

export function setLocalEngine(engine: ReportEngine) {
  if (!isEngine(engine)) return;
  try { window.localStorage.setItem(KEY, engine); } catch { /* private mode: session-only choice */ }
  if (state.engine !== engine) { state = { ...state, engine }; emit(); }
}
export function setCloudStatus(cloud: unknown) {
  if (!isCloudStatus(cloud)) return;
  state = { ...state, cloud };
  emit();
}
/** Tests only: reset the module store. */
export function resetReportEngineStore() { state = { engine: readLocal(), cloud: null }; emit(); }
export const engineStateOf = (engine: ReportEngine, cloud: CloudStatus | null, loading: boolean): EngineState =>
  engine === "device" ? (loading ? "loading" : "ready") : cloud ? (cloud.state === "ready" ? "ready" : "unavailable") : loading ? "loading" : "ready";

/**
 * The selected engine (localStorage for this browser, mirrored to the session on the server via /api/preferences/report-engine)
 * and the last known OpenAI availability (from /api/assistant/status, an answer, or a manual retry). No fetch on mount.
 */
export function useReportEngine(apiBase: string) {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  const save = useCallback((engine: ReportEngine) => {
    void apiFetch(`${apiBase}/api/preferences/report-engine`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ report_engine: engine }) }).catch(() => undefined);
  }, [apiBase]);
  const setEngine = useCallback((engine: ReportEngine) => { setLocalEngine(engine); save(engine); }, [save]);
  /** Adopt the session's saved engine, or push this browser's choice to a new session. */
  const syncFromServer = useCallback((saved: unknown, savedFlag: unknown) => {
    if (savedFlag === true && isEngine(saved)) setLocalEngine(saved);
    else if (state.engine !== "device") save(state.engine);
  }, [save]);
  const refreshCloud = useCallback(async (signal?: AbortSignal) => {
    try { const response = await apiFetch(`${apiBase}/api/assistant/cloud`, { signal }); const body = await response.json(); setCloudStatus(body?.cloud); } catch { /* status stays unknown */ }
  }, [apiBase]);
  const retry = useCallback(async () => {
    try { const response = await apiFetch(`${apiBase}/api/assistant/cloud/retry`, { method: "POST" }); const body = await response.json(); setCloudStatus(body?.cloud); } catch { /* unchanged */ }
  }, [apiBase]);
  return { engine: snapshot.engine, cloud: snapshot.cloud, setEngine, syncFromServer, refreshCloud, retry };
}
