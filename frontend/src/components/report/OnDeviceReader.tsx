/**
 * v0.8 report assistant: the on-device reader made visible.
 * - OnDeviceReaderPanel: one card that says where the model runs, what it costs (one-time download), its state (off, downloading,
 *   ready, reading, unavailable) with a real progress bar, and how far the evidence frames have been read.
 * - FrameCardGallery: what the reader saw in each evidence frame (scene gate, items, phase) with the measured time per frame.
 * Likelihoods are centred on this session's own frames (batch calibration): a chip says "likely" / "unsure" / "unlikely" relative
 * to the session, never a clinical finding. The server keeps the calibrated decisions used for answers.
 */
import { useEffect, useState } from "react";
import { Cpu, Image, Loader2, Lock, Sparkles, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { EvidencePageRef } from "./ReportSearch";

export interface FrameCardView {
  schema_version?: string; page_sha256: string; model: string; method?: string;
  scene: { surgical: number; logodds: number };
  logodds: Record<string, number>;
  instruments: Record<string, number>; objects: Record<string, number>; events: Record<string, number>; anatomy: Record<string, number>;
  phase: { label: string; probabilities: Record<string, number> };
  overlay_text?: string[];
}
/** The server's calibrated decision for one item (the same decision a presence question is answered with). */
export type CardDecision = "yes" | "no" | "not_confirmed";
export interface ScoredFrame { page: EvidencePageRef; card: FrameCardView; decisions?: Record<string, CardDecision>; ms: number; probes: number }
export type ReaderPhase = "off" | "unsupported" | "downloading" | "ready" | "reading";

const ITEM_LABELS: Record<string, string> = {
  grasper: "grasper", hook: "electrocautery hook", clip_applier: "clip applier", scissors: "scissors", needle_holder: "needle holder", irrigator: "suction irrigator",
  specimen_bag: "specimen bag", gauze: "gauze", drain: "drain", suture: "suture", smoke: "smoke", bleeding: "bleeding", clips: "clips applied", liver: "liver", gallbladder: "gallbladder",
};
const PHASE_LABELS: Record<string, string> = {
  preparation: "Preparation", calot_dissection: "Calot triangle dissection", clipping_cutting: "Clipping and cutting", gallbladder_dissection: "Gallbladder dissection",
  gallbladder_packaging: "Gallbladder packaging", cleaning_coagulation: "Cleaning and coagulation", gallbladder_retraction: "Gallbladder retraction", none: "Not a surgical view", unclear: "Phase unclear",
};
export const itemLabel = (id: string) => ITEM_LABELS[id] ?? id.replace(/_/g, " ");
export const phaseLabel = (id: string) => PHASE_LABELS[id] ?? id.replace(/_/g, " ");

/**
 * Scene gate of the server's calibration (packages/report-intelligence/src/frameCard.ts, CARD_CALIBRATION.scene): below it,
 * instruments are never reported. Items show the reader's own yes-probability; the server's calibrated check decides answers
 * (on 2026-10-12 VirtaMed frames the bench-fitted cuts over-confirmed scissors, hook and needle holder, so the gallery makes no
 * presence claim of its own).
 */
const SCENE_LOGODDS = -3.77;
export const isEndoscopic = (card: Pick<FrameCardView, "scene">) => card.scene.logodds >= SCENE_LOGODDS;
/** The reader's own yes-probability for one item of a card (0..1), or undefined when the card does not hold the item. */
export const itemProbability = (card: FrameCardView, item: string): number | undefined => card.instruments[item] ?? card.objects[item] ?? card.events[item] ?? card.anatomy[item];

export function OnDeviceReaderPanel({ phase, progress, message, enabled, busy, downloadMB, modelLabel, license, cards, onEnable, onCancel, elapsedMs, modelKey, models, onSelectModel }: {
  phase: ReaderPhase; progress?: number; message?: string; enabled: boolean; busy: boolean; downloadMB: number; modelLabel: string; license: string;
  cards: { done: number; total: number; avgMs?: number } | null; onEnable: (enabled: boolean) => void; onCancel: () => void; elapsedMs?: number;
  modelKey?: string; models?: ReadonlyArray<{ key: string; label: string; downloadMB: number }>; onSelectModel?: (key: string) => void;
}) {
  const state = phase === "off" ? (enabled ? "loading" : "off") : phase;
  const headline = { off: "Off", loading: "Starting…", unsupported: "Not available here", downloading: "Downloading the reader", ready: "Ready on this device", reading: "Reading the frame" }[state];
  return <section className="ra-reader" data-state={state} aria-labelledby="ra-reader-title">
    <div className="ra-reader-head">
      <span className="ra-reader-icon"><Cpu size={18} aria-hidden="true" /></span>
      <div className="ra-reader-heading">
        <h4 id="ra-reader-title">On-device reader</h4>
        <p className="ra-caption">{modelLabel} · {license} · runs in your browser on the GPU. Frames and pages never leave this device for the model; the server only checks the results.</p>
      </div>
      <span className={`ra-reader-state ra-reader-state-${state}`} role="status">
        {state === "downloading" || state === "reading" || state === "loading" ? <Loader2 size={13} className="ra-spin" aria-hidden="true" /> : <span className="ra-status-dot" aria-hidden="true" />}
        {headline}{state === "reading" && elapsedMs !== undefined && elapsedMs > 1500 ? ` · ${Math.round(elapsedMs / 1000)} s` : ""}
      </span>
    </div>
    {models && models.length > 1 && onSelectModel && <div className="ra-model-choice ra-reader-model-choice">
      <label htmlFor="ra-reader-model">On-device reader model</label>
      <select id="ra-reader-model" value={modelKey || models[0].key} disabled={busy || state === "downloading" || state === "reading"} onChange={event => onSelectModel(event.target.value)}>
        {models.map(item => <option key={item.key} value={item.key}>{item.label} ({item.downloadMB} MB)</option>)}
      </select>
    </div>}
    {state === "off" && <div className="ra-reader-body">
      <p className="ra-caption">Turn it on to read the evidence frames and any uploaded page images here. One-time download of about {downloadMB} MB, then cached in this browser.</p>
      <button type="button" className="ra-button" disabled={busy} onClick={() => onEnable(true)}><Sparkles size={15} aria-hidden="true" />Turn on · {downloadMB} MB once</button>
    </div>}
    {state === "loading" && <div className="ra-reader-body"><p className="ra-caption">Checking this browser for WebGPU…</p></div>}
    {state === "downloading" && <div className="ra-reader-body">
      <div className="ra-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? 0} aria-label="Reader download"><span style={{ width: `${progress ?? 2}%` }} /></div>
      <p className="ra-caption">{progress != null ? `${progress} % of about ${downloadMB} MB` : "Starting the download…"} · only this once; next time it loads from the cache.</p>
    </div>}
    {(state === "ready" || state === "reading") && <div className="ra-reader-body">
      {cards && cards.total > 0 ? <>
        <div className="ra-progress" role="progressbar" aria-valuemin={0} aria-valuemax={cards.total} aria-valuenow={cards.done} aria-label="Evidence frames read"><span style={{ width: `${Math.round(100 * cards.done / cards.total)}%` }} /></div>
        <p className="ra-caption">{cards.done < cards.total ? `Reading the evidence frames · ${cards.done} of ${cards.total}` : `All ${cards.total} evidence ${cards.total === 1 ? "frame" : "frames"} read`}{cards.avgMs ? ` · about ${(cards.avgMs / 1000).toFixed(1)} s per frame (18 checks each)` : ""}</p>
      </> : <p className="ra-caption">Ready. Questions about a frame or an uploaded page are read here; the server checks each reading against the record.</p>}
      <div className="ra-reader-actions">
        {state === "reading" && <button type="button" className="ra-text-button" onClick={onCancel}>Cancel this reading</button>}
        <button type="button" className="ra-text-button" disabled={busy} onClick={() => onEnable(false)}><X size={13} aria-hidden="true" />Turn off</button>
      </div>
    </div>}
    {state === "unsupported" && <div className="ra-reader-body"><p className="ra-caption" role="alert">{message || "This browser cannot run the reader."} Questions use the report records instead.</p></div>}
    <p className="ra-reader-privacy"><Lock size={12} aria-hidden="true" />Private by design: no cloud model is used for on-device readings.</p>
  </section>;
}

function FrameThumb({ page, apiBase, corpusHash }: { page: EvidencePageRef; apiBase: string; corpusHash: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = true, objectUrl = "";
    const controller = new AbortController();
    void (async () => {
      try {
        const query = new URLSearchParams({ document_id: page.document_id, page: String(page.page), sha256: page.sha256, corpus_hash: corpusHash });
        const response = await apiFetch(`${apiBase}/api/assistant/pages?${query}`, { signal: controller.signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (!current) return;
        objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
      } catch { /* the chip row still describes the frame */ }
    })();
    return () => { current = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [apiBase, corpusHash, page.document_id, page.page, page.sha256]);
  return url ? <img src={url} alt={page.label || `Page ${page.page}`} loading="lazy" /> : <span className="ra-frame-placeholder"><Image size={18} aria-hidden="true" /></span>;
}

export function FrameCardGallery({ frames, apiBase, corpusHash }: { frames: ScoredFrame[]; apiBase: string; corpusHash: string }) {
  if (!frames.length) return null;
  // Video order: frames labelled with a time ("Evidence at 21.7s") sort by that time, not by label text (9.5 after 21.7).
  const timeOf = (label: string) => { const match = /(\d+(?:\.\d+)?)\s*s\b/.exec(label); return match ? Number(match[1]) : Number.POSITIVE_INFINITY; };
  const ordered = [...frames].sort((a, b) => timeOf(a.page.label || "") - timeOf(b.page.label || "") || (a.page.label || "").localeCompare(b.page.label || "") || a.page.page - b.page.page);
  return <section className="ra-frames" aria-label="What the on-device reader saw">
    <div className="ra-frames-head">
      <h4>What the reader saw</h4>
      <p className="ra-caption">{frames.length} evidence {frames.length === 1 ? "frame" : "frames"} read on this device. <strong>Seen</strong>: confirmed by the calibrated check that answers your questions. <strong>Possible</strong>: the reader leans yes, but the check is not confident. The phase is decided across the session's frames when you ask. Not a clinical finding.</p>
    </div>
    <ul className="ra-frame-grid">
      {ordered.map(frame => {
        const endoscopic = isEndoscopic(frame.card);
        // Server decisions when present (single source of truth); older servers send none, then only the reader's leaning shows.
        const all = Object.keys(frame.card.logodds).map(item => ({ item, p: itemProbability(frame.card, item) ?? 0, decision: frame.decisions?.[item] }));
        const seen = all.filter(entry => entry.decision === "yes").sort((a, b) => b.p - a.p);
        const possible = all.filter(entry => entry.decision !== "yes" && entry.decision !== "no" && entry.p >= 0.5).sort((a, b) => b.p - a.p).slice(0, Math.max(0, 4 - seen.length));
        const phase = frame.card.phase.label;
        const phaseKnown = endoscopic && phase !== "unclear" && phase !== "none";
        return <li key={frame.page.sha256} className="ra-frame-card" data-endoscopic={endoscopic}>
          <div className="ra-frame-thumb"><FrameThumb page={frame.page} apiBase={apiBase} corpusHash={corpusHash} /></div>
          <div className="ra-frame-body">
            <div className="ra-frame-title"><strong>{frame.page.label || `Page ${frame.page.page}`}</strong><span className="ra-caption">{frame.probes} checks · {(frame.ms / 1000).toFixed(1)} s</span></div>
            <div className="ra-chips">
              <span className="ra-chip ra-chip-scene" data-on={endoscopic}>{endoscopic ? "Endoscopic view" : "Not an endoscopic view"}</span>
              {phaseKnown && <span className="ra-chip ra-chip-phase">{phaseLabel(phase)}</span>}
              {endoscopic && seen.map(entry => <span key={entry.item} className="ra-chip ra-chip-seen" title="Confirmed by the calibrated check">{itemLabel(entry.item)} · seen</span>)}
              {endoscopic && possible.map(entry => <span key={entry.item} className="ra-chip ra-chip-likely" title={`The reader's own yes-probability: ${Math.round(entry.p * 100)} %`}>{itemLabel(entry.item)} · possible</span>)}
              {endoscopic && !seen.length && !possible.length && <span className="ra-chip ra-chip-unsure">nothing confirmed</span>}
            </div>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
