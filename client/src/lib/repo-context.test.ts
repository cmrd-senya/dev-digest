import { describe, it, expect } from "vitest";
import { repoIdFromPath } from "./repo-context";

describe("repoIdFromPath", () => {
  it("reads the repo id from /repos/:repoId routes", () => {
    expect(repoIdFromPath("/repos/abc-123/pulls/7")).toBe("abc-123");
    expect(repoIdFromPath("/repos/a%20b")).toBe("a b");
  });

  it("returns null outside /repos", () => {
    expect(repoIdFromPath("/agents")).toBeNull();
    expect(repoIdFromPath(null)).toBeNull();
  });

  it("keeps a malformed escape as-is instead of throwing", () => {
    expect(repoIdFromPath("/repos/%E0%A4%A/pulls")).toBe("%E0%A4%A");
  });
});
