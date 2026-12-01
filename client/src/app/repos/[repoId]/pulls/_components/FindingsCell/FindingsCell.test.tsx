import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFindingPreview, PrFindingsSummary } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/prReview.json";
import { FindingsCell } from "./FindingsCell";
import { CLOSE_DELAY_MS } from "./constants";
import { lineRange, placePreview, previewFor, severityEntries } from "./helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function item(id: string, severity: PrFindingPreview["severity"], o: Partial<PrFindingPreview> = {}): PrFindingPreview {
  return {
    id,
    severity,
    title: `${severity} ${id}`,
    category: "security",
    file: "src/config.ts",
    start_line: 12,
    end_line: 12,
    confidence: 0.9,
    rationale: "A **literal** key is committed.",
    agent_name: "Security Reviewer",
    ...o,
  };
}

const SUMMARY: PrFindingsSummary = {
  CRITICAL: 1,
  WARNING: 2,
  SUGGESTION: 0,
  runs: 2,
  preview: [item("c1", "CRITICAL"), item("w1", "WARNING", { start_line: 40, end_line: 44 }), item("w2", "WARNING")],
};

function renderCell(summary: PrFindingsSummary | null | undefined, onRowClick = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {/* The real row navigates on click; the cell must not trigger it. */}
      <div onClick={onRowClick}>
        <FindingsCell summary={summary} />
      </div>
    </NextIntlClientProvider>,
  );
  return { onRowClick };
}

/** The icon (hover target) of one level inside the cell. */
function icon(severity: string): HTMLElement {
  const el = screen.getByTestId("findings-cell").querySelector(`[data-severity="${severity}"]`);
  if (!el) throw new Error(`no ${severity} icon`);
  return el as HTMLElement;
}

const titlesIn = (el: HTMLElement) =>
  ["CRITICAL c1", "WARNING w1", "WARNING w2"].filter((t) => el.textContent?.includes(t));

describe("FindingsCell", () => {
  it("shows one icon + count per non-zero level, omitting zero levels", () => {
    renderCell(SUMMARY);
    const levels = [...screen.getByTestId("findings-cell").querySelectorAll("[data-severity]")].map((el) => [
      el.getAttribute("data-severity"),
      el.textContent,
    ]);
    expect(levels).toEqual([
      ["CRITICAL", "1"],
      ["WARNING", "2"],
    ]);
  });

  it.each([
    ["never reviewed", null],
    ["no data", undefined],
    ["latest runs found nothing", { CRITICAL: 0, WARNING: 0, SUGGESTION: 0, runs: 1, preview: [] }],
  ])("shows a dash when %s", (_label, summary) => {
    renderCell(summary as PrFindingsSummary | null | undefined);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByTestId("findings-cell")).toBeNull();
  });

  it("hovering WARNING shows only the warnings", () => {
    renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("WARNING"));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveAttribute("data-severity", "WARNING");
    expect(tip).toHaveTextContent("2 warning findings in the latest 2 runs");
    expect(titlesIn(tip)).toEqual(["WARNING w1", "WARNING w2"]);
    expect(tip).toHaveTextContent("src/config.ts:40-44");
    expect(tip).toHaveTextContent("by Security Reviewer");
    // Markdown markers are stripped from the rationale.
    expect(tip).toHaveTextContent("A literal key is committed.");
  });

  it("hovering CRITICAL shows only the criticals", () => {
    renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("CRITICAL"));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("1 critical finding in the latest 2 runs");
    expect(titlesIn(tip)).toEqual(["CRITICAL c1"]);
  });

  it("moving from one icon to another switches the preview and the highlight, without style warnings", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("CRITICAL"));
    expect(icon("CRITICAL").style.backgroundColor).not.toBe("transparent");
    fireEvent.mouseLeave(icon("CRITICAL"));
    fireEvent.mouseEnter(icon("WARNING"));
    const tips = screen.getAllByRole("tooltip");
    expect(tips).toHaveLength(1);
    expect(titlesIn(tips[0]!)).toEqual(["WARNING w1", "WARNING w2"]);
    expect(icon("CRITICAL").style.backgroundColor).toBe("transparent");
    expect(icon("WARNING")).toHaveAttribute("aria-describedby", tips[0]!.id);
    expect(error).not.toHaveBeenCalled();
  });

  it("opens on keyboard focus of an icon and says 'in this run' for a single run", () => {
    renderCell({ ...SUMMARY, runs: 1 });
    fireEvent.focus(icon("CRITICAL"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("1 critical finding in this run");
  });

  it("tells how many findings of that level the capped preview leaves out", () => {
    renderCell({ ...SUMMARY, WARNING: 30 });
    fireEvent.mouseEnter(icon("WARNING"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("+28 more — open the PR to see all");
  });

  it("stays open while the pointer moves into the preview, closes after leaving both", () => {
    vi.useFakeTimers();
    renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("WARNING"));
    fireEvent.mouseLeave(icon("WARNING"));
    fireEvent.mouseEnter(screen.getByRole("tooltip"));
    act(() => vi.advanceTimersByTime(CLOSE_DELAY_MS * 2));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.mouseLeave(screen.getByRole("tooltip"));
    act(() => vi.advanceTimersByTime(CLOSE_DELAY_MS + 1));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes on Escape", () => {
    renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("CRITICAL"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not open the PR when an icon or the preview is clicked", () => {
    const { onRowClick } = renderCell(SUMMARY);
    fireEvent.mouseEnter(icon("WARNING"));
    fireEvent.click(icon("WARNING"));
    fireEvent.click(screen.getByRole("tooltip"));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe("FindingsCell helpers", () => {
  it("severityEntries keeps display order and drops zeros", () => {
    expect(severityEntries({ ...SUMMARY, SUGGESTION: 4, WARNING: 0 })).toEqual([
      ["CRITICAL", 1],
      ["SUGGESTION", 4],
    ]);
    expect(severityEntries(null)).toEqual([]);
  });

  it("previewFor keeps only one level, in API order", () => {
    expect(previewFor(SUMMARY, "WARNING").map((f) => f.id)).toEqual(["w1", "w2"]);
    expect(previewFor(SUMMARY, "SUGGESTION")).toEqual([]);
  });

  it("lineRange prints a single line or a range", () => {
    expect(lineRange(7, 7)).toBe("7");
    expect(lineRange(7, 9)).toBe("7-9");
  });

  it("placePreview opens below when there is room, above near the bottom, clamped horizontally", () => {
    const viewport = { width: 1000, height: 800 };
    expect(placePreview({ top: 100, bottom: 130, left: 200 }, viewport)).toEqual({ left: 200, top: 138 });
    expect(placePreview({ top: 700, bottom: 730, left: 200 }, viewport)).toEqual({ left: 200, bottom: 108 });
    expect(placePreview({ top: 100, bottom: 130, left: 900 }, viewport).left).toBe(1000 - 360 - 8);
  });
});
