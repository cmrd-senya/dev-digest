import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { SkillListItem } from "@devdigest/shared";
import messages from "../../../../../messages/en/skills.json";
import { ToastProvider } from "@/lib/toast";

const m = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), del: vi.fn() }));
// Restore is covered with the real hooks in SkillEditor.restore.test.tsx.
vi.mock("@/lib/hooks/skills", () => ({
  useCreateSkill: () => ({ mutate: m.create, isPending: false }),
  useUpdateSkill: () => ({ mutate: m.update, isPending: false }),
  useDeleteSkill: () => ({ mutate: m.del, isPending: false }),
  useRestoreSkillVersion: () => ({ mutate: vi.fn(), isPending: false, variables: undefined }),
}));

import { SkillEditor } from "./SkillEditor";

const SKILL: SkillListItem = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag happy-path-only tests.",
  type: "rubric",
  source: "manual",
  body: "## Procedure\n- empty input",
  enabled: true,
  version: 3,
  linked_agents: 2,
};

function renderEditor(props: Partial<React.ComponentProps<typeof SkillEditor>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ skills: messages }}>
      <ToastProvider>
        <SkillEditor skill={SKILL} tab="config" onTab={() => {}} onCreated={() => {}} onClose={() => {}} {...props} />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  Object.values(m).forEach((fn) => fn.mockReset());
});

describe("SkillEditor", () => {
  it("shows the directive hint, version and token estimate", () => {
    renderEditor();
    expect(screen.getByText(/Write it as an instruction/)).toBeInTheDocument();
    expect(screen.getByText("v3")).toBeInTheDocument();
    expect(screen.getByText("edge-cases.md")).toBeInTheDocument();
    expect(screen.getByText(/~\d+ tokens/)).toBeInTheDocument();
  });

  it("saves only the changed fields and marks the body unsaved", () => {
    renderEditor();
    const save = screen.getByRole("button", { name: /Save skill/ });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: "new body" } });
    expect(screen.getByText("unsaved")).toBeInTheDocument();
    fireEvent.click(save);
    expect(m.update).toHaveBeenCalledWith({ id: "sk1", patch: { body: "new body" } }, expect.anything());
  });

  it("asks for a change note only while the body is edited and sends it with the body", () => {
    renderEditor();
    const note = () => screen.queryByPlaceholderText(/What changed in this version/);
    fireEvent.change(screen.getAllByRole("textbox")[1]!, { target: { value: "Flag more." } });
    expect(note()).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: "new body" } });
    fireEvent.change(note()!, { target: { value: "  Added Tests dimension " } });
    fireEvent.click(screen.getByRole("button", { name: /Save skill/ }));
    expect(m.update).toHaveBeenCalledWith(
      {
        id: "sk1",
        patch: { description: "Flag more.", body: "new body", version_note: "Added Tests dimension" },
      },
      expect.anything(),
    );
  });

  it("shows the Versions tab for a saved skill only", () => {
    renderEditor();
    expect(screen.getByRole("button", { name: "Versions" })).toBeInTheDocument();
    cleanup();
    renderEditor({ skill: null, tab: "versions" });
    expect(screen.queryByRole("button", { name: "Versions" })).toBeNull();
    expect(screen.getByRole("button", { name: /Create skill/ })).toBeInTheDocument();
  });

  it("creates a new skill only when every required field is filled", () => {
    renderEditor({ skill: null });
    const create = screen.getByRole("button", { name: /Create skill/ });
    expect(create).toBeDisabled();
    const [name, description] = screen.getAllByRole("textbox");
    fireEvent.change(name!, { target: { value: "over-mocking" } });
    fireEvent.change(description!, { target: { value: "Flag tests that mock the unit under test." } });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: "## Smells" } });
    fireEvent.click(create);
    expect(m.create).toHaveBeenCalledWith(
      {
        name: "over-mocking",
        description: "Flag tests that mock the unit under test.",
        type: "custom",
        body: "## Smells",
        source: "manual",
      },
      expect.anything(),
    );
  });

  it("shows the trust notice for an imported skill", () => {
    renderEditor({ skill: { ...SKILL, source: "imported_file" } });
    expect(screen.getByRole("note")).toHaveTextContent(/same authority as your own instructions/);
  });

  it("previews the skill as the agent receives it", () => {
    renderEditor({ tab: "preview" });
    expect(screen.getByRole("heading", { level: 3, name: "edge-cases" })).toBeInTheDocument();
    expect(screen.getByText("Flag happy-path-only tests.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Procedure" })).toBeInTheDocument();
  });
});
