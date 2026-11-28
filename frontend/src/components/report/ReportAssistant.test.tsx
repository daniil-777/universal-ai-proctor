import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportAssistant } from "./ReportAssistant";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: fetchMock }));
const deviceVlm = vi.hoisted(() => ({ load: vi.fn(async () => ({ load_ms: 1, warm: true, dtype: {}, adapter: {} })), generate: vi.fn(), score: vi.fn(), cancel: vi.fn(), dispose: vi.fn() }));
vi.mock("@/lib/browserVlm/browserVlm", () => ({ checkCapability: async () => ({ ok: true, f16: true }), getBrowserVlm: () => deviceVlm }));

const corpus = {
  ok: true, corpus_hash: "report-a", documents: [],
  sources: [{ id: "step-1", title: "Instrument inspection", text: "Operator confirmed instrument inspection.", kind: "step", provenance: "Manual confirmation", event_id: "event-1" }],
  achievements: [
    { id: "achievement-1", title: "Instrument inspection", status: "confirmed", detail: "Operator confirmed this step.", provenance: "Manual confirmation", source_ids: ["step-1"] },
    { id: "achievement-2", title: "Instrument observed", status: "observed", detail: "A visible instrument was recorded.", provenance: "AI observation", source_ids: ["step-1"] },
    { id: "achievement-3", title: "Claim in uploaded report", status: "reported", detail: "The author reports finishing the task.", provenance: "Uploaded document", source_ids: ["step-1"] },
  ],
  summary: { confirmed: 1, observations: 1, unresolved: 2 },
  limitations: ["A recorded confirmation does not establish continuous observation."],
};
const offline = { ok: true, available: false, models: [], recommended_model: "tiny:latest", default_model: "", endpoint: "http://127.0.0.1:11434", message: "No installed local models. Report source search is available." };
const answer = {
  ok: true, answer: "The operator confirmed instrument inspection. [1]", mode: "sources", corpus_hash: "report-a",
  citations: [{ source_id: "step-1", title: "Instrument inspection", quote: "Operator confirmed instrument inspection.", page: 3, provenance: "Manual confirmation" }], elapsed_ms: 12, warnings: [],
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? answer : corpus));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function view(props: Partial<Parameters<typeof ReportAssistant>[0]> = {}) {
  return render(<ReportAssistant active apiBase="http://localhost:8000" contextKey="source-a|reference-a|1" {...props} />);
}
async function open() {
  fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
  await screen.findByText("Achievements in this report");
}
function submit(text = "What did I achieve?") {
  fireEvent.change(screen.getByLabelText("Ask about your report"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: /^Ask$/ }));
}

