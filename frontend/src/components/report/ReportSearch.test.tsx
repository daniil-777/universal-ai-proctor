import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EvidencePagePreview, ReportSearchControls, RetrievalNote, type RetrievalInfo, type SemanticStatus } from "./ReportSearch";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: fetchMock }));
const ready: SemanticStatus = { available: true, model: "local-embedding", modalities: ["text", "image"] };
const retrieval: RetrievalInfo = { active: true, mode: "hybrid", text_items: 5, image_items: 1, indexed_text_items: 5, indexed_image_items: 1, cache_hits: 0, embedded_items: 6, elapsed_ms: 32, warnings: [] };
const page = { document_id: "doc/a", page: 2, sha256: "a".repeat(64), label: "Progress chart · Page 2", width: 640, height: 800 };
const imageResponse = () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png" } });
const createObjectURL = vi.fn((_blob: Blob | MediaSource) => "blob:retained-page");
const revokeObjectURL = vi.fn((_url: string) => {});
beforeEach(() => {
  fetchMock.mockReset();
  createObjectURL.mockClear(); revokeObjectURL.mockClear();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = (blob: Blob | MediaSource) => createObjectURL(blob) as string;
    static revokeObjectURL = (url: string) => { revokeObjectURL(url); };
  });
});
afterEach(() => vi.unstubAllGlobals());
const controls = (props: Partial<Parameters<typeof ReportSearchControls>[0]> = {}) => <ReportSearchControls status={ready} enabled busy={false} searching={false} onChange={vi.fn()} {...props} />;
const preview = (corpusHash = "current-report") => <EvidencePagePreview page={page} apiBase="http://localhost:8101" corpusHash={corpusHash} />;
const openPreview = () => fireEvent.click(screen.getByText(page.label));

describe("report search controls", () => {
  it("distinguishes runtime readiness from actual preparation and lets the reader choose text search", () => {
    const onChange = vi.fn();
    const view = render(controls({ onChange }));
    expect(screen.getByRole("status")).toHaveTextContent("Ready");
    expect(screen.getByRole("switch", { name: "Search by meaning" })).toBeChecked();
    expect(screen.getByText("Charts & pages")).toBeVisible();
    expect(screen.queryByText(/Preparing search/)).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(false);
    view.rerender(controls({ enabled: false }));
    expect(screen.getByRole("status")).toHaveTextContent("Text search");
    view.rerender(controls({ searching: true, busy: true }));
    expect(screen.getByRole("status")).toHaveTextContent("Preparing search");
    expect(screen.getByRole("switch")).toBeDisabled();
  });

  it("does not claim readiness when unavailable, and explains the text fallback", () => {
    render(controls({ status: { ...ready, available: false, reason: "The search model is not installed." } }));
    expect(screen.getByRole("status")).toHaveTextContent("Unavailable");
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.queryByText("Charts & pages")).toBeNull();
    fireEvent.click(screen.getByText("Search details"));
    expect(screen.getByText("The search model is not installed.")).toBeVisible();
  });

  it("shows the server's first-time preparation hint only when that runtime supplies it and search is enabled", () => {
    const hint = "First-time page indexing can take up to 90 seconds on this server. Indexed pages are reused.";
    const view = render(controls());
    expect(screen.queryByText(hint)).toBeNull();
    view.rerender(controls({ status: { ...ready, indexing_hint: hint } }));
    expect(screen.getByText(hint)).toBeVisible();
    view.rerender(controls({ status: { ...ready, indexing_hint: hint }, enabled: false }));
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("shows the server-reported fallback and clears that state only for a new search or a new result", () => {
    const view = render(controls({ lastRetrieval: { ...retrieval, active: false, mode: "fallback", warnings: ["The search request timed out."] } }));
    expect(screen.getByRole("status")).toHaveTextContent("Using text matches");
    fireEvent.click(screen.getByText("Search details"));
    expect(screen.getByText("The search request timed out.")).toBeVisible();
    view.rerender(controls({ lastRetrieval: retrieval }));
    expect(screen.getByRole("status")).toHaveTextContent("Ready");
  });

  it.each([
    [true, "hybrid", "Text + meaning"],
    [false, "hybrid", "Text matches"],
    [false, "fallback", "Text matches · fallback"],
    [false, "bm25", "Text matches"],
  ] as const)("labels answer retrieval from active=%s, mode=%s", (active, mode, label) => {
    render(<RetrievalNote retrieval={{ ...retrieval, active, mode }} />);
    expect(screen.getByText(label)).toBeVisible();
    expect(!!screen.queryByText(/Related-match search was unavailable for this answer/)).toBe(mode === "fallback");
  });
});

describe("retained evidence previews", () => {
  it("loads on opening with every evidence identity field and releases its image on closing", async () => {
    fetchMock.mockResolvedValue(imageResponse());
    render(preview());
    expect(fetchMock).not.toHaveBeenCalled();
    openPreview();
    const image = await screen.findByRole("img", { name: `${page.label}, original source page` });
    expect(image).toHaveAttribute("src", "blob:retained-page");
    const [url, options] = fetchMock.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/api/assistant/pages");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ document_id: page.document_id, page: "2", sha256: page.sha256, corpus_hash: "current-report" });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    fireEvent.click(screen.getByText(page.label));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:retained-page"));
    expect(options.signal.aborted).toBe(true);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it.each([
    [404, "This page image is no longer retained."],
    [409, "The report changed."],
    [503, "The page preview could not be loaded."],
  ])("makes an HTTP %s preview failure actionable without displaying an image", async (status, message) => {
    fetchMock.mockResolvedValue(new Response("", { status }));
    render(preview()); openPreview();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(createObjectURL).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(imageResponse());
    fireEvent.click(screen.getByRole("button", { name: "Retry preview" }));
    expect(await screen.findByRole("img")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rejects a non-image response", async () => {
    fetchMock.mockResolvedValue(new Response("<html>Not an image</html>", { headers: { "Content-Type": "text/html" } }));
    render(preview()); openPreview();
    expect(await screen.findByRole("alert")).toHaveTextContent("The server did not return a supported page image.");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("aborts on unmount and ignores a late response when transport ignores cancellation", async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    const view = render(preview()); openPreview();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const signal = fetchMock.mock.calls[0][1].signal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(imageResponse()));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("revokes an old image and requires the new corpus identity after the report changes", async () => {
    fetchMock.mockResolvedValueOnce(imageResponse()).mockResolvedValueOnce(new Response("", { status: 409 }));
    const view = render(preview()); openPreview();
    await screen.findByRole("img");
    view.rerender(preview("replaced-report"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The report changed.");
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get("corpus_hash")).toBe("replaced-report");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:retained-page");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
