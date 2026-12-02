import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReviewRecord } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";

vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useDeleteReview: () => ({ mutate: vi.fn(), isPending: false }),
  useFindingAction: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { ReviewRunAccordion } from "./ReviewRunAccordion";

afterEach(cleanup);

const REVIEW: ReviewRecord = {
  id: "rv1",
  pr_id: "pr1",
  agent_id: "ag1",
  run_id: "run1",
  agent_name: "Security Reviewer",
  kind: "review",
  verdict: "request_changes",
  summary: "Two critical exposures.",
  score: 38,
  model: "gpt-4.1",
  created_at: "2026-06-13T20:52:51Z",
  cost_usd: 0.0013,
  tokens_in: 8212,
  tokens_out: 1304,
  findings: [],
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("ReviewRunAccordion run cost", () => {
  it("shows the run cost in the header without toggling the run on click", () => {
    renderWithIntl(<ReviewRunAccordion review={REVIEW} prId="pr1" />);
    const badge = screen.getByTestId("run-cost");
    expect(badge).toHaveTextContent("$0.0013");
    expect(badge).toHaveAttribute("title", "$0.0013 · 8,212 in → 1,304 out");

    fireEvent.click(badge);
    expect(screen.queryByText("Two critical exposures.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Security Reviewer"));
    expect(screen.getByText("Two critical exposures.")).toBeInTheDocument();
  });

  it("reports activation when the run is opened, not when it is closed", () => {
    const onActivate = vi.fn();
    renderWithIntl(<ReviewRunAccordion review={REVIEW} prId="pr1" onActivate={onActivate} />);
    // Once open, the verdict banner repeats the agent name: the header comes first.
    const header = () => screen.getAllByText("Security Reviewer")[0]!;
    fireEvent.click(header());
    expect(onActivate).toHaveBeenCalledTimes(1);
    fireEvent.click(header());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("a review without run cost data shows a dash", () => {
    renderWithIntl(<ReviewRunAccordion review={{ ...REVIEW, cost_usd: null }} prId="pr1" />);
    expect(screen.getByTestId("run-cost")).toHaveTextContent("—");
  });
});
