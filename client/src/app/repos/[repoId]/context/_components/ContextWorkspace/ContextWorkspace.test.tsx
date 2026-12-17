import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";
import { doc, docList, fail, ok, renderWithProviders, stubFetch } from "@/test/context-fixtures";
import { ContextWorkspace } from "./ContextWorkspace";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LIST = "GET /repos/r1/context";
const FILE = "GET /repos/r1/context/file";
const renderWs = () => renderWithProviders(<ContextWorkspace repoId="r1" repo={null} />);

describe("ContextWorkspace", () => {
  it("lists the tree, previews a selected doc, and shows the footer (AC-6, AC-8, AC-15)", async () => {
    const stub = stubFetch({
      [LIST]: () =>
        ok(
          docList([
            doc("specs/public-api.md", { tokens: 1200, used_by_agents: 2, used_by_agent_names: ["Ann", "Bob"] }),
            doc("README.md", { tokens: 34 }),
          ]),
        ),
      [FILE]: (_b, q) => ok({ path: q.get("path"), content: "# Public API\nMUST return **429**." }),
    });
    renderWs();
    const tree = await screen.findByRole("list", { name: "Documents" });
    expect(within(tree).getByTitle("specs")).toHaveTextContent("specs");
    expect(screen.getByText("Select a document to preview it.")).toBeInTheDocument();
    expect(screen.getByText("2 files · ≈ 1,234 tokens")).toBeInTheDocument();

    fireEvent.click(within(tree).getByRole("button", { name: /public-api\.md/ }));
    expect(await screen.findByRole("heading", { name: "Public API" })).toBeInTheDocument();
    expect(screen.getByText("≈ 1,200 tokens")).toBeInTheDocument();
    expect(screen.getByText("Used by 2 agents")).toHaveAttribute("title", "Ann, Bob");
    expect(stub.calls.find((c) => c.path === "/repos/r1/context/file")!.search).toBe("?path=specs%2Fpublic-api.md");
  });

  it("has no edit, create, upload or delete controls (AC-9)", async () => {
    stubFetch({ [LIST]: () => ok(docList([doc("a.md")])) });
    renderWs();
    await screen.findByRole("list", { name: "Documents" });
    for (const name of [/edit/i, /save/i, /new/i, /upload/i, /delete/i, /create/i]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("refetches the list on Refresh (AC-10)", async () => {
    const stub = stubFetch({ [LIST]: () => ok(docList([doc("a.md")])) });
    renderWs();
    await screen.findByRole("list", { name: "Documents" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(stub.calls.filter((c) => c.path === "/repos/r1/context")).toHaveLength(2));
  });

  it("shows the not-cloned and no-docs empty states (AC-11, AC-12)", async () => {
    stubFetch({ [LIST]: () => ok(docList([], { cloned: false })) });
    renderWs();
    expect(await screen.findByText("Repo not cloned yet")).toBeInTheDocument();
    cleanup();
    stubFetch({ [LIST]: () => ok(docList([])) });
    renderWs();
    expect(await screen.findByText("No Markdown documents found")).toBeInTheDocument();
  });

  it("shows an inline error with Retry (AC-13)", async () => {
    const stub = stubFetch({ [LIST]: () => fail(404) });
    renderWs();
    expect(await screen.findByText("Couldn’t load the documents")).toBeInTheDocument();
    stub.routes[LIST] = () => ok(docList([doc("a.md")]));
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("list", { name: "Documents" })).toBeInTheDocument();
  });

  it("notes truncation and lists missing attachments with owners (AC-4, AC-30)", async () => {
    stubFetch({
      [LIST]: () =>
        ok(
          docList([doc("a.md")], {
            truncated: true,
            missing: [
              { path: "specs/gone.md", owner_kind: "agent", owner_id: "a1", owner_name: "Security" },
              { path: "docs/old.md", owner_kind: "skill", owner_id: "s1", owner_name: "api-rules" },
            ],
          }),
        ),
    });
    renderWs();
    expect(await screen.findByText("Showing first 2,000 files")).toBeInTheDocument();
    const notice = screen.getByRole("note", { name: "2 missing attachments" });
    expect(notice).toHaveTextContent("specs/gone.md — Security (agent)");
    expect(notice).toHaveTextContent("docs/old.md — api-rules (skill)");
  });
});
