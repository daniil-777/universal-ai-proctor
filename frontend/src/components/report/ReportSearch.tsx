import { useEffect, useId, useState } from "react";
import { BookOpen, Check, ChevronDown, Image, Loader2, RefreshCw, Search } from "lucide-react";
import { apiFetch } from "@/lib/api";

export interface SemanticStatus {
  available: boolean; model: string; revision?: string; dimensions?: number;
  modalities: ("text" | "image")[]; reason?: string; indexing_hint?: string;
}
export interface RetrievalInfo {
  active: boolean; mode: "bm25" | "hybrid" | "fallback";
  model?: string; revision?: string; dimensions?: number;
  text_items: number; image_items: number; indexed_text_items: number; indexed_image_items: number;
  cache_hits: number; embedded_items: number; elapsed_ms: number; warnings: string[];
}
export interface EvidencePageRef {
  document_id: string; page: number; sha256: string; label?: string; width?: number; height?: number;
}

export function ReportSearchControls({ status, enabled, busy, searching, lastRetrieval, onChange }: {
  status: SemanticStatus; enabled: boolean; busy: boolean; searching: boolean;
  lastRetrieval?: RetrievalInfo; onChange: (enabled: boolean) => void;
}) {
  const id = useId();
  const fallback = enabled && lastRetrieval?.mode === "fallback";
  const state = !status.available ? "unavailable" : !enabled ? "disabled" : searching ? "searching" : fallback ? "fallback" : "ready";
  const label = { unavailable: "Unavailable", disabled: "Text search", searching: "Preparing search", fallback: "Using text matches", ready: "Ready" }[state];
  const message = {
    unavailable: "Related-match search is unavailable. You can still search the words in your report.",
    disabled: "Matches the words in your question. Turn this on to also find related wording.",
    searching: "Finding related passages and preparing any new sources for this question…",
    fallback: "The last answer used text matches because related-match search could not finish. You can try again.",
    ready: status.modalities.includes("image") ? "Find related wording across report text, charts and page images." : "Find related wording across your report sources.",
  }[state];
  const details = fallback ? lastRetrieval?.warnings.join(" ") : status.reason;
  return <section className="ra-search-card" aria-labelledby={`${id}-title`} data-state={state}>
    <div className="ra-search-top">
      <span className="ra-search-icon"><Search size={19} aria-hidden="true" /></span>
      <div className="ra-search-heading"><h4 id={`${id}-title`}>Search by meaning</h4><p className="ra-caption">More ways to find the right evidence</p></div>
      <label className="ra-search-switch"><input type="checkbox" role="switch" aria-label="Search by meaning" aria-describedby={`${id}-hint`} checked={enabled && status.available} disabled={busy || !status.available} onChange={event => onChange(event.target.checked)} /><span aria-hidden="true" /></label>
    </div>
    <div className="ra-search-status" role="status"><span className={`ra-search-state ra-search-state-${state}`}>{state === "searching" ? <Loader2 size={13} className="ra-spin" aria-hidden="true" /> : state === "ready" ? <Check size={13} aria-hidden="true" /> : <span className="ra-status-dot" aria-hidden="true" />}{label}</span><p id={`${id}-hint`}>{message}</p></div>
    {status.available && enabled && <div className="ra-search-coverage"><span><BookOpen size={13} aria-hidden="true" />Report text</span>{status.modalities.includes("image") && <span><Image size={13} aria-hidden="true" />Charts &amp; pages</span>}</div>}
    {status.available && enabled && status.indexing_hint && <p className="ra-caption ra-search-hint">{status.indexing_hint}</p>}
    {details && <details className="ra-search-details"><summary>Search details</summary><p className="ra-caption">{details}</p></details>}
  </section>;
}

export function RetrievalNote({ retrieval }: { retrieval: RetrievalInfo }) {
  const related = retrieval.active && retrieval.mode === "hybrid";
  const fallback = retrieval.mode === "fallback";
  return <div className="ra-retrieval-note">
    <span className={`ra-retrieval-chip${related ? " ra-retrieval-chip-related" : ""}`}><Search size={12} aria-hidden="true" />{related ? "Text + meaning" : fallback ? "Text matches · fallback" : "Text matches"}</span>
    {fallback && <p className="ra-caption">Related-match search was unavailable for this answer. These sources were found by their text.</p>}
  </div>;
}

/** Fetch only after an explicit request; source/session headers stay on apiFetch. */
export function EvidencePagePreview({ page, apiBase, corpusHash, related = false }: { page: EvidencePageRef; apiBase: string; corpusHash: string; related?: boolean }) {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const title = page.label || `Page ${page.page}`;
  useEffect(() => {
    setUrl(""); setError(""); setLoading(false);
    if (!open) return;
    let current = true, objectUrl = "";
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const query = new URLSearchParams({ document_id: page.document_id, page: String(page.page), sha256: page.sha256, corpus_hash: corpusHash });
        const response = await apiFetch(`${apiBase}/api/assistant/pages?${query}`, { signal: controller.signal });
        if (!response.ok) {
          if (response.status === 409) throw new Error("The report changed. Refresh the assistant to view this page.");
          if (response.status === 404) throw new Error("This page image is no longer retained. Add the document again to view it.");
          throw new Error("The page preview could not be loaded. Try again.");
        }
        const blob = await response.blob();
        if (!/^image\/(?:png|jpeg|webp)$/.test(blob.type)) throw new Error("The server did not return a supported page image.");
        if (!current || controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
      } catch (failure) {
        if (current && !controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The page preview could not be loaded.");
      } finally { if (current) setLoading(false); }
    })();
    return () => { current = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [open, retry, apiBase, corpusHash, page.document_id, page.page, page.sha256]);
  return <details className="ra-page-card" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span className="ra-page-icon"><Image size={20} aria-hidden="true" /></span><span><strong>{title}</strong><span className="ra-caption">{related ? "Related page · " : ""}{open ? "Original retained page" : "Preview source image"}</span></span><ChevronDown size={16} className={open ? "ra-rotated" : ""} aria-hidden="true" /></summary>
    {open && <div className="ra-page-content">
      {loading && <p role="status" className="ra-caption"><Loader2 size={15} className="ra-spin" aria-hidden="true" />Loading page preview…</p>}
      {error && <div role="alert"><p className="ra-caption">{error}</p><button type="button" className="ra-text-button" onClick={() => setRetry(value => value + 1)}><RefreshCw size={13} aria-hidden="true" />Retry preview</button></div>}
      {url && <><a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${title} at full size`}><img src={url} alt={`${title}, original source page`} width={page.width} height={page.height} /></a><a className="ra-text-button" href={url} target="_blank" rel="noopener noreferrer">Open full-size image</a></>}
    </div>}
  </details>;
}
