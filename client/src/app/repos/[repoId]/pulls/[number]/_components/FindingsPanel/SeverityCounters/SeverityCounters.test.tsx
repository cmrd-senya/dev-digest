import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../../../../../messages/en/prReview.json";
import { SeverityCounters } from "./SeverityCounters";

afterEach(cleanup);

function renderCounters(props: Partial<React.ComponentProps<typeof SeverityCounters>> = {}) {
  const onToggle = props.onToggle ?? vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      <SeverityCounters
        counts={props.counts ?? { CRITICAL: 3, WARNING: 5, SUGGESTION: 0 }}
        active={props.active ?? null}
        onToggle={onToggle}
      />
    </NextIntlClientProvider>,
  );
  return { onToggle };
}

const btn = (level: string) => screen.getByRole("button", { name: new RegExp(level) });

describe("SeverityCounters", () => {
  it("renders the three levels with their counts, including 0", () => {
    renderCounters();
    expect(btn("CRITICAL")).toHaveTextContent("3CRITICAL");
    expect(btn("WARNING")).toHaveTextContent("5WARNING");
    expect(btn("SUGGESTION")).toHaveTextContent("0SUGGESTION");
  });

  it("marks only the active level as pressed", () => {
    renderCounters({ active: "WARNING" });
    expect(btn("CRITICAL")).toHaveAttribute("aria-pressed", "false");
    expect(btn("WARNING")).toHaveAttribute("aria-pressed", "true");
    expect(btn("SUGGESTION")).toHaveAttribute("aria-pressed", "false");
  });

  it("dims the inactive levels only while a filter is on", () => {
    renderCounters({ active: "CRITICAL" });
    expect(btn("WARNING").style.opacity).toBe("0.5");
    expect(btn("CRITICAL").style.opacity).toBe("");
    cleanup();
    renderCounters({ active: null });
    expect(btn("WARNING").style.opacity).toBe("");
  });

  it("switches the active level without React style-collision warnings", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const counts = { CRITICAL: 1, WARNING: 1, SUGGESTION: 1 };
    const ui = (active: "CRITICAL" | "WARNING" | null) => (
      <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
        <SeverityCounters counts={counts} active={active} onToggle={() => {}} />
      </NextIntlClientProvider>
    );
    const { rerender } = render(ui(null));
    rerender(ui("CRITICAL"));
    rerender(ui("WARNING"));
    rerender(ui(null));
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("calls onToggle with the clicked level", () => {
    const { onToggle } = renderCounters();
    fireEvent.click(btn("SUGGESTION"));
    expect(onToggle).toHaveBeenCalledWith("SUGGESTION");
  });
});
