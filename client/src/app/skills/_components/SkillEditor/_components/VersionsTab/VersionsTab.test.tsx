import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { SkillListItem, SkillVersion } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/skills.json";
import { isUnchanged, lineDiff, versionNote } from "./helpers";

const m = vi.hoisted(() => ({
  versions: { isPending: false, isError: false, data: [] as SkillVersion[], refetch: vi.fn() },
}));
vi.mock("@/lib/hooks/skills", () => ({
  useSkillVersions: () => m.versions,
}));

import { VersionsTab } from "./VersionsTab";

const SKILL: SkillListItem = {
  id: "sk1",
  name: "pr-quality-rubric",
  description: "Rubric.",
  type: "rubric",
  source: "manual",
  body: "## Scope\n- cap at 5 findings\n- tests",
  enabled: true,
  version: 3,
  linked_agents: 1,
};

const V = (version: number, body: string, extra: Partial<SkillVersion> = {}): SkillVersion => ({
  version,
  body,
  note: null,
  restored_from: null,
  created_at: `2026-05-0${version}T10:00:00.000Z`,
  ...extra,
});

const HISTORY = [
  V(3, SKILL.body, { note: "Tightened scope rule" }),
  V(2, "## Scope\n- tests", { restored_from: 1 }),
  V(1, "## Scope\n- cap at 3 findings\n- tests"),
];

function renderTab(props: Partial<React.ComponentProps<typeof VersionsTab>> = {}) {
  const onRestore = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={{ skills: messages }} timeZone="UTC">
      <VersionsTab skill={SKILL} dirty={false} onRestore={onRestore} restoringVersion={null} {...props} />
    </NextIntlClientProvider>,
  );
  return { onRestore };
}

afterEach(() => {
  cleanup();
  m.versions = { isPending: false, isError: false, data: HISTORY, refetch: vi.fn() };
});

describe("lineDiff", () => {
  it("marks removed and added lines and keeps the common ones", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });

  it("handles an empty side and identical text", () => {
    expect(lineDiff("", "a").filter((l) => l.kind !== "same")).toEqual([
      { kind: "del", text: "" },
      { kind: "add", text: "a" },
    ]);
    expect(isUnchanged(lineDiff("a\nb", "a\nb"))).toBe(true);
  });
});

describe("versionNote", () => {
  it("prefers the note, then restored-from, then initial, then a default", () => {
    expect(versionNote({ version: 4, note: "x", restored_from: 1 }).key).toBe("custom");
    expect(versionNote({ version: 4, note: null, restored_from: 1 })).toEqual({
      key: "restored",
      values: { version: 1 },
    });
    expect(versionNote({ version: 1, note: null, restored_from: null }).key).toBe("initial");
    expect(versionNote({ version: 2, note: null, restored_from: null }).key).toBe("updated");
  });
});

describe("VersionsTab", () => {
  it("lists versions newest first with notes and a Current badge only on the current one", () => {
    m.versions.data = HISTORY;
    renderTab();
    expect(screen.getByText("3 versions")).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Version history" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Tightened scope rule")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Current")).toBeInTheDocument();
    expect(within(rows[0]!).queryByRole("button", { name: /Restore/ })).toBeNull();
    expect(within(rows[1]!).getByText("Restored from v1")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Initial version")).toBeInTheDocument();
    expect(within(rows[2]!).queryByText("Current")).toBeNull();
  });

  it("shows a line diff of an old version against the current body", () => {
    m.versions.data = HISTORY;
    renderTab();
    const v1 = screen.getAllByRole("listitem")[2]!;
    fireEvent.click(within(v1).getByRole("button", { name: /Diff/ }));
    expect(within(v1).getByText("v1 → v3 (current)")).toBeInTheDocument();
    const diff = within(v1).getByLabelText("Changes from v1 to the current body");
    expect(diff.querySelector('[data-kind="del"]')).toHaveTextContent("- - cap at 3 findings");
    expect(diff.querySelector('[data-kind="add"]')).toHaveTextContent("+ - cap at 5 findings");
    fireEvent.click(within(v1).getByRole("button", { name: /Hide diff/ }));
    expect(within(v1).queryByLabelText(/Changes from v1/)).toBeNull();
  });

  it("asks the editor to restore the clicked version", () => {
    m.versions.data = HISTORY;
    const { onRestore } = renderTab();
    fireEvent.click(within(screen.getAllByRole("listitem")[2]!).getByRole("button", { name: /Restore/ }));
    expect(onRestore).toHaveBeenCalledWith(1);
  });

  it("shows which version is being restored and blocks other restores meanwhile", () => {
    m.versions.data = HISTORY;
    renderTab({ restoringVersion: 1 });
    const [, v2, v1] = screen.getAllByRole("listitem");
    expect(within(v1!).getByRole("button", { name: /Restoring…/ })).toBeDisabled();
    expect(within(v2!).getByRole("button", { name: /Restore/ })).toBeDisabled();
  });

  it("disables Restore while the Config tab has unsaved edits", () => {
    m.versions.data = HISTORY;
    renderTab({ dirty: true });
    expect(screen.getByText(/unsaved edits in Config/)).toBeInTheDocument();
    for (const b of screen.getAllByRole("button", { name: /Restore/ })) expect(b).toBeDisabled();
  });

  it("shows an error state with Retry", () => {
    m.versions = { isPending: false, isError: true, data: [], refetch: vi.fn() };
    renderTab();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the version history.");
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    expect(m.versions.refetch).toHaveBeenCalled();
  });
});
