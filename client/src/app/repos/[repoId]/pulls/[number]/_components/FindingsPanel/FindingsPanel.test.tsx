import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord, Severity } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useFindingAction: () => ({ mutate, isPending: false }),
}));

import { FindingsPanel } from "./FindingsPanel";

afterEach(() => {
  cleanup();
  mutate.mockReset();
});

function finding(id: string, severity: Severity, title: string, confidence = 0.95): FindingRecord {
  return {
    id,
    severity,
    category: "security",
    title,
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "A secret is committed.",
    suggestion: null,
    confidence,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
  };
}

const FINDINGS: FindingRecord[] = [finding("f1", "CRITICAL", "Hardcoded secret")];

const MIXED: FindingRecord[] = [
  finding("c1", "CRITICAL", "Crit one"),
  finding("c2", "CRITICAL", "Crit two"),
  finding("w1", "WARNING", "Shaky warning", 0.4),
  finding("s1", "SUGGESTION", "Nice to have"),
];
const ALL_TITLES = ["Crit one", "Crit two", "Shaky warning", "Nice to have"];

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const counter = (level: string) =>
  within(screen.getByRole("group", { name: "Filter findings by severity" })).getByRole("button", {
    name: new RegExp(`\\b${level}\\b`),
  });
const titlesShown = () => ALL_TITLES.filter((t) => screen.queryByText(t));

describe("FindingsPanel (smoke)", () => {
  it("renders the toolbar + a finding card", () => {
    renderWithIntl(<FindingsPanel findings={FINDINGS} prId="pr1" />);
    expect(screen.getByText("Hide low confidence")).toBeInTheDocument();
    expect(screen.getByText("Hardcoded secret")).toBeInTheDocument();
  });

  it("shows the empty state when nothing matches", () => {
    renderWithIntl(<FindingsPanel findings={[]} prId="pr1" />);
    expect(screen.getByText("No findings match")).toBeInTheDocument();
  });
});

describe("FindingsPanel severity counters", () => {
  it("shows a count per level matching the list", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    expect(counter("CRITICAL")).toHaveTextContent("2CRITICAL");
    expect(counter("WARNING")).toHaveTextContent("1WARNING");
    expect(counter("SUGGESTION")).toHaveTextContent("1SUGGESTION");
    expect(titlesShown()).toEqual(ALL_TITLES);
  });

  it("shows 0 for a level without findings", () => {
    renderWithIntl(<FindingsPanel findings={MIXED.filter((f) => f.severity !== "SUGGESTION")} prId="pr1" />);
    expect(counter("SUGGESTION")).toHaveTextContent("0SUGGESTION");
  });

  it("filters by the clicked level, moves to another level, and clears on a second click", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);

    fireEvent.click(counter("CRITICAL"));
    expect(titlesShown()).toEqual(["Crit one", "Crit two"]);
    expect(counter("CRITICAL")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(counter("WARNING"));
    expect(titlesShown()).toEqual(["Shaky warning"]);
    expect(counter("WARNING")).toHaveAttribute("aria-pressed", "true");
    expect(counter("CRITICAL")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(counter("WARNING"));
    expect(titlesShown()).toEqual(ALL_TITLES);
    for (const level of ["CRITICAL", "WARNING", "SUGGESTION"]) {
      expect(counter(level)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("combines the severity filter with hide low confidence", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.click(counter("WARNING"));
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText("No findings match")).toBeInTheDocument();
    // Counts describe the whole run, not the current view.
    expect(counter("WARNING")).toHaveTextContent("1WARNING");
  });

  it("does not trigger any finding action when a counter is clicked", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.click(counter("CRITICAL"));
    fireEvent.click(counter("CRITICAL"));
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("FindingsPanel keyboard shortcuts", () => {
  it("accepts the focused finding with a and dismisses it with d", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.keyDown(window, { key: "a" });
    expect(mutate).toHaveBeenLastCalledWith({ findingId: "c1", action: "accept", prId: "pr1" });
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "d" });
    expect(mutate).toHaveBeenLastCalledWith({ findingId: "c2", action: "dismiss", prId: "pr1" });
  });

  it("ignores Ctrl/Cmd+A (select all)", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "a", metaKey: true });
    expect(mutate).not.toHaveBeenCalled();
  });

  it("acts only in the panel whose shortcuts are enabled", () => {
    renderWithIntl(
      <>
        <FindingsPanel findings={[finding("x1", "CRITICAL", "Run one")]} prId="pr1" shortcutsEnabled={false} />
        <FindingsPanel findings={[finding("y1", "CRITICAL", "Run two")]} prId="pr1" />
      </>,
    );
    fireEvent.keyDown(window, { key: "a" });
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith({ findingId: "y1", action: "accept", prId: "pr1" });
  });
});
