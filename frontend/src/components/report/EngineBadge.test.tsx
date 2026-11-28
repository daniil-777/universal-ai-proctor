import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EngineBadge } from "./ReportAssistant";
import { verificationText, type CloudVerification } from "@/lib/reportEngine";

vi.mock("@/lib/browserVlm/browserVlm", () => ({ checkCapability: async () => ({ ok: true, f16: true }), getBrowserVlm: () => ({ load: vi.fn(), generate: vi.fn(), score: vi.fn(), cancel: vi.fn(), dispose: vi.fn() }) }));

// 20261007l: answers OpenAI read from an attached page image are labelled, never shown as text-verified.
const base: CloudVerification = { status: "partly_verified", passages: 1, claims_total: 1, claims_verified: 1, dropped: [], unsupported_numbers: [], confidence: "high", prose: "model" };
describe("cloud verification badge", () => {
  it("labels a page-image reading as not text-verified", () => {
    render(<EngineBadge answer={{ engine: "openai", model: "gpt-6-luna", verification: { ...base, images: 1, image_claims: 1, ocr_checked: 0, basis: "page_image" } }} />);
    const badge = screen.getByText("Read from the page image (not text-verified)");
    expect(badge.closest("[data-basis]")?.getAttribute("data-basis")).toBe("page_image");
  });
  it("names mixed answers and keeps the text-verified wording otherwise", () => {
    expect(verificationText({ ...base, passages: 2, image_claims: 1, basis: "mixed" })).toBe("Partly verified · 2 passages · 1 read from the page image (not text-verified)");
    expect(verificationText({ ...base, status: "verified", passages: 2, basis: "text", ocr_checked: 1 })).toBe("Verified against 2 passages");
    expect(verificationText({ ...base, status: "verified" })).toBe("Verified against 1 passage");
    expect(verificationText({ ...base, status: "not_verified", basis: "page_image" })).toBe("Not verified");
  });
});
