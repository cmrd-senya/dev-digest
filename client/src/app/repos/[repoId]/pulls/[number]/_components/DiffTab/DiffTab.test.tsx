import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@devdigest/shared";
import shell from "../../../../../../../../messages/en/shell.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { DiffTab } from "./DiffTab";

vi.mock("@/lib/hooks/reviews", () => ({
  usePrComments: () => ({ data: [] }),
  useCreatePrComment: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

const FILES: PrFile[] = [{ path: "src/a.ts", additions: 1, deletions: 0, patch: "@@ -1 +1 @@\n+x" }];

// jsdom has no scrollIntoView; the focused FileCard scrolls itself into view.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const renderTab = (focusFile: string | null) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ shell, brief }}>
      <DiffTab prId="p1" filesCount={1} files={FILES} focusFile={focusFile} focusLine={null} />
    </NextIntlClientProvider>,
  );

/* specs/pr-brief AC-75 */
describe("DiffTab focus on a file outside the diff", () => {
  it("shows the not-in-diff note", () => {
    renderTab("src/elsewhere.ts");
    expect(screen.getByRole("note", { name: "File not in this PR's diff" })).toBeInTheDocument();
  });
  it("no note for a file in the diff or without focus", () => {
    renderTab("src/a.ts");
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();
    renderTab(null);
    expect(screen.queryByRole("note")).toBeNull();
  });
});
