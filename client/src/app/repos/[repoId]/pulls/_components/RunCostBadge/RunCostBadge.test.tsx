import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../../../messages/en/prReview.json";
import { RunCostBadge } from "./RunCostBadge";
import { formatTokenCount, formatTokenPair, formatUsd } from "./helpers";

afterEach(cleanup);

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("formatUsd", () => {
  it.each([
    [null, "—"],
    [undefined, "—"],
    [0, "$0.00"],
    [0.00004, "<$0.0001"],
    [0.0013, "$0.0013"],
    [0.014, "$0.014"],
    [0.0123, "$0.012"],
    [1.27, "$1.27"],
  ])("%s → %s", (v, out) => {
    expect(formatUsd(v)).toBe(out);
  });
});

describe("formatTokenCount / formatTokenPair", () => {
  it.each([
    [812, "812"],
    [8200, "8.2K"],
    [15000, "15K"],
    [999_960, "1M"],
    [1_240_000, "1.2M"],
  ])("%s → %s", (n, out) => {
    expect(formatTokenCount(n)).toBe(out);
  });

  it("joins prompt→completion", () => {
    expect(formatTokenPair(8212, 1304)).toBe("8.2K→1.3K");
  });
});

describe("RunCostBadge", () => {
  it("compact: shows the cost with a token tooltip", () => {
    renderWithIntl(<RunCostBadge variant="compact" costUsd={0.0123} tokensIn={8212} tokensOut={1304} />);
    const el = screen.getByTestId("run-cost");
    expect(el).toHaveTextContent("$0.012");
    expect(el).toHaveAttribute("title", "$0.012 · 8,212 in → 1,304 out");
  });

  it("full: shows cost and the token pair", () => {
    renderWithIntl(<RunCostBadge variant="full" costUsd={0.014} tokensIn={8200} tokensOut={1300} />);
    const el = screen.getByTestId("run-cost");
    expect(el).toHaveTextContent("$0.014");
    expect(el).toHaveTextContent("8.2K→1.3K");
  });

  it.each(["compact", "full"] as const)("%s: no data renders a dash, never $0.00", (variant) => {
    renderWithIntl(<RunCostBadge variant={variant} costUsd={null} tokensIn={100} tokensOut={50} />);
    const el = screen.getByTestId("run-cost");
    expect(el).toHaveTextContent("—");
    expect(el).not.toHaveTextContent("$");
    expect(el).toHaveAttribute("title", "No cost data for this run");
  });

  it("a free model (cost 0) is real data: $0.00", () => {
    renderWithIntl(<RunCostBadge variant="compact" costUsd={0} />);
    expect(screen.getByTestId("run-cost")).toHaveTextContent("$0.00");
  });

  it("appends the hint to the tooltip", () => {
    renderWithIntl(<RunCostBadge variant="compact" costUsd={0.5} hint="3 runs" />);
    expect(screen.getByTestId("run-cost")).toHaveAttribute("title", "$0.500 · 3 runs");
  });
});