describe("local report assistant", () => {
  it("enables related-match search when ready, respects the switch, and excludes it from general questions", async () => {
    const connected = { ...offline, available: true, semantic: { available: true, model: "local-embedding", modalities: ["text", "image"] } };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => json(url.endsWith("/status") ? connected : url.endsWith("/ask") ? { ...answer, mode: JSON.parse(init!.body as string).mode } : corpus));
    view(); await open();
    expect(screen.getByRole("switch", { name: "Search by meaning" })).toBeChecked();
    submit("Find related observations.");
    await screen.findByText(answer.answer);
    let requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[0][1].body).semantic).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "Search by meaning" }));
    submit("Find exact wording.");
    await waitFor(() => expect(screen.getAllByText(answer.answer)).toHaveLength(2));
    requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[1][1].body).semantic).toBe(false);
    fireEvent.click(screen.getByLabelText("General question"));
    expect(screen.queryByRole("switch", { name: "Search by meaning" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Ask a general question"), { target: { value: "Explain reflective practice." } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/ }));
    await screen.findByText("General knowledge · no report evidence");
    requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[2][1].body)).not.toHaveProperty("semantic");
  });

  it("shows reported search fallback, without claiming the runtime was successfully used", async () => {
    const status = { ...offline, semantic: { available: true, model: "local-embedding", modalities: ["text"] } };
    const retrieval = { active: false, mode: "fallback", warnings: ["Search service timed out."] };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? status : url.endsWith("/ask") ? { ...answer, retrieval } : corpus));
    view(); await open(); submit();
    expect(await screen.findByText("Text matches · fallback")).toBeVisible();
    expect(screen.getByText("Using text matches")).toBeVisible();
    expect(screen.queryByText("Text + meaning")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close assistant" }));
    await open();
    expect(screen.queryByText("Using text matches")).toBeNull();
    // v0.7: the engine toggle also shows "Ready"; this assertion is about the meaning-search card.
    expect(within(document.querySelector(".ra-search-card") as HTMLElement).getByText("Ready", { exact: true })).toBeVisible();
  });

  it("offers only retained cited pages, deduplicates visual references, and keeps previews lazy", async () => {
    const retained = { document_id: "doc-1", page: 3, sha256: "a".repeat(64), label: "Report.pdf · Page 3" };
    const citedCorpus = { ...corpus, sources: [{ ...corpus.sources[0], document_id: "doc-1", page: 3 }], page_refs: [retained, { ...retained, page: 4, label: "Report.pdf · Page 4" }] };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, visual: { corroboration: "ocr-corroborated", pages: [retained] } } : citedCorpus));
    const viewResult = view(); await open(); submit();
    const gallery = await screen.findByLabelText("Source page previews");
    expect(within(gallery).getAllByText("Report.pdf · Page 3")).toHaveLength(1);
    expect(within(gallery).queryByText("Report.pdf · Page 4")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => url.includes("/pages?"))).toBe(false);
    viewResult.rerender(<ReportAssistant active apiBase="http://localhost:8000" contextKey="changed-report" />);
    await waitFor(() => expect(screen.queryByLabelText("Source page previews")).toBeNull());
  });

  it("offers an image retrieved by meaning without claiming it was read or corroborated", async () => {
    const related = { document_id: "doc-2", page: 1, sha256: "b".repeat(64), label: "Duration chart", similarity: .72 };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, retrieval_pages: [related], citations: [] } : corpus));
    view(); await open(); submit("Show the time chart.");
    const gallery = await screen.findByLabelText("Source page previews");
    expect(within(gallery).getByText("Duration chart")).toBeVisible();
    expect(within(gallery).getByText("Related page · Preview source image")).toBeVisible();
    expect(gallery.compareDocumentPosition(screen.getByText(answer.answer)) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.queryByText(/Corroborated:/)).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => url.includes("/pages?"))).toBe(false);
  });

  it("labels question-time visual readings and states their corroboration", async () => {
    const visual = { ...answer, mode: "local", answer_kind: "visual", model: "qwen3.5:4b-q4_K_M", answer: "Visual reading: The frame shows a grasper.",
      visual: { corroboration: "visual-only", pages: [{ document_id: "event:1", page: 1, label: "Evidence at 45.0s", sha256: "a".repeat(64) }] } };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? visual : corpus));
    view();
    await open();
    submit("What was visible in the frame at 45 s?");
    expect(await screen.findByText("Visual reading (local model)")).toBeVisible();
    expect(screen.getByText(/Not corroborated: read from the image only/)).toHaveTextContent("Read from: Evidence at 45.0s.");
  });

  it("loads only on demand, places the Spotlight composer and surgeon prompts at the top, and keeps confirmed, observed and reported achievements distinct", async () => {
    view();
    expect(fetchMock).not.toHaveBeenCalled();
    await open();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const compose = screen.getByLabelText("Ask about your report");
    const achievementsHeading = screen.getByRole("heading", { name: "Achievements in this report" });
    expect(compose.compareDocumentPosition(achievementsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByRole("button", { name: "How was my operation and what should I improve?" })).toBeVisible();
    expect(screen.getByRole("button", { name: "How is the surgical exposure in this frame?" })).toBeVisible();
    fireEvent.click(screen.getByText("Inspect 3 extracted achievements"));
    expect(screen.getByText("Confirmed record")).toBeVisible();
    expect(screen.getByText("Recorded observation")).toBeVisible();
    expect(screen.getByText("Reported in document")).toBeVisible();
    expect(screen.getByLabelText("Find in report")).toBeChecked();
    expect(screen.queryByRole("heading", { name: "Performance insights" })).toBeNull();
    fireEvent.click(screen.getByLabelText("General question"));
    fireEvent.change(screen.getByLabelText("Ask a general question"), { target: { value: "How should I study?" } });
    expect(screen.getByRole("button", { name: /^Ask$/ })).toBeDisabled();
    expect(screen.getByText(/Connect an installed local model/)).toBeVisible();
  });

  it("shows optional checked insights and practice focus with mapped evidence, without dumping limitations", async () => {
    const analysis = {
      schema_version: "1.0", report_id: "report-a",
      summary: { total_steps: 2, confirmed_steps: 1, operator_confirmed: 1, ai_confirmed: 0, unconfirmed_steps: 1 },
      conclusions: [
        { id: "fact-1", kind: "fact", text: "One of two steps has an operator confirmation.", evidence: [{ source_id: "step-1", field: "progress[0].complete" }] },
        { id: "limit-1", kind: "limitation", text: "Internal limitation detail not meant to duplicate the scope panel.", evidence: [] },
      ],
      hints: [{ id: "hint-1", kind: "hint", text: "Review the unconfirmed inspection criterion with your instructor.", evidence: [{ source_id: "step-1", field: "progress[0].criteria" }] }],
      limitations: [{ id: "limit-2", kind: "limitation", text: "Additional checked-analysis limitation.", evidence: [] }],
    };
    const onViewEvidence = vi.fn();
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : { ...corpus, analysis }));
    view({ onViewEvidence });
    await open();
    const insights = screen.getByLabelText("Checked performance insights");
    expect(within(insights).getByRole("heading", { name: "Performance insights" })).toBeVisible();
    expect(within(insights).getByRole("heading", { name: "Practice focus" })).toBeVisible();
    expect(within(insights).getByText("One of two steps has an operator confirmation.")).toBeVisible();
    expect(within(insights).getByText("Review the unconfirmed inspection criterion with your instructor.")).toBeVisible();
    expect(screen.queryByText("Additional checked-analysis limitation.")).toBeNull();
    expect(screen.queryByText("Internal limitation detail not meant to duplicate the scope panel.")).toBeNull();
    fireEvent.click(within(insights).getAllByText("View evidence")[0]);
    expect(within(insights).getAllByText("Operator confirmed instrument inspection.")[0]).toBeVisible();
    fireEvent.click(within(insights).getAllByRole("button", { name: "Open evidence record" })[0]);
    expect(onViewEvidence).toHaveBeenCalledWith("event-1");
  });

  it("does not invent achievements for an empty report and labels unsupported answers", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, mode: "abstained", answer: "The report does not contain enough evidence.", citations: [] } : { ...corpus, sources: [], achievements: [], summary: { confirmed: 0, observations: 0, unresolved: 0 } }));
    view();
    await open();
    expect(screen.getByText(/No supported achievements have been extracted/)).toBeVisible();
    expect(screen.queryByText("Confirmed record")).toBeNull();
    submit("Was everything done correctly?");
    expect(await screen.findByText("Insufficient evidence")).toBeVisible();
    expect(screen.getByText("The report does not contain enough evidence.")).toBeVisible();
    expect(screen.queryByText(/inspect exact quotes/)).toBeNull();
  });

  it("labels checked natural-language answers while retaining ordinary exact-source citations", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, answer_kind: "checked", answer: "For the current structured session report: 1 of 2 steps has an operator confirmation." } : corpus));
    view();
    await open();
    submit();
    expect(await screen.findByText("Checked report answer")).toBeVisible();
    expect(screen.getByText(/For the current structured session report: 1 of 2/)).toBeVisible();
    fireEvent.click(screen.getByText("1 source · inspect exact quotes"));
    expect(within(screen.getByLabelText("Report assistant conversation")).getByText("Operator confirmed instrument inspection.")).toBeVisible();
  });

  it("20261007j: shows a refining first answer, then the concise verified answer with the passages behind Show sources", async () => {
    const grounded = { ...answer, answer: "18 months", answer_kind: "grounded", sources_answer: "Relevant recorded evidence:\n\n[1] The recommended calibration interval is 18 months.",
      grounded: { source: "extractive", outcome: "verified", answer: "18 months", verification: { status: "verified", passages: 1 }, claims: [{ text: "18 months", quote: "The recommended calibration interval is 18 months", evidence_ids: ["E1"], title: "IP-300 notes", page: 2 }] } };
    const partial = { ...answer, answer: "Relevant recorded evidence: first text match", refining: true };
    let polls = 0;
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ok: true, job_id: "job-1", status: "running", partial }
      : url.includes("/ask-jobs/") ? (++polls < 2 ? { ok: true, status: "running", partial } : { ok: true, status: "done", answer: grounded }) : corpus));
    view(); await open();
    submit("What is the calibration interval?");
    expect(await screen.findByText("Relevant recorded evidence: first text match")).toBeVisible();
    expect(screen.getByText("Refining with meaning search…")).toBeVisible();
    expect(await screen.findByText("18 months", {}, { timeout: 4000 })).toBeVisible();
    expect(screen.queryByText("Refining with meaning search…")).toBeNull();
    expect(screen.getByText("Answer from the report text · checked")).toBeVisible();
    expect(screen.getByText(/Checked: quote and numbers found in the report/)).toBeVisible();
    fireEvent.click(screen.getByText("Show sources"));
    expect(screen.getByText(/\[1\] The recommended calibration interval is 18 months\./)).toBeVisible();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/ask-jobs/job-1"))).toBe(true);
  });

  it("sends bounded report context, renders exact citations, and opens their evidence", async () => {
    const onViewEvidence = vi.fn();
    view({ onViewEvidence });
    await open();
    submit();
    await screen.findByText(answer.answer);
    const askCall = fetchMock.mock.calls.find(([url]) => url.endsWith("/ask"))!;
    expect(askCall[1].signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(askCall[1].body)).toEqual({ question: "What did I achieve?", mode: "sources", corpus_hash: "report-a", history: [], async: true });
    fireEvent.click(screen.getByText("1 source · inspect exact quotes"));
    const conversation = screen.getByLabelText("Report assistant conversation");
    expect(within(conversation).getByText("[1] Instrument inspection · Page 3")).toBeVisible();
    expect(within(conversation).getByText("Operator confirmed instrument inspection.")).toBeVisible();
    fireEvent.click(within(conversation).getByRole("button", { name: "Open evidence record" }));
    expect(onViewEvidence).toHaveBeenCalledWith("event-1");
    submit("What evidence supports that?");
    await waitFor(() => expect(screen.getAllByText(answer.answer)).toHaveLength(2));
    const requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[1][1].body).history).toEqual([{ question: "What did I achieve?", answer: answer.answer, mode: "sources" }]);
  });

  it.each([
    { status: "partial", mode: "sources", label: "Partial checked answer" },
    { status: "needs_clarification", mode: "sources", label: "Clarification needed" },
    { status: "unsupported", mode: "abstained", label: "Insufficient evidence" },
    { status: undefined, mode: "abstained", label: "Insufficient evidence" },
  ])("labels checked $status results without claiming a complete answer", async ({ status, mode, label }) => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, mode, answer_kind: "checked", checked_status: status, answer: "The checked response preserves its limitations." } : corpus));
    view();
    await open();
    submit();
    expect(await screen.findByText(label)).toBeVisible();
    expect(screen.queryByText("Checked report answer")).toBeNull();
  });

  it("selects installed models and keeps general questions separate from report history", async () => {
    const connected = { ...offline, available: true, message: "Local model connected", models: [{ name: "tiny:latest", size: 500, digest: "a", vision: true }, { name: "small:latest", size: 1000, digest: "b" }], default_model: "tiny:latest" };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => json(url.endsWith("/status") ? connected : url.endsWith("/ask") ? { ...answer, mode: JSON.parse(init!.body as string).mode } : corpus));
    view();
    await open();
    submit();
    await screen.findByText(answer.answer);
    fireEvent.click(screen.getByLabelText("General question"));
    expect(screen.getByLabelText("Local model")).toHaveValue("tiny:latest");
    fireEvent.change(screen.getByLabelText("Local model"), { target: { value: "small:latest" } });
    fireEvent.change(screen.getByLabelText("Ask a general question"), { target: { value: "Explain reflective practice." } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/ }));
    await screen.findByText("General knowledge · no report evidence");
    const requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[1][1].body)).toMatchObject({ mode: "general", model: "small:latest", history: [] });
  });

  it("retains source fallback context across report modes and bounds long excerpts in history", async () => {
    const longAnswer = "Exact recorded source passage. ".repeat(250);
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, answer: longAnswer } : corpus));
    view();
    await open();
    fireEvent.click(screen.getByLabelText("Search with local AI"));
    submit("Which record explains the inspection?");
    await screen.findByLabelText("Report assistant conversation");
    expect(screen.getByText("Report sources")).toBeVisible();
    submit("What should I review about that record?");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"))).toHaveLength(2));
    const requests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"));
    expect(JSON.parse(requests[1][1].body)).toMatchObject({
      mode: "local",
      history: [{ question: "Which record explains the inspection?", answer: longAnswer.slice(0, 6000), mode: "sources" }],
    });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Ask$/ })).toBeDisabled());
    fireEvent.click(screen.getByLabelText("Find in report"));
    submit("Show the same source again.");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"))).toHaveLength(3));
    const last = fetchMock.mock.calls.filter(([url]) => url.endsWith("/ask"))[2];
    expect(JSON.parse(last[1].body).history).toHaveLength(2);
  });

  it("shows an actionable load failure and recovers after refresh", async () => {
    fetchMock.mockResolvedValueOnce(json({ ok: false, error: "The report backend is unavailable." }, 503));
    view();
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The report backend is unavailable.");
    expect(screen.queryByLabelText("Ask about your report")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assistant" }));
    await screen.findByText("Achievements in this report");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a failed question editable without fabricating an answer", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ok: false, error: "The local model ran out of memory." } : corpus, url.endsWith("/ask") ? 503 : 200));
    view();
    await open();
    submit("Explain this result.");
    expect(await screen.findByRole("alert")).toHaveTextContent("The local model ran out of memory.");
    expect(screen.getByLabelText("Ask about your report")).toHaveValue("Explain this result.");
    expect(screen.getByRole("button", { name: /^Ask$/ })).toBeEnabled();
    expect(screen.queryByLabelText("Report assistant conversation")).toBeNull();
  });

  it("aborts a stopped answer and rejects a late response even if transport ignores cancellation", async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementation((url: string) => url.endsWith("/ask") ? new Promise<Response>(done => { resolve = done; }) : Promise.resolve(json(url.endsWith("/status") ? offline : corpus)));
    view();
    await open();
    submit();
    const signal = fetchMock.mock.calls.find(([url]) => url.endsWith("/ask"))![1].signal;
    fireEvent.click(screen.getByRole("button", { name: "Stop answer" }));
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(json(answer)));
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(screen.getByText(/Answer stopped/)).toBeVisible();
    expect(screen.getByRole("button", { name: /^Ask$/ })).toBeEnabled();
  });

  it.each(["source", "close", "reference"])("discards in-flight replies on %s changes", async change => {
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementation((url: string) => url.endsWith("/ask") ? new Promise<Response>(done => { resolve = done; }) : Promise.resolve(json(url.endsWith("/status") ? offline : corpus)));
    const rendered = view();
    await open();
    submit();
    const signal = fetchMock.mock.calls.find(([url]) => url.endsWith("/ask"))![1].signal;
    if (change === "reference") act(() => window.dispatchEvent(new Event("guidance-reference-updated")));
    else rendered.rerender(<ReportAssistant active={change !== "close"} apiBase="http://localhost:8000" contextKey={change === "source" ? "source-b|reference-a|2" : "source-a|reference-a|1"} />);
    await act(async () => resolve(json(answer)));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(screen.queryByText("What did I achieve?")).toBeNull();
  });

  it("rejects unsupported uploads, then uses the new document corpus and clears old answers", async () => {
    const document = { id: "doc-1", name: "Progress.pdf", sha256: "sha", pages: 2, chunks: 3, method: "pdf-text", warnings: ["Only the extracted text is available."] };
    const uploaded = { ...corpus, corpus_hash: "report-b", documents: [document] };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? answer : init?.method === "POST" ? uploaded : corpus));
    view();
    await open();
    submit();
    await screen.findByText(answer.answer);
    const input = screen.getByLabelText("Add a report document");
    fireEvent.change(input, { target: { files: [new File(["<script>bad</script>"], "report.html", { type: "text/html" })] } });
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a PDF");
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/documents"))).toHaveLength(0);
    const file = new File(["%PDF-fixture"], "Progress.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText("Progress.pdf");
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(screen.getByText("Only the extracted text is available.")).toBeVisible();
    const uploadCall = fetchMock.mock.calls.find(([url]) => url.endsWith("/documents"))!;
    expect(uploadCall[1].body.get("file")).toBe(file);
    expect(uploadCall[1].body.has("include_visual_description")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Remove Progress.pdf" }));
    await waitFor(() => expect(screen.queryByText("Progress.pdf")).toBeNull());
    expect(fetchMock.mock.calls.find(([url]) => url.endsWith("/documents/doc-1"))![1].method).toBe("DELETE");
  });

  it("opts into chart and image descriptions and resets the choice for a new report", async () => {
    const rendered = view();
    await open();
    const option = screen.getByRole("checkbox", { name: "Analyze charts and images" });
    expect(option).not.toBeChecked();
    fireEvent.click(option);
    const file = new File(["%PDF-fixture"], "Charts.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Add a report document"), { target: { files: [file] } });
    await screen.findByText("Document added. Your next answer will use the updated sources.");
    const body = fetchMock.mock.calls.find(([url]) => url.endsWith("/documents"))![1].body;
    expect(body.get("include_visual_description")).toBe("true");
    expect(body.get("file")).toBe(file);
    rendered.rerender(<ReportAssistant active apiBase="http://localhost:8000" contextKey="another-report" />);
    await screen.findByText("Achievements in this report");
    expect(screen.getByRole("checkbox", { name: "Analyze charts and images" })).not.toBeChecked();
  });

  it("lets source-mode uploads use the selected vision model while keeping visual analysis opt-in", async () => {
    const connected = { ...offline, available: true, models: [{ name: "tiny:latest", size: 500, digest: "a", vision: true }, { name: "chosen:vision", size: 1000, digest: "b", vision: true }], default_model: "tiny:latest" };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? connected : corpus));
    view();
    await open();
    expect(screen.getByLabelText("Find in report")).toBeChecked();
    expect(screen.queryByLabelText("Local model")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Analyze charts and images" }));
    fireEvent.change(screen.getByLabelText("Local model"), { target: { value: "chosen:vision" } });
    fireEvent.change(screen.getByLabelText("Add a report document"), { target: { files: [new File(["image"], "chart.png", { type: "image/png" })] } });
    await screen.findByText("Document added. Your next answer will use the updated sources.");
    let body = fetchMock.mock.calls.filter(([url]) => url.endsWith("/documents"))[0][1].body;
    expect(body.get("model")).toBe("chosen:vision");
    expect(body.get("include_visual_description")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Analyze charts and images" }));
    fireEvent.change(screen.getByLabelText("Add a report document"), { target: { files: [new File(["text"], "report.txt", { type: "text/plain" })] } });
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/documents"))).toHaveLength(2));
    body = fetchMock.mock.calls.filter(([url]) => url.endsWith("/documents"))[1][1].body;
    expect(body.get("model")).toBe("chosen:vision");
    expect(body.has("include_visual_description")).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add document" })).toBeEnabled());
  });

  it("does not accept an answer for a different corpus or interpret model output as HTML", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/ask") ? { ...answer, corpus_hash: "other-report", answer: "Unrelated achievement" } : corpus));
    view();
    await open();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("The report changed while answering");
    expect(screen.queryByText("Unrelated achievement")).toBeNull();
    const untrustedText = '<img src="x" onerror="alert(1)">';
    fetchMock.mockImplementation(async () => json({ ...answer, answer: untrustedText }));
    submit();
    expect(await screen.findByText(untrustedText)).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("falls back per question when on-device reading fails and keeps the reader for the next question", async () => {
    const { CONSENT_KEY } = await import("@/lib/browserVlm/consent");
    localStorage.setItem(CONSENT_KEY, "yes");
    const task = { ok: true, task_id: "6f1c2c4e-1b7e-4a5e-9a51-0d6f3c2b9e10", system: "s", prompt: "p", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 256, pages: [{ label: "batch.pdf · page 1" }] };
    const visual = { ...answer, mode: "local", answer_kind: "visual", model: "browser:qwen", answer: "Visual reading: 7.26\n\nThe value also appears in the machine-read page text.",
      visual: { corroboration: "ocr-corroborated", pages: [{ document_id: "doc-1", page: 1, label: "batch.pdf · page 1", sha256: "b".repeat(64) }] } };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/visual-task") ? task : url.endsWith("/visual-result") ? visual : url.endsWith("/ask") ? answer : corpus));
    deviceVlm.generate.mockRejectedValueOnce(new Error("Cannot read properties of undefined (reading 'reduce')")).mockResolvedValueOnce({ raw: '{"answer":"7.26"}', elapsed_ms: 2600, prefill_tokens: 900, new_tokens: 30 });
    view(); await open();
    fireEvent.click(screen.getByLabelText("Search with local AI"));
    submit("What pH was recorded for batch B-2284?");
    expect(await screen.findByText(/On-device reading failed for this question \(Cannot read properties of undefined/)).toBeVisible();
    expect(screen.getByText(answer.answer)).toBeVisible();
    submit("What pH was recorded for batch B-2284 again?");
    expect(await screen.findByText(/Visual reading: 7\.26/)).toBeVisible();
    expect(deviceVlm.generate).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/visual-result"))).toHaveLength(1);
    localStorage.removeItem(CONSENT_KEY);
  });

  it("runs every on-device step of a closed-set task, posts all raw outputs, and shows the calibrated confidence", async () => {
    const { CONSENT_KEY } = await import("@/lib/browserVlm/consent");
    localStorage.setItem(CONSENT_KEY, "yes");
    const task = { ok: true, task_id: "6f1c2c4e-1b7e-4a5e-9a51-0d6f3c2b9e11", system: "s1", prompt: "p1", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 64,
      steps: [{ system: "s1", prompt: "p1", max_new_tokens: 64 }, { system: "s2", prompt: "p2", max_new_tokens: 64 }], pages: [{ label: "Evidence at 183.0s" }] };
    const visual = { ...answer, mode: "local", answer_kind: "visual", model: "browser:qwen", answer: "Visual reading (unverified): Yes — a clip applier is visible in this image (listed in both closed-set readings).",
      visual: { corroboration: "visual-only", confidence: "medium", check: { method: "closed-set", detail: "listed in 2 of 2 order-permuted inventories", agreement: "agree" }, pages: [{ document_id: "event:e1", page: 1, label: "Evidence at 183.0s", sha256: "c".repeat(64) }] } };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/visual-task") ? task : url.endsWith("/visual-result") ? visual : url.endsWith("/ask") ? answer : corpus));
    deviceVlm.generate.mockReset();
    deviceVlm.generate.mockResolvedValueOnce({ raw: "grasper, clip applier", elapsed_ms: 900, prefill_tokens: 400, new_tokens: 6 }).mockResolvedValueOnce({ raw: "clip applier", elapsed_ms: 800, prefill_tokens: 400, new_tokens: 4 });
    view(); await open();
    fireEvent.click(screen.getByLabelText("Search with local AI"));
    submit("Is a clip applier visible in this frame?");
    expect(await screen.findByText("Medium confidence")).toBeVisible();
    expect(screen.getByText(/Checked on device: listed in 2 of 2/)).toBeVisible();
    expect(screen.queryByText(/an order-permuted closed-set reading/)).toBeNull();
    // v0.6h: with the on-device model ready, the "no local model" notice is not shown next to it.
    expect(screen.queryByText(/No local model is connected/)).toBeNull();
    expect(deviceVlm.generate.mock.calls.map(([step]) => step.prompt)).toEqual(["p1", "p2"]);
    const posted = JSON.parse(fetchMock.mock.calls.find(([url]) => url.endsWith("/visual-result"))![1].body);
    expect(posted).toMatchObject({ raw: "grasper, clip applier", raws: ["grasper, clip applier", "clip applier"], elapsed_ms: 1700 });
    localStorage.removeItem(CONSENT_KEY);
  });

  it("shows a direct recap-timeline answer from the task endpoint without loading pixels", async () => {
    const { CONSENT_KEY } = await import("@/lib/browserVlm/consent");
    localStorage.setItem(CONSENT_KEY, "yes");
    const timeline = { ...answer, answer_kind: "timeline", answer: "Clipping (Cholec80 phase: clipping and cutting) — according to the video recap (02:48–03:00).", citations: [] };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/visual-task") ? { ok: true, task_id: null, answer: timeline } : url.endsWith("/ask") ? answer : corpus));
    deviceVlm.generate.mockReset();
    view(); await open();
    fireEvent.click(screen.getByLabelText("Search with local AI"));
    submit("Which phase is shown in this frame?");
    expect(await screen.findByText(/according to the video recap/)).toBeVisible();
    expect(screen.getByText("Video recap timeline")).toBeVisible();
    expect(deviceVlm.generate).not.toHaveBeenCalled();
    localStorage.removeItem(CONSENT_KEY);
  });

  it("never ends a slow question in a bare timeout: it shows the stage, then source passages", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/status")) return json(offline);
      if (url.endsWith("/ask")) {
        const body = JSON.parse(String(init?.body));
        if (body.mode === "sources" && body.semantic === false) return json({ ...answer, answer: "Source passages instead." });
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
      }
      return json(corpus);
    });
    view(); await open();
    submit("What did I achieve?");
    expect(await screen.findByText("Finding source passages…")).toBeVisible();
    await act(async () => { vi.advanceTimersByTime(181_000); });
    expect(await screen.findByText("Source passages instead.")).toBeVisible();
    expect(screen.getByText(/did not finish within 3 minutes/)).toBeVisible();
    expect(screen.queryByText(/timed out/i)).toBeNull();
  });

  it("scores likelihood steps on the device and posts the answer log-probabilities as JSON", async () => {
    const { CONSENT_KEY } = await import("@/lib/browserVlm/consent");
    localStorage.setItem(CONSENT_KEY, "yes");
    const task = { ok: true, task_id: "6f1c2c4e-1b7e-4a5e-9a51-0d6f3c2b9e12", system: "s", prompt: "p1", images: ["data:image/jpeg;base64,AA=="], max_new_tokens: 1,
      steps: [{ system: "s", prompt: "p1", max_new_tokens: 1, kind: "score", candidates: { yes: ["yes", "Yes"], no: ["no", "No"] } }, { system: "s", prompt: "p2", max_new_tokens: 1, kind: "score", candidates: { yes: ["yes", "Yes"], no: ["no", "No"] } }], pages: [{ label: "Evidence at 183.0s" }] };
    const visual = { ...answer, mode: "local", answer_kind: "visual", model: "browser:qwen", answer: "Visual reading (unverified): Yes — a clip applier is visible in this image (calibrated likelihood check).",
      visual: { corroboration: "visual-only", confidence: "medium", check: { method: "closed-set", detail: "likelihood-scored frame-card probes", agreement: "agree" }, pages: [] } };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? offline : url.endsWith("/visual-task") ? task : url.endsWith("/visual-result") ? visual : url.endsWith("/ask") ? answer : corpus));
    deviceVlm.generate.mockReset();
    const score = vi.fn().mockResolvedValueOnce({ scores: { yes: -0.05, no: -3.1 }, elapsed_ms: 400, prefill_tokens: 300 }).mockResolvedValueOnce({ scores: { yes: -0.2, no: -1.7 }, elapsed_ms: 380, prefill_tokens: 300 });
    (deviceVlm as unknown as { score: typeof score }).score = score;
    view(); await open();
    fireEvent.click(screen.getByLabelText("Search with local AI"));
    submit("Is a clip applier visible in this frame?");
    expect(await screen.findByText("Medium confidence")).toBeVisible();
    expect(deviceVlm.generate).not.toHaveBeenCalled();
    expect(score.mock.calls.map(([step]) => step.prompt)).toEqual(["p1", "p2"]);
    const posted = JSON.parse(fetchMock.mock.calls.find(([url]) => url.endsWith("/visual-result"))![1].body);
    expect(posted.raws.map((raw: string) => JSON.parse(raw))).toEqual([{ yes: -0.05, no: -3.1 }, { yes: -0.2, no: -1.7 }]);
    localStorage.removeItem(CONSENT_KEY);
  });
});
