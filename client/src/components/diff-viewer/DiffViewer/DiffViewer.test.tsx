import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@/lib/types";
import shell from "../../../../messages/en/shell.json";
import { DiffViewer } from "./DiffViewer";

/* Files changed focus from a Review focus link (specs/pr-brief AC-72, AC-73). */

const patch = (from: number, n: number) =>
  [`@@ -${from},${n} +${from},${n} @@`, ...Array.from({ length: n }, (_, i) => `+line ${from + i}`)].join("\n");

const BIG: PrFile = { path: "src/big.ts", additions: 300, deletions: 0, patch: patch(1, 30) };
const SMALL: PrFile = { path: "src/small.ts", additions: 2, deletions: 0, patch: patch(1, 2) };

let scroll: ReturnType<typeof vi.fn>;

beforeEach(() => {
  scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll as unknown as typeof Element.prototype.scrollIntoView;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderViewer = (focus: { file: string; line: number | null } | null) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ shell }}>
      <DiffViewer files={[SMALL, BIG]} focus={focus} />
    </NextIntlClientProvider>,
  );

/** The FileCard root that contains the path text. */
const cardOf = (path: string) => screen.getByText(path).parentElement!.parentElement!;

describe("DiffViewer focus", () => {
  it("a big file is collapsed without focus", () => {
    renderViewer(null);
    expect(screen.queryByText("line 5")).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
  });

  it("opens the focused file past AUTO_EXPAND_MAX_LINES and scrolls its card into view (AC-72)", () => {
    renderViewer({ file: "src/big.ts", line: null });
    expect(screen.getByText("line 5")).toBeInTheDocument();
    expect(scroll).toHaveBeenCalled();
    const target = scroll.mock.contexts.at(-1) as Element;
    expect(target).toBe(cardOf("src/big.ts"));
    expect(scroll).toHaveBeenLastCalledWith({ block: "start" });
  });

  it("scrolls to and highlights the focused line; a new line moves both (AC-73, CMR-6)", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container, rerender } = renderViewer({ file: "src/big.ts", line: 5 });
    const row5 = container.querySelector('[data-new-line="5"]') as HTMLElement;
    expect(row5).not.toBeNull();
    expect(row5.style.backgroundColor).toBe("var(--accent-bg)");
    expect(scroll.mock.contexts.at(-1)).toBe(row5);
    expect(scroll).toHaveBeenLastCalledWith({ block: "center" });

    rerender(
      <NextIntlClientProvider locale="en" messages={{ shell }}>
        <DiffViewer files={[SMALL, BIG]} focus={{ file: "src/big.ts", line: 20 }} />
      </NextIntlClientProvider>,
    );
    const row20 = container.querySelector('[data-new-line="20"]') as HTMLElement;
    expect(row20.style.backgroundColor).toBe("var(--accent-bg)");
    expect((container.querySelector('[data-new-line="5"]') as HTMLElement).style.backgroundColor).not.toBe(
      "var(--accent-bg)",
    );
    expect(scroll.mock.contexts.at(-1)).toBe(row20);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("re-opens a collapsed card when targeted again with another line", () => {
    const { rerender } = renderViewer({ file: "src/big.ts", line: 5 });
    fireEvent.click(screen.getByText("src/big.ts"));
    expect(screen.queryByText("line 5")).toBeNull();
    rerender(
      <NextIntlClientProvider locale="en" messages={{ shell }}>
        <DiffViewer files={[SMALL, BIG]} focus={{ file: "src/big.ts", line: 7 }} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("line 5")).toBeInTheDocument();
  });
});
