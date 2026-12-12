import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ConventionCandidate } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/conventions.json";
import { ToastProvider } from "@/lib/toast";

const m = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/hooks/skills", () => ({
  useCreateSkill: () => ({ mutate: m.create, isPending: false }),
}));

import { CreateSkillModal } from "./CreateSkillModal";
import { buildSkillBody } from "./helpers";

const base = {
  evidence_snippet: "x",
  evidence_start_line: 1,
  evidence_end_line: 2,
  confidence: 0.5,
  created_at: "2026-12-06T10:00:00.000Z",
};
const CONVENTIONS: ConventionCandidate[] = [
  { ...base, id: "a", rule: "ACCEPTED-ONE", category: "error handling", evidence_path: "a.ts", accepted: true, status: "accepted" },
  { ...base, id: "b", rule: "ACCEPTED-TWO", category: "api layer", evidence_path: "b.ts", accepted: true, status: "accepted" },
  { ...base, id: "c", rule: "REJECTED-ONE", category: "api layer", evidence_path: "c.ts", accepted: false, status: "rejected" },
  { ...base, id: "d", rule: "PENDING-ONE", category: "", evidence_path: "d.ts", accepted: false, status: "pending" },
];
const TEXT = { intro: "INTRO", detectedIn: "Detected in", generalCategory: "general" };

function renderModal(onCreated = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ conventions: messages }}>
      <ToastProvider>
        <CreateSkillModal repoName="acme/quick-blog" conventions={CONVENTIONS} onClose={() => {}} onCreated={onCreated} />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  m.create.mockReset();
});

describe("buildSkillBody", () => {
  it("includes only accepted + selected conventions, grouped by category", () => {
    const body = buildSkillBody("repo-conventions", CONVENTIONS, new Set(["a", "b", "c", "d"]), TEXT);
    expect(body).toContain("# repo-conventions\n\nINTRO");
    expect(body).toContain("## error handling\n- ACCEPTED-ONE\n  Detected in `a.ts:1-2`.");
    expect(body).toContain("## api layer\n- ACCEPTED-TWO");
    expect(body).not.toContain("REJECTED-ONE");
    expect(body).not.toContain("PENDING-ONE");
    expect(buildSkillBody("x", CONVENTIONS, new Set(["b"]), TEXT)).not.toContain("ACCEPTED-ONE");
  });
});

describe("CreateSkillModal", () => {
  it("prefills from accepted conventions and saves a convention skill with source extracted", () => {
    renderModal();
    expect(screen.getByLabelText("Name")).toHaveValue("repo-conventions");
    expect(screen.getByLabelText("Description")).toHaveValue("2 house conventions extracted from acme/quick-blog");
    expect(screen.queryByText("REJECTED-ONE")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create skill/ }));
    expect(m.create).toHaveBeenCalledTimes(1);
    const input = m.create.mock.calls[0]![0];
    expect(input).toMatchObject({ name: "repo-conventions", type: "convention", source: "extracted", enabled: true });
    expect(input.body).toContain("ACCEPTED-ONE");
    expect(input.body).toContain("ACCEPTED-TWO");
    expect(input.body).not.toContain("REJECTED-ONE");
  });

  it("on success toasts and hands the new skill id back", () => {
    m.create.mockImplementation((_input, opts: { onSuccess: (s: { id: string; name: string }) => void }) =>
      opts.onSuccess({ id: "s1", name: "repo-conventions" }),
    );
    const onCreated = vi.fn();
    renderModal(onCreated);
    fireEvent.click(screen.getByRole("button", { name: /Create skill/ }));
    expect(onCreated).toHaveBeenCalledWith("s1");
    expect(screen.getByText(/Skill repo-conventions created/)).toBeInTheDocument();
  });

  it("leaves an unchecked convention out, and needs at least one checked", () => {
    renderModal();
    fireEvent.click(screen.getByRole("checkbox", { name: "ACCEPTED-TWO" }));
    fireEvent.click(screen.getByRole("button", { name: /Create skill/ }));
    const input = m.create.mock.calls[0]![0];
    expect(input.body).toContain("ACCEPTED-ONE");
    expect(input.body).not.toContain("ACCEPTED-TWO");

    fireEvent.click(screen.getByRole("checkbox", { name: "ACCEPTED-ONE" }));
    expect(screen.getByRole("button", { name: /Create skill/ })).toBeDisabled();
  });

  it("rebuilds a hand-edited body from the selection", () => {
    renderModal();
    const body = () =>
      screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA") as HTMLTextAreaElement;
    fireEvent.change(body(), { target: { value: "MY RULES" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "ACCEPTED-TWO" }));
    expect(body().value).toBe("MY RULES");
    fireEvent.click(screen.getByRole("button", { name: /Rebuild from selection/ }));
    expect(body().value).toContain("ACCEPTED-ONE");
    expect(body().value).not.toContain("ACCEPTED-TWO");
  });

  it("keeps hand edits to the body and blocks an invalid name", () => {
    renderModal();
    const body = screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA")!;
    fireEvent.change(body, { target: { value: "# custom\n\nMY RULES" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Bad_Name" } });
    expect(screen.getByRole("button", { name: /Create skill/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "team-rules" } });
    fireEvent.click(screen.getByRole("button", { name: /Create skill/ }));
    expect(m.create.mock.calls[0]![0]).toMatchObject({ name: "team-rules", body: "# custom\n\nMY RULES" });
  });
});
