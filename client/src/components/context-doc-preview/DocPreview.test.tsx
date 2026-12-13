import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { doc, fail, ok, renderWithProviders, stubFetch } from "@/test/context-fixtures";
import { DocPreview } from "./DocPreview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FILE = "GET /repos/r1/context/file";

describe("DocPreview", () => {
  it("renders Markdown without raw HTML and without loading images (AC-7)", async () => {
    stubFetch({
      [FILE]: () =>
        ok({
          path: "docs/x.md",
          content: '# Title\n\n<script>alert("x")</script>\n\n![pixel](https://evil.example/p.png)',
          tokens: 42,
          category: "docs",
        }),
    });
    const { container } = renderWithProviders(<DocPreview repoId="r1" path="docs/x.md" />);
    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("md-image-placeholder")).toHaveTextContent("https://evil.example/p.png");
    expect(screen.getByText("≈ 42 tokens")).toBeInTheDocument();
  });

  it("shows the header from the list entry, with the agent names as a tooltip (AC-8)", async () => {
    stubFetch({ [FILE]: () => ok({ path: "specs/a.md", content: "x" }) });
    renderWithProviders(
      <DocPreview
        repoId="r1"
        path="specs/a.md"
        doc={doc("specs/a.md", { tokens: 1500, used_by_agents: 1, used_by_agent_names: ["Security"] })}
      />,
    );
    expect(screen.getByTitle("specs/a.md")).toHaveTextContent("specs/a.md");
    expect(screen.getByText("≈ 1,500 tokens")).toBeInTheDocument();
    expect(screen.getByText("Used by 1 agent")).toHaveAttribute("title", "Security");
    expect(screen.getByText("specs")).toBeInTheDocument();
  });

  it("shows an inline not-found state on 404 (AC-14)", async () => {
    stubFetch({ [FILE]: () => fail(404, "Document not found") });
    renderWithProviders(<DocPreview repoId="r1" path="specs/gone.md" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Document not found");
  });
});
