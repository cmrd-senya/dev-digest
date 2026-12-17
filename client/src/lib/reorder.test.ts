import { describe, it, expect } from "vitest";
import { moveBy, moveTo, toggleLink } from "./reorder";

describe("reorder helpers", () => {
  it("toggleLink appends on attach and removes on detach", () => {
    expect(toggleLink(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleLink(["a", "b"], "a")).toEqual(["b"]);
  });

  it("moveTo / moveBy reorder and are no-ops at the ends", () => {
    expect(moveTo(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    const ids = ["a", "b"];
    expect(moveBy(ids, "a", -1)).toBe(ids);
    expect(moveBy(ids, "a", 1)).toEqual(["b", "a"]);
  });
});
