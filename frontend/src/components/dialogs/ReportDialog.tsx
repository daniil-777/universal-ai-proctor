import { apiFetch, mediaUrl } from "@/lib/api";
// Source-scoped review, explicit confirmation origins, retained evidence and exports.
// The optional debrief summarizes recorded data; it does not perform new AI analysis.
// The report assistant provides separate, explicitly selected source/local-model modes.
// Session-wide chat/telemetry remain separately labeled in the detailed print view.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useApp } from "@/lib/store";
import type { GuardianEntry } from "@/lib/store";
import {
  ReportOverview,
  type ReportSection,
} from "@/components/report/ReportOverview";
import "@/components/report/report.css";
import { ReportTimeline } from "@/components/report/ReportTimeline";
import { completedConversation, currentReportReference, formatReportTime, reportEventTime, reportReferences } from "@/lib/reportInsights";
import { ReportEvidence } from "@/components/report/ReportEvidence";
import { ReportScope } from "@/components/report/ReportScope";
import { ReportReviewQueue } from "@/components/report/ReportReviewQueue";
import { ReportGuardianLibrary } from "@/components/report/ReportGuardianLibrary";
import { EngineBadge, ReportAssistant } from "@/components/report/ReportAssistant";
import { EngineToggle } from "@/components/report/EngineToggle";
import { engineStateOf, useReportEngine, type CloudVerification, type EngineFallback, type ReportEngine } from "@/lib/reportEngine";
import { guardianFindings } from "@/lib/guardianFindings";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Download,
  Share2,
  Loader2,
  MessageSquare,
  Printer,
  RefreshCw,
  ShieldAlert,
  Video,
  ChevronDown,
  Activity,
} from "lucide-react";
import { toast } from "sonner";
import {
  canShareReport,
  isPdfReport,
  downloadReport,
  reportFilename,
  shareReport,
} from "@/lib/reportShare";

interface RecordedDebrief {
  overall: string;
  to_improve: string[];
  done_properly: string[];
  qa_summary: string;
  /** v0.7: engine that wrote the debrief, its verification and any fallback (recorded summary). */
  engine?: ReportEngine;
  model?: string;
  verification?: CloudVerification;
  engine_fallback?: EngineFallback;
  warnings?: string[];
}

const fmtClock = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour12: false });
const fmtVideo = formatReportTime;

