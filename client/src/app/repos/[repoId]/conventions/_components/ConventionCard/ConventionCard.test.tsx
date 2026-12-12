import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ConventionCandidate } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/conventions.json";
import { ConventionCard } from "./ConventionCard";
import { confidencePct, evidenceLabel, evidenceUrl } from "./helpers";

const C: ConventionCandidate = {
  id: "c1",
  rule: "Throw NotFoundError when a row is missing",
  category: "error handling",
  evidence_path: "src/api/users.ts",
  evidence_snippet: "if (!row) throw new NotFoundError();",
  evidence_start_line: 23,
  evidence_end_line: 31,
  confidence: 0.91,
  accepted: false,
  status: "pending",
  created_at: "2026-12-06T10:00:00.000Z",
};
const REPO = { owner: "acme", name: "payments-api", default_branch: "main" };

function renderCard(c: ConventionCandidate = C, onChange = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ conventions: messages }}>
      <ConventionCard convention={c} repo={REPO} onChange={onChange} />
    </NextIntlClientProvider>,
  );
  return onChange;
}

afterEach(cleanup);

describe("ConventionCard", () => {
  it("shows the rule, evidence linking to GitHub, snippet and confidence", () => {
    renderCard();
    expect(screen.getByText(C.rule)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /src\/api\/users\.ts:23-31/ });
    expect(link).toHaveAttribute("href", "https://github.com/acme/payments-api/blob/main/src/api/users.ts#L23-L31");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText(C.evidence_snippet)).toBeInTheDocument();
    expect(screen.getByText("91% confidence")).toBeInTheDocument();
  });

  it("accepts, rejects, and toggles an active choice back to pending", () => {
    const onChange = renderCard();
    fireEvent.click(screen.getByRole("button", { name: /Accept/ }));
    expect(onChange).toHaveBeenLastCalledWith({ status: "accepted" });
    fireEvent.click(screen.getByRole("button", { name: /Reject/ }));
    expect(onChange).toHaveBeenLastCalledWith({ status: "rejected" });

    cleanup();
    const again = renderCard({ ...C, status: "accepted", accepted: true });
    expect(screen.getAllByText("Accepted").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Accept/ }));
    expect(again).toHaveBeenLastCalledWith({ status: "pending" });
  });

  it("edits the rule text and saves only a changed, non-empty value", () => {
    const onChange = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: /Save/ })).toBeDisabled();
    fireEvent.change(box, { target: { value: "Always throw NotFoundError" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(onChange).toHaveBeenCalledWith({ rule: "Always throw NotFoundError" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("ConventionCard helpers", () => {
  it("formats single-line and unknown ranges", () => {
    expect(evidenceLabel({ ...C, evidence_end_line: 23 })).toBe("src/api/users.ts:23");
    expect(evidenceLabel({ ...C, evidence_start_line: null, evidence_end_line: null })).toBe("src/api/users.ts");
    expect(evidenceUrl(REPO, { ...C, evidence_path: "a b/c#d.ts", evidence_end_line: 23 })).toBe(
      "https://github.com/acme/payments-api/blob/main/a%20b/c%23d.ts#L23",
    );
    expect(confidencePct(1.4)).toBe(100);
  });
});
