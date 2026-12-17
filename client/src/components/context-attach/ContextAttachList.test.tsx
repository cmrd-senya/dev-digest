import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { SpecFile } from "@devdigest/shared";
import { doc, ok, renderWithProviders, stubFetch } from "@/test/context-fixtures";
import { ContextAttachList, type ContextAttachListProps } from "./ContextAttachList";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DOCS: SpecFile[] = [
  doc("specs/security.md", { tokens: 300 }),
  doc("README.md", { tokens: 50 }),
  doc("specs/public-api.md", { tokens: 1000 }),
  doc("docs/arch.md", { tokens: 20 }),
];

function renderList(props: Partial<ContextAttachListProps> = {}) {
  const onSave = vi.fn();
  renderWithProviders(
    <ContextAttachList
      repoId="r1"
      docs={DOCS}
      attached={["specs/public-api.md", "specs/security.md"]}
      effective={["specs/public-api.md", "specs/security.md"]}
      saving={false}
      onSave={onSave}
      {...props}
    />,
  );
  return onSave;
}

const rowPaths = () =>
  within(screen.getByRole("list", { name: /attached/ }))
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("data-testid")!.replace("context-row-", ""));

describe("ContextAttachList", () => {
  it("shows attached rows first in saved order, then the rest by path, with row details (AC-16, AC-21, AC-22)", () => {
    renderList();
    expect(rowPaths()).toEqual(["specs/public-api.md", "specs/security.md", "README.md", "docs/arch.md"]);
    expect(screen.getAllByText("2 of 4 attached")[0]).toBeInTheDocument();
    const row = screen.getByTestId("context-row-specs/public-api.md");
    expect(within(row).getByText("≈ 1,000 tokens")).toBeInTheDocument();
    expect(within(row).getByText("specs")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Preview specs/public-api.md" })).toBeInTheDocument();
    expect(within(row).getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
  });

  it("filters by path without changing the saved order (AC-22)", () => {
    const onSave = renderList();
    fireEvent.change(screen.getByRole("textbox", { name: "Filter by path" }), { target: { value: "SPECS" } });
    expect(rowPaths()).toEqual(["specs/public-api.md", "specs/security.md"]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves the full ordered list on tick and untick (AC-18)", () => {
    const onSave = renderList();
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach docs/arch.md" }));
    expect(onSave).toHaveBeenLastCalledWith(["specs/public-api.md", "specs/security.md", "docs/arch.md"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach specs/public-api.md" }));
    expect(onSave).toHaveBeenLastCalledWith(["specs/security.md"]);
  });

  it("reorders with ↑/↓ on an attached handle; unattached handles are disabled (AC-19)", () => {
    const onSave = renderList();
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder specs/security.md" }), { key: "ArrowUp" });
    expect(onSave).toHaveBeenLastCalledWith(["specs/security.md", "specs/public-api.md"]);
    expect(screen.getByRole("button", { name: "Reorder README.md" })).toBeDisabled();
    expect(screen.getByTestId("context-row-README.md")).toHaveAttribute("draggable", "false");
  });

  it("reorders by dropping one attached row on another (AC-19)", () => {
    const onSave = renderList();
    const dataTransfer = { effectAllowed: "" };
    fireEvent.dragStart(screen.getByTestId("context-row-specs/security.md"), { dataTransfer });
    fireEvent.drop(screen.getByTestId("context-row-specs/public-api.md"), { dataTransfer });
    expect(onSave).toHaveBeenLastCalledWith(["specs/security.md", "specs/public-api.md"]);
  });

  it("disables checkboxes and handles while saving (AC-20)", () => {
    const onSave = renderList({ saving: true });
    for (const cb of screen.getAllByRole("checkbox")) expect(cb).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reorder specs/security.md" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach README.md" }));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows a stale attachment as missing, detach-only (AC-29)", () => {
    const onSave = renderList({ attached: ["specs/gone.md", "README.md"], effective: ["specs/gone.md", "README.md"] });
    const row = screen.getByTestId("context-row-specs/gone.md");
    expect(within(row).getByText("missing")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Preview/ })).toBeNull();
    expect(within(row).getByRole("button", { name: "Reorder specs/gone.md" })).toBeDisabled();
    fireEvent.click(within(row).getByRole("checkbox"));
    expect(onSave).toHaveBeenLastCalledWith(["README.md"]);
  });

  it("lists inherited docs read-only and sums the effective tokens in the footer (AC-23, AC-25)", () => {
    renderList({
      attached: ["README.md"],
      inherited: [
        { path: "specs/security.md", skill_id: "s1", skill_name: "api-rules" },
        { path: "specs/old.md", skill_id: "s1", skill_name: "api-rules" },
      ],
      effective: ["README.md", "specs/security.md", "specs/old.md"],
    });
    const group = screen.getByRole("list", { name: "From skills" });
    expect(within(group).getAllByText("from api-rules")).toHaveLength(2);
    expect(within(group).queryByRole("checkbox")).toBeNull();
    expect(within(group).getAllByText("missing")).toHaveLength(1);
    expect(screen.getByText("≈ 350 tokens to the prompt")).toBeInTheDocument();
  });

  it("opens the rendered document in a modal on Preview (AC-24)", async () => {
    stubFetch({ "GET /repos/r1/context/file": () => ok({ path: "README.md", content: "# Readme body" }) });
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "Preview README.md" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("heading", { name: "Readme body" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
