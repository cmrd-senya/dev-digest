import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Agent, ContextAttachments } from "@devdigest/shared";
import { deferred, doc, docList, ok, renderWithProviders, stubFetch } from "@/test/context-fixtures";

const repo = vi.hoisted(() => ({ repoId: "r1" as string | null }));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: repo.repoId }) }));

import { ContextTab } from "./ContextTab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  repo.repoId = "r1";
});

const AGENT: Agent = {
  id: "a1",
  name: "Security",
  description: "",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "s",
  enabled: true,
  version: 1,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
};

const ATTACHMENTS: ContextAttachments = {
  repo_id: "r1",
  attached: ["specs/a.md"],
  inherited: [{ path: "docs/b.md", skill_id: "s1", skill_name: "api-rules" }],
  effective: ["specs/a.md", "docs/b.md"],
};

const LIST = "GET /repos/r1/context";
const GET = "GET /agents/a1/context";
const PUT = "PUT /agents/a1/context";

describe("agent ContextTab", () => {
  it("asks for a repo when none is active (AC-17)", () => {
    repo.repoId = null;
    const stub = stubFetch({});
    renderWithProviders(<ContextTab agent={AGENT} />);
    expect(screen.getByText("Select a repo in the sidebar to attach its documents.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(stub.calls).toHaveLength(0);
  });

  it("lists own and inherited docs and saves the full list, disabled while in flight (AC-18, AC-20, AC-25)", async () => {
    const save = deferred<{ status: number; body: unknown }>();
    const stub = stubFetch({
      [LIST]: () => ok(docList([doc("specs/a.md", { tokens: 10 }), doc("docs/b.md", { tokens: 5 }), doc("c.md")])),
      [GET]: () => ok(ATTACHMENTS),
      [PUT]: () => save.promise,
    });
    renderWithProviders(<ContextTab agent={AGENT} />);
    const group = await screen.findByRole("list", { name: "From skills" });
    expect(within(group).getByText("from api-rules")).toBeInTheDocument();
    expect(screen.getByText("≈ 15 tokens to the prompt")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Attach c.md" }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Attach specs/a.md" })).toBeDisabled());
    const put = stub.calls.find((c) => c.method === "PUT")!;
    expect(put.search).toBe("?repo_id=r1");
    expect(put.body).toEqual({ paths: ["specs/a.md", "c.md"] });

    save.resolve(ok({ ...ATTACHMENTS, attached: ["specs/a.md", "c.md"], effective: ["specs/a.md", "c.md", "docs/b.md"] }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Attach c.md" })).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("checkbox", { name: "Attach c.md" })).not.toBeDisabled();
  });

  it("warns for a map-reduce agent (AC-31)", async () => {
    stubFetch({ [LIST]: () => ok(docList([doc("a.md")])), [GET]: () => ok(ATTACHMENTS) });
    renderWithProviders(<ContextTab agent={{ ...AGENT, strategy: "map-reduce" }} />);
    expect(await screen.findByRole("note")).toHaveTextContent(/every per-file call/);
  });

  it("shows the not-cloned empty state", async () => {
    stubFetch({ [LIST]: () => ok(docList([], { cloned: false })), [GET]: () => ok({ ...ATTACHMENTS, inherited: [] }) });
    renderWithProviders(<ContextTab agent={AGENT} />);
    expect(await screen.findByText("Repo not cloned yet")).toBeInTheDocument();
  });
});
