import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineToggle } from "./EngineToggle";
import { ReportAssistant } from "./ReportAssistant";
import { resetReportEngineStore, type EngineState, type ReportEngine } from "@/lib/reportEngine";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: fetchMock }));
vi.mock("@/lib/browserVlm/browserVlm", () => ({ checkCapability: async () => ({ ok: true, f16: true }), getBrowserVlm: () => ({ load: vi.fn(), generate: vi.fn(), score: vi.fn(), cancel: vi.fn(), dispose: vi.fn() }) }));

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const corpus = { ok: true, corpus_hash: "report-a", documents: [], sources: [{ id: "step-1", title: "Clipping", text: "Clips applied at 02:48.", kind: "step", provenance: "Manual confirmation" }], achievements: [], summary: { confirmed: 1, observations: 0, unresolved: 2 }, limitations: [] };
const ready = { engine: "openai", model: "gpt-6-luna", configured: true, state: "ready", message: "ready" };
const unavailable = { engine: "openai", model: "gpt-6-luna", configured: true, state: "unavailable", reason: "quota", retry_in_s: 540, message: "Cloud analysis unavailable — credits or connection" };
const status = (cloud: object = ready, extra: object = {}) => ({ ok: true, available: false, models: [], recommended_model: "x", default_model: "", endpoint: "", message: "No local models.", cloud, ...extra });
const deviceAnswer = { ok: true, answer: "Relevant recorded evidence: Clips applied at 02:48.", mode: "sources", corpus_hash: "report-a", citations: [], elapsed_ms: 3, warnings: [], engine: "device" };
const cloudAnswer = { ok: true, answer: "Clips were applied at 02:48.", mode: "sources", answer_kind: "extractive", corpus_hash: "report-a", model: "gpt-6-luna", elapsed_ms: 900, warnings: [], engine: "openai",
  citations: [{ source_id: "step-1", title: "Clipping", quote: "Clips applied at 02:48", provenance: "Manual confirmation · cited as E1" }],
  verification: { status: "verified", passages: 2, claims_total: 2, claims_verified: 2, dropped: [], unsupported_numbers: [], confidence: "high", prose: "model" } };

beforeEach(() => { fetchMock.mockReset(); window.localStorage.clear(); resetReportEngineStore(); });
afterEach(() => { vi.restoreAllMocks(); });

function Harness({ initial = "device" as ReportEngine, states = { device: "ready", openai: "ready" } as Record<ReportEngine, EngineState>, onRetry = vi.fn() }) {
  const [value, setValue] = useState<ReportEngine>(initial);
  return <EngineToggle value={value} onChange={setValue} states={states} onRetry={onRetry} />;
}

