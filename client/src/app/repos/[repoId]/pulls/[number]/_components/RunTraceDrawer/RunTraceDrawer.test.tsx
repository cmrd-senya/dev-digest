import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/runs.json"; // apps/web/messages/en/runs.json

// Mock the trace hooks so the drawer renders without a query client / SSE.
const TRACE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, cost_usd: 0.0013, findings: 2, grounding: "2/2 passed" },
  prompt_assembly: { system: "You are a reviewer.", skills: "### skill", memory: null, specs: null, user: "Review PR #482" },
  tool_calls: [{ tool: "review_file", args: "src/config.ts", meta: "single-pass", ms: 1200 }],
  raw_output: '{"verdict":"request_changes"}',
  memory_pulled: [{ pr: 471, text: "rate-limit public endpoints" }],
  specs_read: [],
  log: [
    { t: "00.10", kind: "info", msg: "Starting review with agent Security" },
    { t: "00.90", kind: "result", msg: "Citation grounding: 2/2 passed" },
  ],
};

// Mutable so a test can serve a legacy trace (no stats.cost_usd).
const current = vi.hoisted(() => ({ trace: null as RunTrace | null }));
vi.mock("../../../../../../../lib/hooks/trace", () => ({
  useRunTrace: () => ({ data: current.trace, isLoading: false }),
}));
vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useRunEvents: () => ({ events: [], running: false }),
}));

import RunTraceDrawer from "./RunTraceDrawer";

afterEach(() => {
  cleanup();
  current.trace = TRACE;
});
current.trace = TRACE;

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <div data-theme="dark">{ui}</div>
    </NextIntlClientProvider>,
  );
}

describe("A5 Run Trace drawer (smoke)", () => {
  it("renders the trace tabs and stats", () => {
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Stats")).toBeInTheDocument();
    expect(screen.getByText("2/2 passed")).toBeInTheDocument();
    expect(screen.getByText("Tool calls")).toBeInTheDocument();
  });

  it("switches to the live log tab", () => {
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    fireEvent.click(screen.getByText("log"));
    // LiveLogStream renders its filter input
    expect(screen.getByPlaceholderText("Filter log…")).toBeInTheDocument();
  });

  it("shows tokens and the run cost in the stats tiles", () => {
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    expect(screen.getByText("12K→1.5K")).toBeInTheDocument();
    expect(screen.getByText("COST")).toBeInTheDocument();
    expect(screen.getByText("$0.0013")).toBeInTheDocument();
  });

  it("a legacy trace without cost shows a dash, not $0.00", () => {
    const { cost_usd: _drop, ...legacyStats } = TRACE.stats;
    current.trace = { ...TRACE, stats: legacyStats };
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    expect(screen.getByText("COST")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("shows the Project context block with tokens, read and missing specs (AC-44 … AC-46)", () => {
    const specs = '<untrusted source="spec-0">\npath: specs/a.md\n\nRate limits MUST return 429\n</untrusted>';
    current.trace = {
      ...TRACE,
      prompt_assembly: { ...TRACE.prompt_assembly, specs, specs_tokens: 321 },
      specs_read: ["specs/a.md"],
      specs_missing: ["specs/gone.md"],
    };
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    fireEvent.click(screen.getByText("Prompt assembly"));
    const label = screen.getByText("Project context — attached specs (untrusted)");
    expect(screen.getByText("+321 tokens")).toBeInTheDocument();
    expect(screen.getByText("Specs read")).toBeInTheDocument();
    expect(screen.getByText("specs/a.md")).toBeInTheDocument();
    expect(screen.getByText("Specs missing")).toBeInTheDocument();
    expect(screen.getByText("specs/gone.md")).toBeInTheDocument();
    fireEvent.click(label);
    expect(screen.getByText(/Rate limits MUST return 429/)).toBeInTheDocument();
  });

  it("a legacy trace without specs_missing / specs_tokens renders without those rows (AC-47)", () => {
    renderWithIntl(<RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />);
    expect(screen.getByText("Specs read")).toBeInTheDocument();
    expect(screen.queryByText("Specs missing")).not.toBeInTheDocument();
    expect(screen.queryByText("Project context — attached specs (untrusted)")).not.toBeInTheDocument();
  });
});
