import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FrameCardGallery, OnDeviceReaderPanel, type FrameCardView, type ScoredFrame } from "./OnDeviceReader";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn(async () => new Response(null, { status: 404 })) }));

const logit = (p: number) => Math.log(p / (1 - p));
function card(probabilities: Record<string, number>, scene = 2): FrameCardView {
  const instruments: Record<string, number> = {}, anatomy: Record<string, number> = {}, logodds: Record<string, number> = {};
  for (const [item, p] of Object.entries(probabilities)) {
    (item === "liver" || item === "gallbladder" ? anatomy : instruments)[item] = p;
    logodds[item] = logit(p);
  }
  return { page_sha256: "a".repeat(64), model: "browser:test", scene: { surgical: 0.9, logodds: scene }, logodds, instruments, objects: {}, events: {}, anatomy, phase: { label: "unclear", probabilities: {} } };
}
const frame = (label: string, value: FrameCardView, decisions?: ScoredFrame["decisions"]): ScoredFrame =>
  ({ page: { document_id: `event:${label}`, page: 1, sha256: label.padEnd(64, "0"), label }, card: value, decisions, ms: 1400, probes: 18 });

describe("FrameCardGallery", () => {
  it("shows the server's calibrated decisions: seen for Yes, possible for a leaning the check does not confirm, nothing for No", () => {
    render(<FrameCardGallery apiBase="" corpusHash="h" frames={[
      frame("Evidence at 18.8s", card({ hook: 0.004, scissors: 0.3, grasper: 0.7, liver: 0.8, clip_applier: 0.02 }), { hook: "yes", scissors: "no", grasper: "not_confirmed", liver: "not_confirmed", clip_applier: "no" }),
    ]} />);
    const item = screen.getByText("Evidence at 18.8s").closest("li")!;
    // A calibrated Yes is shown even when the raw probability is tiny (the hook is confirmed relative to its own scale).
    expect(within(item).getByText("electrocautery hook · seen")).toBeVisible();
    expect(within(item).getByText("grasper · possible")).toBeVisible();
    expect(within(item).getByText("liver · possible")).toBeVisible();
    expect(within(item).queryByText(/scissors/)).toBeNull();
    expect(within(item).queryByText(/clip applier/)).toBeNull();
  });

  it("orders frames by video time and says when nothing is confirmed", () => {
    render(<FrameCardGallery apiBase="" corpusHash="h" frames={[
      frame("Evidence at 21.7s", card({ hook: 0.01 }), { hook: "not_confirmed" }),
      frame("Evidence at 9.5s", card({ hook: 0.01 }), { hook: "not_confirmed" }),
    ]} />);
    const labels = screen.getAllByText(/^Evidence at /).map(node => node.textContent);
    expect(labels).toEqual(["Evidence at 9.5s", "Evidence at 21.7s"]);
    expect(screen.getAllByText("nothing confirmed")).toHaveLength(2);
  });

  it("makes no item claim on a frame that is not an endoscopic view", () => {
    render(<FrameCardGallery apiBase="" corpusHash="h" frames={[frame("Evidence at 3.0s", card({ grasper: 0.9 }, -6), { grasper: "no" })]} />);
    expect(screen.getByText("Not an endoscopic view")).toBeVisible();
    expect(screen.queryByText(/grasper/)).toBeNull();
  });
});

describe("OnDeviceReaderPanel", () => {
  it("offers the one-time download when off and reports progress over the evidence frames when ready", () => {
    const { rerender } = render(<OnDeviceReaderPanel phase="off" enabled={false} busy={false} downloadMB={853} modelLabel="Qwen3.5-0.8B" license="Apache-2.0" cards={null} onEnable={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Turn on · 853 MB once/ })).toBeEnabled();
    rerender(<OnDeviceReaderPanel phase="ready" enabled busy={false} downloadMB={853} modelLabel="Qwen3.5-0.8B" license="Apache-2.0" cards={{ done: 6, total: 6, avgMs: 1400 }} onEnable={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Ready on this device");
    expect(screen.getByText(/All 6 evidence frames read · about 1.4 s per frame/)).toBeVisible();
  });

  it("lets the user switch between SmolVLM-256M Surgical (136 MB) and Qwen3.5-0.8B (853 MB) in the model selector menu", () => {
    const onSelectModel = vi.fn();
    const models = [
      { key: "smolvlm-256m-surgical", label: "SmolVLM-256M Surgical", downloadMB: 136 },
      { key: "qwen3.5-0.8b", label: "Qwen3.5-0.8B", downloadMB: 853 },
    ];
    render(<OnDeviceReaderPanel phase="off" enabled={false} busy={false} downloadMB={853} modelLabel="Qwen3.5-0.8B" license="Apache-2.0" modelKey="qwen3.5-0.8b" models={models} onSelectModel={onSelectModel} cards={null} onEnable={vi.fn()} onCancel={vi.fn()} />);
    const select = screen.getByLabelText("On-device reader model") as HTMLSelectElement;
    expect(select.value).toBe("qwen3.5-0.8b");
    expect(within(select).getByText("SmolVLM-256M Surgical (136 MB)")).toBeInTheDocument();
    expect(within(select).getByText("Qwen3.5-0.8B (853 MB)")).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "smolvlm-256m-surgical" } });
    expect(onSelectModel).toHaveBeenCalledWith("smolvlm-256m-surgical");
  });
});
