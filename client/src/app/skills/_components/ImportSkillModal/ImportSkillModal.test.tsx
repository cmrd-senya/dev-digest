import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { SkillImportPreview } from "@devdigest/shared";
import messages from "../../../../../messages/en/skills.json";
import { ToastProvider } from "@/lib/toast";

const PREVIEW: SkillImportPreview = {
  name: "flaky-tests",
  description: "Flag tests that depend on time.",
  type: "rubric",
  body: "## Sources\n- Date.now()",
  core_file: "flaky/SKILL.md",
  ignored_files: ["flaky/scripts/run.sh"],
  warnings: ["Ignored frontmatter keys: allowed-tools"],
};

const m = vi.hoisted(() => ({ preview: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/hooks/skills", () => ({
  useImportSkillPreview: () => ({ mutate: m.preview, isPending: false }),
  useCreateSkill: () => ({ mutate: m.create, isPending: false }),
}));

import { ImportSkillModal } from "./ImportSkillModal";
import { bytesToBase64, isAcceptedFile } from "./helpers";

function renderModal() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ skills: messages }}>
      <ToastProvider>
        <ImportSkillModal onClose={() => {}} onImported={() => {}} />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  m.preview.mockReset();
  m.create.mockReset();
});

describe("ImportSkillModal", () => {
  it("uploads the file, shows the preview with the trust warning, saves only on confirm", async () => {
    m.preview.mockImplementation((_req, opts) => opts.onSuccess(PREVIEW));
    renderModal();
    const file = new File(["# x"], "flaky.zip", { type: "application/zip" });
    fireEvent.change(screen.getByTestId("skill-file-input"), { target: { files: [file] } });

    await waitFor(() => expect(m.preview).toHaveBeenCalled());
    expect(m.preview.mock.calls[0]![0]).toEqual({ filename: "flaky.zip", content_base64: btoa("# x") });
    expect(screen.getByText("You are importing someone else's instructions")).toBeInTheDocument();
    expect(screen.getByText("flaky/scripts/run.sh")).toBeInTheDocument();
    expect(screen.getByText(/allowed-tools/)).toBeInTheDocument();
    expect(m.create).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Save skill/ }));
    expect(m.create).toHaveBeenCalledWith(
      {
        name: "flaky-tests",
        description: "Flag tests that depend on time.",
        type: "rubric",
        body: "## Sources\n- Date.now()",
        source: "imported_file",
      },
      expect.anything(),
    );
  });

  it("rejects other file types without calling the server", async () => {
    renderModal();
    const file = new File(["#!/bin/sh"], "run.sh");
    fireEvent.change(screen.getByTestId("skill-file-input"), { target: { files: [file] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/\.md.*\.zip/);
    expect(m.preview).not.toHaveBeenCalled();
  });
});

describe("import helpers", () => {
  it("accepts .md, .markdown and .zip only", () => {
    expect(["a.md", "B.MARKDOWN", "c.zip"].every(isAcceptedFile)).toBe(true);
    expect(isAcceptedFile("d.sh")).toBe(false);
  });

  it("base64-encodes bytes", () => {
    expect(bytesToBase64(new TextEncoder().encode("hello"))).toBe(btoa("hello"));
  });
});
