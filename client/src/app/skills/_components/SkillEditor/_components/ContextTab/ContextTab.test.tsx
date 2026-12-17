import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { SkillListItem } from "@devdigest/shared";
import { doc, docList, ok, renderWithProviders, stubFetch } from "@/test/context-fixtures";

const repo = vi.hoisted(() => ({ repoId: "r1" as string | null }));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: repo.repoId }) }));

import { ContextTab } from "./ContextTab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  repo.repoId = "r1";
});

const SKILL = {
  id: "s1",
  name: "api-rules",
  description: "d",
  type: "rubric",
  source: "manual",
  body: "b",
  enabled: true,
  version: 3,
  linked_agents: 2,
} as SkillListItem;

const LIST = "GET /repos/r1/context";
const GET = "GET /skills/s1/context";
const PUT = "PUT /skills/s1/context";
const attachments = (attached: string[]) => ({ repo_id: "r1", attached, inherited: [], effective: attached });

describe("skill ContextTab", () => {
  it("asks for a repo when none is active (AC-17)", () => {
    repo.repoId = null;
    stubFetch({});
    renderWithProviders(<ContextTab skill={SKILL} />);
    expect(screen.getByText("Select a repo in the sidebar to attach its documents.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows used-by, the serialized block, and saves without inherited rows (AC-26, AC-27)", async () => {
    const stub = stubFetch({
      [LIST]: () => ok(docList([doc("specs/a.md"), doc("docs/b.md")])),
      [GET]: () => ok(attachments(["specs/a.md", "docs/b.md"])),
      [PUT]: (body) => ok(attachments((body as { paths: string[] }).paths)),
    });
    renderWithProviders(<ContextTab skill={SKILL} />);
    expect(await screen.findByTestId("context-serialized")).toHaveTextContent(
      /^## Project context\s+specs\/a\.md\s+docs\/b\.md$/,
    );
    expect(screen.getByText("Used by 2 agents")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "From skills" })).toBeNull();

    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder docs/b.md" }), { key: "ArrowUp" });
    await waitFor(() =>
      expect(screen.getByTestId("context-serialized").textContent).toBe("## Project context\ndocs/b.md\nspecs/a.md"),
    );
    expect(stub.calls.find((c) => c.method === "PUT")!.body).toEqual({ paths: ["docs/b.md", "specs/a.md"] });
  });
});