/** Normalized polyline points for a minimal sparkline (single series, 2px line). */
function sparkPoints(trend: number[], w = 120, h = 26, pad = 2): string {
  if (trend.length < 2) return "";
  const min = Math.min(...trend);
  const max = Math.max(...trend);
  const span = max - min || 1;
  return trend
    .map((v, i) => {
      const x = pad + (i / (trend.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Section header in the Apple grouped-list idiom: tinted icon tile, title, one-line description, optional trailing action. */
const SectionTitle = ({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) => (
  <div className="report-section-title">
    <div>
      <span className="report-section-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </div>
    </div>
    {action}
  </div>
);

export function ReportDialog({
  children,
  controlledOpen,
  onOpenChange,
}: {
  children: React.ReactNode;
  controlledOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const a = useApp();
  const review = a.review?.source_id === a.sourceId ? a.review : null;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (value: boolean) => {
    setInternalOpen(value);
    onOpenChange?.(value);
  };
  const [showResolved, setShowResolved] = useState(false);
  const [showClips, setShowClips] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<ReportSection>("assistant");
  const manualNavUntil = useRef(0);
  const [requestedEvent, setRequestedEvent] = useState<{ id: string; request: number; sourceId: string }>();
  const references = useMemo(() => reportReferences(review), [review]);
  const navigate = (section: ReportSection) => {
    manualNavUntil.current = Date.now() + 1500;
    setActiveSection(section);
    const container = body.current;
    const target = container?.querySelector<HTMLElement>(
      `[data-report-section="${section}"]`,
    );
    if (container && target) container.scrollTo({
      top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    target?.focus({ preventScroll: true });
  };
  const viewEvidence = (id: string) => {
    if (!references.has(id)) return;
    setRequestedEvent(previous => ({ id, request: (previous?.request ?? 0) + 1, sourceId: a.sourceId }));
    navigate("evidence");
  };
  const viewStep = (id: string) => {
    const container = body.current;
    const target = [...(container?.querySelectorAll<HTMLDetailsElement>("[data-report-step]") ?? [])]
      .find(element => element.dataset.reportStep === id);
    if (!target || !container) return;
    manualNavUntil.current = Date.now() + 1500;
    setActiveSection("workflow");
    target.open = true;
    container.scrollTo({ top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12, behavior: "instant" });
    target.focus({ preventScroll: true });
  };
  useEffect(() => {
    const root = body.current;
    if (!open || !root || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<Element, IntersectionObserverEntry>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.set(entry.target, entry);
        else visible.delete(entry.target);
      }
      if (Date.now() < manualNavUntil.current) return;
      const first = [...visible.values()].sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (first) setActiveSection((first.target as HTMLElement).dataset.reportSection as ReportSection);
    }, { root, rootMargin: "0px 0px -65% 0px", threshold: 0 });
    root.querySelectorAll("[data-report-section]").forEach(section => observer.observe(section));
    return () => observer.disconnect();
  }, [open]);
  const [ai, setAi] = useState<RecordedDebrief | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const reportEngine = useReportEngine(a.apiBase);
  const { engine: debriefEngine, cloud: debriefCloud, refreshCloud } = reportEngine;
  // OpenAI availability is fetched only when the cloud engine is selected (never a provider call).
  useEffect(() => {
    if (!open || debriefEngine !== "openai" || debriefCloud) return;
    const controller = new AbortController();
    void refreshCloud(controller.signal);
    return () => controller.abort();
  }, [open, debriefEngine, debriefCloud, refreshCloud]);
  const [aiError, setAiError] = useState("");
  const [prepared, setPrepared] = useState<{
    file: File;
    version: number;
  } | null>(null);
  const [exportBusy, setExportBusy] = useState<"pdf" | "html" | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [printError, setPrintError] = useState("");
  const context = `${a.apiBase}|${a.sourceId}|${a.referenceName}|${a.review?.reference_key ?? ""}|${a.revision}|${a.preferencesRevision}`;
  const latestContext = useRef(context);
  latestContext.current = context;
  const summaryController = useRef<AbortController | null>(null);
  const exportController = useRef<AbortController | null>(null);

  useEffect(() => {
    setAi(null);
    setAiBusy(false);
    setAiError("");
    setPrepared(null);
    setExportBusy(null);
    setExportError("");
    setExportNotice("");
    setShareBusy(false);
    setPrintError("");
    setShowResolved(false);
    setShowClips(false);
    setRequestedEvent(undefined);
    return () => {
      summaryController.current?.abort();
      exportController.current?.abort();
    };
  }, [context]);

  useEffect(() => {
    const invalidate = () => {
      summaryController.current?.abort();
      exportController.current?.abort();
      setAi(null);
      setAiBusy(false);
      setAiError("");
      setPrepared(null);
      setExportBusy(null);
      setExportNotice("");
    };
    window.addEventListener("guidance-reference-updated", invalidate);
    return () =>
      window.removeEventListener("guidance-reference-updated", invalidate);
  }, []);

  const currentGuardian = useMemo(
    () => a.guardianLog.filter((e) => e.sourceId === a.sourceId),
    [a.guardianLog, a.sourceId],
  );

  // ── Session data ────────────────────────────────────────────────────────────
  const alerts = useMemo(
    () => currentGuardian.filter((e) => e.status === "alert"),
    [currentGuardian],
  );
  const watches = useMemo(
    () => currentGuardian.filter((e) => e.status === "watch"),
    [currentGuardian],
  );

  const qaPairs = useMemo(() => completedConversation(a.chat), [a.chat]);

  const serverSideVideo = a.sourceKind === "video" && a.serverVideoReady;
  const clipEntries = useMemo(
    () =>
      alerts
        .filter(
          (e) =>
            e.sourceId === a.sourceId &&
            e.sourceKind === "video" &&
            typeof e.videoS === "number" &&
            e.videoS! >= 0,
        )
        .slice(-8),
    [alerts, a.sourceId],
  );
  const clipUrl = (e: GuardianEntry) => {
    const start = Math.max(0, (e.videoS ?? 0) - 6);
    const end = (e.videoS ?? 0) + 2;
    return mediaUrl(
      a.apiBase,
      `/api/video/clip?start_s=${start.toFixed(1)}&end_s=${end.toFixed(1)}&source_id=${encodeURIComponent(a.sourceId)}`,
    );
  };

  // ── Recorded debrief (no new model call) ────────────────────────────────────
  const genSummary = async () => {
    summaryController.current?.abort();
    const controller = new AbortController();
    summaryController.current = controller;
    const owner = context;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30_000);
    setAiBusy(true);
    setAiError("");
    try {
      const res = await apiFetch(`${a.apiBase}/api/report/summary`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          case_name: a.caseName,
          guardian: currentGuardian.map((e) => ({
            ts: e.ts,
            status: e.status,
            text: e.text,
          })),
          qa: qaPairs.map((p) => ({ q: p.q, a: p.a })),
          ...(debriefEngine === "openai" ? { engine: "openai" } : {}),
        }),
      });
      const j = await res.json();
      if (controller.signal.aborted || latestContext.current !== owner) return;
      if (!res.ok || !j.ok)
        throw new Error(j.detail ?? j.error ?? "summary failed");
      if (
        typeof j.overall !== "string" ||
        typeof j.qa_summary !== "string" ||
        !Array.isArray(j.to_improve) ||
        !Array.isArray(j.done_properly) ||
        ![...j.to_improve, ...j.done_properly].every(
          (item) => typeof item === "string",
        )
      )
        throw new Error(
          "The server returned an invalid recorded debrief. Try again.",
        );
      setAi({
        overall: j.overall,
        to_improve: j.to_improve,
        done_properly: j.done_properly,
        qa_summary: j.qa_summary,
        engine: j.engine === "openai" ? "openai" : "device",
        model: typeof j.model === "string" ? j.model : undefined,
        verification: j.verification,
        engine_fallback: j.engine_fallback,
        warnings: Array.isArray(j.warnings) ? j.warnings.filter((w: unknown) => typeof w === "string") : [],
      });
    } catch (err) {
      if (
        latestContext.current === owner &&
        (!controller.signal.aborted || timedOut)
      ) {
        setAiError(
          timedOut
            ? "Debrief preparation timed out. Try again, or export the recorded report without a debrief."
            : `Debrief could not be prepared: ${(err as Error).message}`,
        );
      }
    } finally {
      clearTimeout(timer);
      if (
        summaryController.current === controller &&
        latestContext.current === owner
      )
        setAiBusy(false);
    }
  };

  useEffect(() => {
    if (!open) {
      summaryController.current?.abort();
      exportController.current?.abort();
      setAiBusy(false);
      setExportBusy(null);
      setShowClips(false);
    }
  }, [open]);

  const prepareReport = async (format: "pdf" | "html") => {
    if (!review || review.source_id !== a.sourceId || !a.sourceReady) {
      setExportError("Wait for the current source review to load.");
      return;
    }
    exportController.current?.abort();
    const controller = new AbortController();
    exportController.current = controller;
    const owner = context;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30_000);
    setExportBusy(format);
    setExportError("");
    setExportNotice("");
    try {
      const query = new URLSearchParams({
        source_id: a.sourceId,
        reference_key: review.reference_key,
        review_version: String(review.review_version),
        revision: String(a.revision),
        preferences_revision: String(a.preferencesRevision),
      });
      let response = await apiFetch(
        `${a.apiBase}/api/review/report.${format}?${query}`,
        { signal: controller.signal },
      );
      if (
        response.status === 409 &&
        !controller.signal.aborted &&
        latestContext.current === owner
      ) {
        response = await apiFetch(
          `${a.apiBase}/api/review/report.${format}`,
          { signal: controller.signal },
        );
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(
          body.error || `Report preparation failed (${response.status})`,
        );
      }
      const expectedType = format === "pdf" ? "application/pdf" : "text/html";
      if (!response.headers.get("Content-Type")?.toLowerCase().startsWith(expectedType))
        throw new Error("The server returned an unexpected report format. Try again or use Offline HTML.");
      const blob = await response.blob();
      if (controller.signal.aborted || latestContext.current !== owner) return;
      if (!blob.size || blob.size > 30 * 1024 * 1024)
        throw new Error(
          "The report is empty or exceeds the download size limit.",
        );
      if (format === "pdf" && !await isPdfReport(blob))
        throw new Error("The server returned an invalid PDF. Use Offline HTML or try again.");
      if (controller.signal.aborted || latestContext.current !== owner) return;
      const file = new File([blob], reportFilename(a.caseName, format), {
        type: format === "pdf" ? "application/pdf" : "text/html",
      });
      if (format === "pdf") {
        setPrepared({ file, version: review.review_version });
        toast.success("PDF ready to download or share.");
      } else {
        downloadReport(file);
        setExportNotice("Offline HTML report downloaded.");
      }
    } catch (error) {
      if (
        latestContext.current === owner &&
        (!controller.signal.aborted || timedOut)
      ) {
        setExportError(
          timedOut
            ? "Report preparation timed out. Try again or download the offline HTML report."
            : (error as Error).message,
        );
        void a.refreshReview();
      }
    } finally {
      clearTimeout(timer);
      if (
        exportController.current === controller &&
        latestContext.current === owner
      )
        setExportBusy(null);
    }
  };

  const sharePrepared = async () => {
    if (!prepared) return;
    const owner = context;
    setShareBusy(true);
    setExportNotice("");
    setExportError("");
    try {
      const outcome = await shareReport(prepared.file);
      if (latestContext.current !== owner) return;
      if (outcome === "downloaded")
        setExportNotice("PDF downloaded. Attach it in your messaging app.");
      else if (outcome === "shared")
        setExportNotice("Report handed to your device’s share menu.");
    } catch (error) {
      if (latestContext.current === owner)
        setExportError(
          `Sharing failed: ${(error as Error).message}. You can download the PDF instead.`,
        );
    } finally {
      if (latestContext.current === owner) setShareBusy(false);
    }
  };

  // ── Printable version (standalone light-theme document) ─────────────────────
  const openPrintable = () => {
    setPrintError("");
    const w = window.open("", "_blank", "width=900,height=1000");
    if (!w) {
      setPrintError(
        "Print window was blocked. Allow popups for this site, or use PDF or Offline HTML.",
      );
      return;
    }
    w.document.write(buildPrintableHtml());
    w.opener = null;
    w.document.close();
  };

  const buildPrintableHtml = (): string => {
    const li = (items: string[]) =>
      items.map((x) => `<li>${escapeHtml(x)}</li>`).join("");
    const metricCards = (a.liveMetrics ?? [])
      .map(
        (m) => `
      <div class="tile">
        <div class="tlabel">${escapeHtml(m.label)}</div>
        <div class="tvalue">${escapeHtml(String(m.value))}${m.unit ? `<span class="tunit"> ${escapeHtml(m.unit)}</span>` : ""}</div>
        ${
          m.trend && m.trend.length > 1
            ? `<svg width="120" height="26" viewBox="0 0 120 26"><polyline points="${sparkPoints(m.trend)}" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`
            : ""
        }
      </div>`,
      )
      .join("");
    const alertRows = alerts
      .map(
        (e) => `
      <tr><td class="mono">${fmtClock(e.ts)}</td><td class="mono">${typeof e.videoS === "number" ? fmtVideo(e.videoS) : "—"}</td><td>${escapeHtml(e.text)}</td></tr>`,
      )
      .join("");
    const qaHtml = qaPairs
      .map(
        (p) => `
      <div class="qa"><div class="q"><span class="mono">${fmtClock(p.ts)}</span> Q: ${escapeHtml(p.q)}</div><div class="ans">${escapeHtml(p.a)}</div></div>`,
      )
      .join("");
    const clipsHtml =
      serverSideVideo && clipEntries.length
        ? clipEntries
            .map(
              (e) => `
        <figure class="clip">
          <video controls preload="none" src="${clipUrl(e)}"></video>
          <figcaption><span class="mono">video ${typeof e.videoS === "number" ? fmtVideo(e.videoS) : "—"}</span> — ${escapeHtml(e.text)}</figcaption>
        </figure>`,
            )
            .join("")
        : `<p class="muted">${alerts.length ? "Video shorts require an uploaded video on the backend." : "No alerts were recorded — no clips."}</p>`;
    const evidenceHtml = [...references.values()].map(({ event, label }) => {
      const steps = review && currentReportReference(event, review)
        ? event.step_ids.map(id => a.stages.find(step => step.id === id)).filter(Boolean).map(step => step!.name).join(", ")
        : "Step links belong to earlier instructions";
      return `<article id="evidence-${encodeURIComponent(event.id)}"><h3>${label} · ${escapeHtml(event.summary || "Evidence record")}</h3><p>${reportEventTime(event)} · ${escapeHtml(event.simulated ? "Demo / simulated" : event.provenance)} · ${escapeHtml(event.status)}</p>${event.concern ? `<p>${escapeHtml(event.concern)}</p>` : ""}${steps ? `<p>Linked workflow: ${escapeHtml(steps)}</p>` : ""}<p class="mono">Record identifier: ${escapeHtml(event.id)} · Reference: ${escapeHtml(event.reference_key)}</p></article>`;
    }).join("");
    const issuesHtml = (review?.exceptions ?? []).map(issue => `<article><h3>${escapeHtml(issue.title)} · ${escapeHtml(issue.status)}</h3><p>${escapeHtml(issue.description)}</p>${issue.event_id ? references.has(issue.event_id) ? `<a href="#evidence-${encodeURIComponent(issue.event_id)}">View evidence ${references.get(issue.event_id)!.label}</a>` : "<p>Linked evidence is not retained in this snapshot.</p>" : ""}<ul>${li(issue.history.map(item => `${item.status} · ${item.operator || "Operator"} · ${new Date(item.at).toLocaleString()} — ${item.note || "No note recorded"}`))}</ul></article>`).join("");

    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Process Session Report — ${escapeHtml(a.caseName)}</title>
<style>
  * { box-sizing: border-box; }
  body { font: 14px/1.65 system-ui, -apple-system, "Segoe UI", sans-serif; color: #14283b; margin: 48px auto; max-width: 920px; padding: 0 28px; overflow-wrap: anywhere; }
  h1 { font-size: 32px; letter-spacing: -.04em; margin: 0 0 8px; color: #14283b; }
  h2 { font-size: 19px; letter-spacing: -.02em; margin: 32px 0 14px; padding-bottom: 10px; border-bottom: 1px solid #dce5ec; color: #14283b; }
  h3 { font-size: 14px; margin: 16px 0 8px; }
  .sub { color: #586879; font-size: 12px; margin-bottom: 6px; }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: #6b7280; }
  .muted { color: #6b7280; }
  .cols { display: flex; gap: 24px; } .col { flex: 1; }
  ul { margin: 4px 0; padding-left: 18px; } li { margin: 3px 0; }
  .improve li::marker { color: #b45309; } .good li::marker { color: #15803d; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 12px; }
  td, th { padding: 10px 12px; border-bottom: 1px solid #dce5ec; text-align: left; vertical-align: top; overflow-wrap: anywhere; } th { background: #f1f5f8; color: #586879; font-size: 11px; }
  .qa { margin: 14px 0; border: 1px solid #dce5ec; border-radius: 12px; padding: 16px; } .q { font-weight: 600; } .ans { color: #586879; margin: 8px 0 0; white-space: pre-wrap; }
  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .tile { border: 1px solid #dce5ec; border-radius: 12px; padding: 16px; }
  .tlabel { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; }
  .tvalue { font-size: 20px; font-weight: 600; margin: 2px 0 4px; } .tunit { font-size: 11px; color: #6b7280; font-weight: 400; }
  .clip { margin: 12px 0; } .clip video { width: 100%; max-width: 420px; border-radius: 8px; border: 1px solid #e5e7eb; }
  figcaption { font-size: 12px; color: #374151; margin-top: 4px; }
  .toolbar { position: fixed; top: 12px; right: 16px; }
  .toolbar button { font: inherit; padding: 10px 18px; border: 1px solid #007d7a; border-radius: 8px; background: #007d7a; color: white; cursor: pointer; }
  @media (max-width: 640px) { body { margin: 72px auto 24px; padding: 0 16px; } h1 { font-size: 28px; } .cols { flex-direction: column; gap: 12px; } .tiles { grid-template-columns: repeat(2,minmax(0,1fr)); } td,th { padding: 8px 6px; } }
  @media print { .toolbar { display: none; } body { margin: 0; } .clip video { display: none; } .clip::after { content: "▶ clip available in the digital report"; font-size: 11px; color: #6b7280; } }
</style></head><body>
<div class="toolbar"><button onclick="window.print()">Print / Save PDF</button></div>
<h1>Process Session Report</h1>
<div class="sub">${escapeHtml(a.caseName)} · ${new Date().toLocaleString()} · Guardian: ${escapeHtml(a.monitor.display)} · Assistant: ${escapeHtml(a.model.display)}</div>
<div class="sub">${currentGuardian.length} Guardian checks · ${alerts.length} alert(s) · ${watches.length} watch(es) · ${qaPairs.length} Q&amp;A exchange(s)</div>

<h2>Workflow evidence</h2><table><tr><th>Step</th><th>Progress</th><th>Confirmation</th><th>Evidence</th></tr>${a.stages.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td>${s.progress || 0}%</td><td>${escapeHtml(s.confirmation || "Unconfirmed")}</td><td>${li(s.criteria.map((c) => `${c.label}: ${c.status}${c.evidence ? ` — ${c.evidence}` : ""}`))}</td></tr>`).join("")}</table>
<h2>Current-source retained evidence</h2><p class="muted">E01… report references apply to this snapshot only. Retained samples do not establish continuous observation. Earlier-instruction step links do not refer to the current workflow.</p>${evidenceHtml || '<p class="muted">No evidence records retained.</p>'}
<h2>Recorded review decisions</h2>${issuesHtml || '<p class="muted">No review issues retained.</p>'}
<h2>1 · Guardian — Process Observer</h2>
<p>${escapeHtml(ai?.overall ?? "(Recorded debrief has not been prepared)")}</p>
<div class="cols">
  <div class="col"><h3>1.1 What to improve</h3><ul class="improve">${li(ai?.to_improve ?? [])}</ul></div>
  <div class="col"><h3>1.2 Recorded confirmations</h3><ul class="good">${li(ai?.done_properly ?? [])}</ul></div>
</div>
${alerts.length ? `<h3>Alert timeline</h3><table><tr><th>Time</th><th>Video</th><th>Alert</th></tr>${alertRows}</table>` : ""}

<h2>2 · Process Q&amp;A</h2>
<p class="muted">Session-wide conversation may include earlier sources. It is not part of the current-source analysis PDF or offline HTML.</p>
${ai?.qa_summary ? `<p>${escapeHtml(ai.qa_summary)}</p>` : ""}
${qaHtml || '<p class="muted">No questions were asked during this session.</p>'}

<h2>3 · Incident video shorts</h2>
${clipsHtml}

<h2>4 · Metrics overview</h2>
<p class="muted">Session-wide telemetry can include earlier sources. These values are not part of the source-scoped analysis PDF or offline HTML report.</p>
${(a.liveMetrics ?? []).length ? `<div class="tiles">${metricCards}</div>` : '<p class="muted">No telemetry metrics were recorded.</p>'}

<p class="sub" style="margin-top:32px">Generated by Cueveris · recorded visual evidence and operator confirmations. AI observations require review.</p>
</body></html>`;
  };

  const openIssues =
    review?.exceptions.filter((issue) => issue.status !== "resolved") ?? [];
  const resolvedIssues =
    review?.exceptions.filter((issue) => issue.status === "resolved") ?? [];
  const displayedIssues = showResolved
    ? [...openIssues, ...resolvedIssues]
    : openIssues;
  const sourceLabel =
    a.sourceKind === "camera"
      ? "Live camera"
      : a.sourceKind === "screen"
        ? "Screen capture"
        : a.sourceKind === "video"
          ? "Uploaded video"
          : "No source loaded";
  const canExport = !!review && a.sourceReady;
  const reportIdentity =
    a.caseName && !/^untitled guidance session$/i.test(a.caseName.trim())
      ? a.caseName
      : a.workflow?.title || a.sourceName || a.caseName;
  const criterionLabel = (status: string) => status.replace(/_/g, " ");

  const emptyState = (text: string) => (
    <p className="report-empty-card">{text}</p>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="workspace-professional-dialog report-dialog flex max-h-[92dvh] flex-col overflow-hidden">
        <DialogHeader className="report-dialog-header shrink-0 space-y-0 text-left">
          <p>Cueveris · Analysis &amp; review</p>
          <DialogTitle className="pr-12">Session report</DialogTitle>
          <DialogDescription
            className="report-identity-line line-clamp-2 break-words pr-8"
            title={reportIdentity}
          >
            {reportIdentity}
          </DialogDescription>
          <div className="report-meta-row">
            <div className="report-meta-chips">
              <span>
                <Video aria-hidden="true" />
                <span>{sourceLabel}</span>
              </span>
              <span>
                <FileText aria-hidden="true" />
                <span title={a.referenceName}>{a.referenceName || "Video-only guidance"}</span>
              </span>
              {review && (
                <span>
                  <span>Review {review.review_version}</span>
                </span>
              )}
            </div>
            <div className="report-toolbar">
              <button
                type="button"
                className="report-btn report-btn-tinted"
                onClick={() => navigate("export")}
              >
                <Share2 aria-hidden="true" />
                Export &amp; share
              </button>
            </div>
          </div>
        </DialogHeader>

        <div className="report-nav-wrap">
          <nav aria-label="Report sections" className="report-nav">
            {(
              [
                ["assistant", "Assistant"],
                ["overview", "Overview"],
                ["timeline", "Timeline"],
                ["workflow", "Workflow"],
                ["evidence", "Evidence"],
                ["issues", "Issues"],
                ["guardian", "Guardian clips"],
                ["preparation", "Preparation"],
                ["debrief", "Debrief"],
                ["conversation", "Conversation"],
                ["export", "Export"],
              ] as [ReportSection, string][]
            ).map(([section, label]) => (
              <button
                key={section}
                type="button"
                aria-current={activeSection === section ? "location" : undefined}
                onClick={() => navigate(section)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div
          ref={body}
          className="report-body min-h-0 flex-1 overflow-y-auto scrollbar-thin [overflow-wrap:anywhere]"
        >
          {/* AI Assistant at the top as the primary interactive entry point, followed by at-a-glance overview,
              review queue, timeline, workflow evidence, and export. */}
          <ReportAssistant active={open} apiBase={a.apiBase} contextKey={`${context}|${review?.review_version ?? ""}`} onViewEvidence={viewEvidence} />
          <ReportOverview
            stages={a.stages}
            review={review}
            onNavigate={navigate}
          />
          <ReportReviewQueue stages={a.stages} onReview={viewStep} />
          <ReportTimeline
            review={review}
            onEvidence={viewEvidence}
            onReplay={a.sourceKind === "video" && a.sourceReady ? (event) => {
              window.dispatchEvent(new CustomEvent("guidance-review-seek", { detail: { sourceId: a.sourceId, timeS: event.video_time_s } }));
              setOpen(false);
            } : undefined}
          />

          <section
            className="mb-7"
            aria-label="Operator preparation"
            data-report-section="preparation"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<CheckCircle2 className="size-4" />}
              title="Operator preparation"
              description="Manual preparation records and the guidance reference behind this workflow."
            />
            {a.operatorGoals && (
              <div className="mb-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
                <h4 className="text-sm font-semibold">Operator focus</h4>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
                  {a.operatorGoals}
                </p>
              </div>
            )}
            {review?.checks.length ? (
              <ul className="divide-y rounded-xl border bg-card px-4">
                {review.checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-3 py-3">
                    <CheckCircle2
                      className={`mt-0.5 size-4 shrink-0 ${check.checked ? "text-primary" : "text-muted-foreground/50"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-relaxed">{check.label}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {check.checked
                          ? `Checked${check.checked_by ? ` by ${check.checked_by}` : " by the operator"}${check.checked_at ? ` · ${new Date(check.checked_at).toLocaleString()}` : ""}`
                          : "Not checked"}{" "}
                        · {check.kind}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              emptyState(
                "No preparation checks were derived from this workflow.",
              )
            )}
            {!!a.workflow?.principles.length && (
              <details className="mt-3 rounded-xl border bg-card p-4">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
                  Guidance principles ({a.workflow.principles.length})
                </summary>
                <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                  {a.workflow.principles.map((principle, index) => (
                    <li key={index}>{principle}</li>
                  ))}
                </ul>
              </details>
            )}
            {!!a.workflow?.warnings.length && (
              <div className="mt-3 rounded-xl border border-warning/25 bg-warning/5 p-4">
                <h4 className="text-sm font-semibold">Reference notes</h4>
                <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed">
                  {a.workflow.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
            {a.workflow?.source === "inferred" && (
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                This workflow was inferred from visual samples. Review its steps
                and criteria before treating it as a guidance reference.
              </p>
            )}
          </section>

          <section
            className="mb-7"
            aria-label="Workflow evidence"
            data-report-section="workflow"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<CheckCircle2 className="size-4" />}
              title="Workflow evidence"
              description="Criterion observations and step confirmations are recorded separately."
            />
            <div className="space-y-3">
              {a.stages.map((step, index) => {
                const progress = Math.max(0, Math.min(100, step.progress || 0));
                return (
                  <details
                    key={step.id}
                    data-report-step={step.id}
                    tabIndex={-1}
                    open={a.stages.length <= 3 || step.id === a.currentStageId}
                    className="report-step group overflow-hidden rounded-xl border bg-card"
                  >
                    <summary className="report-step-summary grid cursor-pointer list-none grid-cols-[2rem_minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-2 p-4 marker:hidden sm:grid-cols-[2rem_minmax(0,1fr)_auto_1rem] [&::-webkit-details-marker]:hidden">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground tabular-nums">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="report-step-heading col-start-2 row-start-1 min-w-0">
                        <h4 className="break-words text-sm font-semibold">
                          {step.name}
                        </h4>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {step.criteria.length}{" "}
                          {step.criteria.length === 1
                            ? "criterion"
                            : "criteria"}{" "}
                          · {progress}% progress
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={`report-step-confirmation col-start-2 row-start-2 justify-self-start text-xs sm:col-start-3 sm:row-start-1 ${step.complete ? "border-primary/25 bg-primary/5 text-primary" : "text-muted-foreground"}`}
                      >
                        {step.complete
                          ? step.confirmation === "manual"
                            ? "Manual confirmation"
                            : step.confirmation === "AI"
                              ? "AI confirmation"
                              : "Confirmed"
                          : "Unfinished"}
                      </Badge>
                      <ChevronDown className="col-start-3 row-start-1 size-4 text-muted-foreground transition-transform group-open:rotate-180 sm:col-start-4" />
                    </summary>
                    <div className="border-t px-4 pb-4 pt-3">
                      {step.objective && (
                        <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
                          {step.objective}
                        </p>
                      )}
                      {review && (() => {
                        const linked = [...references.values()].filter(({ event }) => currentReportReference(event, review) && event.step_ids.includes(step.id));
                        return linked.length ? <details className="report-workflow-links"><summary>Linked evidence ({linked.length})</summary><div className="report-evidence-links">{linked.map(({ event, label }) =>
                          <button key={event.id} type="button" onClick={() => viewEvidence(event.id)}>View evidence {label}</button>)}</div></details> : null;
                      })()}
                      {step.actions?.length > 0 && (
                        <details className="mb-3 rounded-lg bg-muted/25 px-3">
                          <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium">
                            Planned actions ({step.actions.length})
                          </summary>
                          <ol className="list-decimal space-y-1.5 pb-3 pl-5 text-sm leading-relaxed text-muted-foreground">
                            {step.actions.map((action, index) => (
                              <li key={index}>{action}</li>
                            ))}
                          </ol>
                          {!!step.expectedInstruments?.length && (
                            <p className="pb-3 text-xs leading-relaxed text-muted-foreground">
                              Tools: {step.expectedInstruments.join(", ")}
                            </p>
                          )}
                        </details>
                      )}
                      <div
                        className="mb-3 h-1.5 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-label={`${step.name} criterion progress`}
                        aria-valuenow={progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full rounded-full bg-primary/70"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      <ul className="divide-y">
                        {step.criteria.map((criterion) => (
                          <li
                            key={criterion.key}
                            className="py-3 first:pt-0 last:pb-0"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <p className="min-w-0 flex-[1_1_180px] text-sm leading-relaxed">
                                {criterion.label}
                              </p>
                              <span
                                data-status={criterion.status}
                                className="report-criterion-badge rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold capitalize text-muted-foreground"
                              >
                                {criterionLabel(criterion.status)}
                              </span>
                            </div>
                            {criterion.evidence && (
                              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                                {criterion.evidence}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                      {!step.criteria.length && (
                        <p className="text-sm text-muted-foreground">
                          No criteria recorded for this step.
                        </p>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
            {!a.stages.length &&
              emptyState(
                "No workflow steps are available yet. Load instructions or begin guiding a source to record its workflow.",
              )}
          </section>

          <section
            className="mb-7"
            aria-label="Recorded evidence"
            data-report-section="evidence"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<Video className="size-4" />}
              title="Recorded evidence"
              description="Captured moments and their observation origin, retained for the current source."
            />
            <ReportEvidence review={review} apiBase={a.apiBase} stages={a.stages} onStep={viewStep} requestedEvent={requestedEvent} />
          </section>

          <section
            className="mb-7"
            aria-label="Guardian clip library"
            data-report-section="guardian"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<ShieldAlert className="size-4" />}
              title="Guardian clip library"
              description="Watch observations, alerts and their recorded review decisions."
            />
            <ReportGuardianLibrary
              review={review}
              apiBase={a.apiBase}
              videoAvailable={serverSideVideo && canExport}
            />
          </section>

          <section
            className="mb-7"
            aria-label="Open review issues"
            data-report-section="issues"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<AlertTriangle className="size-4" />}
              title="Review decisions"
              description={`${openIssues.length} open · ${resolvedIssues.length} resolved. Resolving an issue does not confirm workflow criteria.`}
            />
            {resolvedIssues.length > 0 && (
              <label className="mb-3 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={showResolved}
                  onChange={(event) => setShowResolved(event.target.checked)}
                />
                Include resolved report issues
              </label>
            )}
            <div className="space-y-3">
              {displayedIssues.map((issue) => (
                <article key={issue.id} data-report-issue={issue.id} aria-label={`Review issue · ${issue.title}`} className="rounded-xl border bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h4 className="min-w-0 flex-1 text-sm font-semibold">
                      {issue.title}
                    </h4>
                    <Badge variant="outline" className="text-xs capitalize">
                      {issue.status}
                    </Badge>
                  </div>
                  {issue.description && (
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {issue.description}
                    </p>
                  )}
                  {(issue.old_reference || (review && issue.reference_key && issue.reference_key !== review.reference_key)) && (
                    <p className="mt-2 text-xs text-warning">
                      Recorded against earlier instructions
                    </p>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">
                    {issue.provenance === "ai"
                      ? "AI concern"
                      : issue.provenance === "system"
                        ? "System check"
                        : "Operator record"}
                  </p>
                  {issue.event_id && <div className="report-evidence-links">{references.has(issue.event_id)
                    ? <button type="button" onClick={() => viewEvidence(issue.event_id!)}>View evidence {references.get(issue.event_id)!.label}</button>
                    : <p>Linked evidence is not retained in this snapshot.</p>}</div>}
                  <details className="mt-2 text-sm">
                    <summary className="flex min-h-11 cursor-pointer items-center text-primary">
                      Decision history ({issue.history.length})
                    </summary>
                    <ol className="space-y-3 border-l-2 border-primary/20 pl-3">
                      {issue.history.map((item, index) => (
                        <li key={index}>
                          <p className="text-xs font-medium capitalize">
                            {item.status} · {item.operator || "Operator"} ·{" "}
                            {new Date(item.at).toLocaleString()}
                          </p>
                          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                            {item.note || "No note recorded"}
                          </p>
                        </li>
                      ))}
                    </ol>
                    {!!issue.history_omitted && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {issue.history_omitted} older decisions omitted by the
                        history retention limit.
                      </p>
                    )}
                  </details>
                </article>
              ))}
            </div>
            {!displayedIssues.length &&
              emptyState(
                resolvedIssues.length
                  ? "No open issues remain in this snapshot. Include resolved issues to inspect their decision history."
                  : "No issues were recorded. This does not establish that the process was free of issues.",
              )}
          </section>

          <section
            className="mb-7"
            aria-label="Guardian debrief"
            data-report-section="debrief"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<ShieldAlert className="size-4" />}
              title="Guardian debrief"
              description={debriefEngine === "openai"
                ? "OpenAI drafts the debrief from recorded evidence; each statement is checked against the records and recorded confirmations stay unchanged. Guardian checks use the current source."
                : "Recorded-data summary; preparing it does not run new AI analysis. Guardian checks use the current source. Session chat may include earlier sources."}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11 gap-2"
                  onClick={() => void genSummary()}
                  disabled={aiBusy || !canExport}
                >
                  <RefreshCw
                    className={`size-4 ${aiBusy ? "animate-spin" : ""}`}
                  />
                  {ai ? "Refresh debrief" : "Prepare debrief"}
                </Button>
              }
            />
            <EngineToggle
              compact
              label="Debrief engine"
              value={debriefEngine}
              onChange={reportEngine.setEngine}
              disabled={aiBusy}
              onRetry={() => void reportEngine.retry()}
              states={{ device: "ready", openai: engineStateOf("openai", debriefCloud, false) }}
            />
            {aiError && (
              <p
                role="alert"
                className="mb-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm leading-relaxed text-destructive"
              >
                {aiError}
              </p>
            )}
            <div className="mb-3 flex flex-wrap gap-2">
              <Badge variant="outline" className="text-xs">
                {currentGuardian.length} checks
              </Badge>
              <Badge
                variant="outline"
                className={`text-xs ${alerts.length ? "border-destructive/25 text-destructive" : "text-muted-foreground"}`}
              >
                {alerts.length} alerts
              </Badge>
              <Badge
                variant="outline"
                className={`text-xs ${watches.length ? "border-warning/25 text-warning" : "text-muted-foreground"}`}
              >
                {watches.length} watches
              </Badge>
            </div>
            {aiBusy && !ai ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border bg-muted/25 p-4 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                Preparing the session summary…
              </div>
            ) : ai ? (
              <>
                {ai.engine && (
                  <div className="report-debrief-engine mb-2" aria-label="Debrief engine">
                    <EngineBadge answer={ai} />
                  </div>
                )}
                <p className="rounded-xl border bg-card p-4 text-sm leading-relaxed">
                  {ai.overall}
                </p>
                {ai.warnings?.map((warning, index) => (
                  <p key={index} className="mt-2 text-xs text-muted-foreground">{warning}</p>
                ))}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-warning/20 bg-warning/5 p-4">
                    <h4 className="mb-3 text-sm font-semibold">
                      What to improve
                    </h4>
                    <ul className="space-y-2 text-sm leading-relaxed">
                      {ai.to_improve.map((item, index) => (
                        <li
                          key={index}
                          className="border-l-2 border-warning/40 pl-3"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                    {!ai.to_improve.length && (
                      <p className="text-sm text-muted-foreground">
                        No improvement notes returned in this debrief.
                      </p>
                    )}
                  </div>
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                    <h4 className="mb-3 text-sm font-semibold">
                      Recorded confirmations
                    </h4>
                    <ul className="space-y-2 text-sm leading-relaxed">
                      {ai.done_properly.map((item, index) => (
                        <li
                          key={index}
                          className="border-l-2 border-primary/40 pl-3"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                    {!ai.done_properly.length && (
                      <p className="text-sm text-muted-foreground">
                        No step confirmations recorded in this debrief.
                      </p>
                    )}
                  </div>
                </div>
              </>
            ) : (
              emptyState(
                "Prepare a debrief to summarize recorded Guardian checks and session chat. PDF and Offline HTML are available without a debrief.",
              )
            )}
            {alerts.length > 0 && (
              <div className="mt-4 space-y-2">
                {alerts.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-destructive/20 bg-destructive/5 p-4"
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <ShieldAlert className="size-4 text-destructive" />
                      <span>{fmtClock(entry.ts)}</span>
                      {typeof entry.videoS === "number" && (
                        <span className="font-mono">
                          Video {fmtVideo(entry.videoS)}
                        </span>
                      )}
                    </div>
                    <p className="text-sm leading-relaxed">{entry.text}</p>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Guardian: {a.monitor.display} · Assistant: {a.model.display}
            </p>
          </section>

          <section
            className="mb-7"
            aria-label="Process Q&A"
            data-report-section="conversation"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<MessageSquare className="size-4" />}
              title="Process Q&A"
              description={`${qaPairs.length} completed exchanges in this session. Chat can include earlier sources; exported analysis uses the current source’s review records.`}
            />
            {ai?.qa_summary && (
              <p className="mb-3 text-sm leading-relaxed">{ai.qa_summary}</p>
            )}
            {qaPairs.length ? (
              <div className="space-y-3">
                {qaPairs.map((pair, index) => (
                  <details
                    key={index}
                    open={qaPairs.length <= 2}
                    className="rounded-xl border bg-card"
                  >
                    <summary className="cursor-pointer p-4 text-sm font-medium leading-relaxed">
                      <span className="mr-2 text-xs font-normal text-muted-foreground">
                        {fmtClock(pair.ts)}
                      </span>
                      {pair.q}
                    </summary>
                    <p className="whitespace-pre-wrap border-t px-4 py-3 text-sm leading-relaxed text-muted-foreground">
                      {pair.a}
                    </p>
                  </details>
                ))}
              </div>
            ) : (
              emptyState("No questions were asked during this session.")
            )}
          </section>

          {!guardianFindings(review).length && clipEntries.length > 0 && (
            <section className="mb-7" aria-label="Incident video shorts">
              <SectionTitle
                icon={<Video className="size-4" />}
                title="Incident video shorts"
                description="Matching-source clips around recorded Guardian alerts."
              />
              {serverSideVideo && clipEntries.length ? (
                !showClips ? (
                  <div className="rounded-xl border bg-card p-4">
                    <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
                      {clipEntries.length} alert clips available. Load them when
                      needed; the report opens without generating video clips.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => setShowClips(true)}
                    >
                      Load alert clips
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {clipEntries.map((entry) => (
                      <figure
                        key={entry.id}
                        className="overflow-hidden rounded-xl border bg-card"
                      >
                        <video
                          controls
                          preload="none"
                          src={clipUrl(entry)}
                          className="aspect-video w-full bg-black"
                        />
                        <figcaption className="p-4 text-sm leading-relaxed">
                          <span className="mb-2 block font-mono text-xs text-muted-foreground">
                            Video{" "}
                            {typeof entry.videoS === "number"
                              ? fmtVideo(entry.videoS)
                              : "—"}
                          </span>
                          {entry.text}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )
              ) : (
                emptyState(
                  alerts.length
                    ? "Video shorts need an uploaded video on the backend."
                    : "No alerts were recorded. No clips are available.",
                )
              )}
            </section>
          )}

          <section
            className="report-group report-export"
            aria-label="Shareable analysis report"
            data-report-section="export"
            tabIndex={-1}
          >
            <SectionTitle
              icon={<FileText className="size-4" />}
              title="Export this report"
              description="Workflow progress, captured evidence, review decisions and preparation checks in one document."
            />
            <div className="report-export-actions">
              {prepared && (
                <>
                  <button
                    type="button"
                    className="report-btn report-btn-filled"
                    onClick={() => {
                      downloadReport(prepared.file);
                      setExportNotice("PDF downloaded.");
                    }}
                  >
                    <Download aria-hidden="true" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    className="report-btn report-btn-tinted"
                    disabled={shareBusy}
                    onClick={() => void sharePrepared()}
                  >
                    {shareBusy ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Share2 aria-hidden="true" />
                    )}
                    {canShareReport(prepared.file)
                      ? "Share PDF"
                      : "Save to share"}
                  </button>
                </>
              )}
              <button
                type="button"
                className={`report-btn ${prepared ? "report-btn-gray" : "report-btn-filled"}`}
                disabled={!!exportBusy || !canExport}
                onClick={() => void prepareReport("pdf")}
              >
                {exportBusy === "pdf" ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : prepared ? (
                  <RefreshCw aria-hidden="true" />
                ) : (
                  <FileText aria-hidden="true" />
                )}
                {prepared ? "Refresh PDF" : "Prepare PDF"}
              </button>
              <button
                type="button"
                className="report-btn report-btn-tinted"
                disabled={!!exportBusy || !canExport}
                onClick={() => void prepareReport("html")}
              >
                {exportBusy === "html" ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download aria-hidden="true" />
                )}
                Offline HTML
              </button>
            </div>
            {prepared && (
              <div role="status" className="report-export-status">
                <CheckCircle2 aria-hidden="true" />
                <div>
                  <span className="font-medium">PDF ready</span> ·{" "}
                  {(prepared.file.size / 1024).toFixed(0)} KB · Review{" "}
                  {prepared.version}
                  {review && review.review_version !== prepared.version && (
                    <p className="mt-1 text-warning">
                      New activity has been recorded. Refresh the PDF to include
                      it.
                    </p>
                  )}
                </div>
              </div>
            )}
            {exportError && (
              <p role="alert" className="report-alert">
                {exportError}
              </p>
            )}
            {exportNotice && (
              <p role="status" className="report-notice">
                {exportNotice}
              </p>
            )}
            {!canExport && (
              <p className="report-export-note">
                Load a source to prepare its report.
              </p>
            )}
            <p className="report-export-note">
              PDF is ready for phones, PCs and supported share menus. Offline
              HTML preserves the report and its images without a connection.
              Download a file to attach it in a messaging app.
            </p>
            <p className="report-export-note">
              PDF and Offline HTML contain current-source review records.
              Session chat, telemetry, clips and the optional debrief are
              included in Detailed session print.
            </p>
          </section>

          {(a.sourceName ||
            review?.job?.work_order ||
            review?.job?.asset ||
            review?.job?.operator) && (
            <dl className="report-group grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {[
                ["Source", a.sourceName],
                ["Work order", review?.job?.work_order],
                ["Asset / workstation", review?.job?.asset],
                ["Operator", review?.job?.operator],
              ]
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 break-words font-medium">{value}</dd>
                  </div>
                ))}
            </dl>
          )}

          <ReportScope review={review} identity={reportIdentity} sourceName={a.sourceName || ""} referenceName={a.referenceName || ""} />

          <section aria-label="Metrics overview">
            <SectionTitle
              icon={<Activity className="size-4" />}
              title="Recorded telemetry"
              description="Session-wide values can include earlier sources. These are not evidence of the current source and are excluded from its analysis PDF and Offline HTML."
            />
            {(a.liveMetrics ?? []).length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {a.liveMetrics!.map((metric) => (
                  <div
                    key={metric.key}
                    className="rounded-xl border bg-card p-4"
                  >
                    <p className="break-words text-xs text-muted-foreground">
                      {metric.label}
                    </p>
                    <div className="mt-2 flex flex-wrap items-baseline gap-1.5">
                      <span className="text-2xl font-semibold tracking-tight tabular-nums">
                        {metric.value}
                      </span>
                      {metric.unit && (
                        <span className="text-xs text-muted-foreground">
                          {metric.unit}
                        </span>
                      )}
                    </div>
                    {metric.trend && metric.trend.length > 1 && (
                      <svg
                        width="120"
                        height="26"
                        viewBox="0 0 120 26"
                        className="mt-3 max-w-full"
                        aria-label={`${metric.label} recorded trend`}
                        role="img"
                      >
                        <polyline
                          points={sparkPoints(metric.trend)}
                          fill="none"
                          stroke={
                            metric.tone === "warning"
                              ? "hsl(var(--warning))"
                              : "hsl(var(--primary))"
                          }
                          strokeWidth="2"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              emptyState("No telemetry metrics recorded.")
            )}
          </section>
        </div>

        <div className="report-footer flex shrink-0 flex-wrap items-center justify-between gap-2 border-t">
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
            Recorded samples · AI and manual confirmations labeled.
          </p>
          <button
            type="button"
            className="report-btn report-btn-plain shrink-0"
            onClick={openPrintable}
          >
            <Printer aria-hidden="true" />
            Detailed session print
          </button>
          {printError && (
            <p
              role="alert"
              className="basis-full rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs leading-relaxed text-destructive"
            >
              {printError}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