describe("EngineToggle", () => {
  it("renders an accessible radiogroup with both engines, their subtitles and states", () => {
    render(<Harness states={{ device: "ready", openai: "loading" }} />);
    const group = screen.getByRole("radiogroup", { name: "Analysis engine" });
    const [device, openai] = within(group).getAllByRole("radio");
    expect(device).toHaveAccessibleName(/Cueveris on-device/);
    expect(device).toHaveAttribute("aria-checked", "true");
    expect(device).toHaveAttribute("tabindex", "0");
    expect(openai).toHaveAttribute("aria-checked", "false");
    expect(openai).toHaveAttribute("tabindex", "-1");
    expect(device).toHaveAccessibleDescription(/private · runs in your browser.*Ready/);
    expect(openai).toHaveAccessibleDescription(/cloud · deeper reasoning.*Loading/);
    expect(screen.queryByText("Selected report text and page images are sent to OpenAI.")).toBeNull();
  });
  it("supports arrow keys (wrapping), Home and End with selection following focus", () => {
    render(<Harness />);
    const [device, openai] = screen.getAllByRole("radio");
    device.focus();
    fireEvent.keyDown(device, { key: "ArrowRight" });
    expect(openai).toHaveAttribute("aria-checked", "true");
    expect(openai).toHaveFocus();
    expect(screen.getByText("Selected report text and page images are sent to OpenAI.")).toBeVisible();
    fireEvent.keyDown(openai, { key: "ArrowRight" });
    expect(device).toHaveAttribute("aria-checked", "true");
    expect(device).toHaveFocus();
    fireEvent.keyDown(device, { key: "End" });
    expect(openai).toHaveFocus();
    fireEvent.keyDown(openai, { key: "Home" });
    expect(device).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(device, { key: "ArrowUp" });
    expect(openai).toHaveAttribute("aria-checked", "true");
  });
  it("shows the clean unavailable state with a token-free retry and no technical error", () => {
    const onRetry = vi.fn();
    render(<Harness initial="openai" states={{ device: "ready", openai: "unavailable" }} onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent("Cloud analysis unavailable — credits or connection");
    expect(screen.getByRole("status").textContent).not.toMatch(/429|quota|insufficient/i);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("ReportAssistant engine choice", () => {
  const view = () => render(<ReportAssistant active apiBase="http://localhost:8000" contextKey="source-a|reference-a|1" />);
  async function open() { fireEvent.click(screen.getByRole("button", { name: "Open assistant" })); await screen.findByRole("radiogroup", { name: "Analysis engine" }); }
  function submit(text = "When were the clips applied?") {
    fireEvent.change(screen.getByLabelText("Ask about your report"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/ }));
  }
  it("defaults to on-device, persists the OpenAI choice (browser + session) and sends it with questions", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? status() : url.endsWith("/ask") ? cloudAnswer : url.endsWith("/report-engine") ? { ok: true, report_engine: "openai", saved: true } : corpus));
    view(); await open();
    expect(screen.getByRole("radio", { name: /Cueveris on-device/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /OpenAI/ }));
    expect(window.localStorage.getItem("cueveris.report-engine")).toBe("openai");
    const put = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/preferences/report-engine"));
    expect(put?.[1]).toMatchObject({ method: "PUT" });
    expect(JSON.parse(put![1].body)).toEqual({ report_engine: "openai" });
    expect(screen.getByText("Selected report text and page images are sent to OpenAI.")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Answer mode" })).toBeNull();
    submit();
    expect(await screen.findByText("Clips were applied at 02:48.")).toBeVisible();
    const ask = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/ask"));
    expect(JSON.parse(ask![1].body)).toMatchObject({ engine: "openai", mode: "sources" });
    expect(screen.getByText("OpenAI · gpt-6-luna")).toBeVisible();
    expect(screen.getByText("Verified against 2 passages")).toBeVisible();
    expect(screen.getByText("OpenAI report analysis")).toBeVisible();
  });
  it("adopts the engine saved for this session on the server", async () => {
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? status(ready, { report_engine: "openai", report_engine_saved: true }) : corpus));
    view(); await open();
    await waitFor(() => expect(screen.getByRole("radio", { name: /OpenAI/ })).toHaveAttribute("aria-checked", "true"));
  });
  it("shows the server fallback with the inline notice and the on-device badge when OpenAI fails mid-answer", async () => {
    window.localStorage.setItem("cueveris.report-engine", "openai"); resetReportEngineStore();
    const fallback = { ...deviceAnswer, engine_fallback: { from: "openai", reason: "quota", notice: "OpenAI unavailable — answered on device." }, warnings: ["OpenAI unavailable — answered on device."], cloud: unavailable };
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? status() : url.endsWith("/ask") ? fallback : corpus));
    view(); await open(); submit();
    expect(await screen.findByText("OpenAI unavailable — answered on device.")).toBeVisible();
    expect(screen.getAllByText("OpenAI unavailable — answered on device.")).toHaveLength(1);
    expect(screen.getByText("Cueveris on-device", { selector: ".ra-engine-badge" })).toBeVisible();
    // The answer's cloud status flips the toggle to the clean unavailable state.
    expect(await screen.findByText(/Cloud analysis unavailable — credits or connection/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/insufficient_quota|429|no credits/i);
  });
  it("answers on device directly when OpenAI is already known to be unavailable, and retry asks the server without a question", async () => {
    window.localStorage.setItem("cueveris.report-engine", "openai"); resetReportEngineStore();
    fetchMock.mockImplementation(async (url: string) => json(url.endsWith("/status") ? status(unavailable) : url.endsWith("/ask") ? deviceAnswer : url.endsWith("/cloud/retry") ? { ok: true, cloud: ready } : corpus));
    view(); await open();
    expect(screen.getByRole("radio", { name: /OpenAI/ })).toHaveAccessibleDescription(/Unavailable/);
    submit();
    expect(await screen.findByText(deviceAnswer.answer)).toBeVisible();
    const ask = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/ask"));
    expect(JSON.parse(ask![1].body)).not.toHaveProperty("engine");
    expect(screen.getByText("OpenAI unavailable — answered on device.")).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry" })); });
    await waitFor(() => expect(screen.getByRole("radio", { name: /OpenAI/ })).toHaveAccessibleDescription(/Ready/));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/ask"))).toHaveLength(1);
  });
});
