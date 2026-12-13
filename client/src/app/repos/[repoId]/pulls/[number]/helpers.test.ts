import { describe, it, expect } from "vitest";
import { readFocus, tabSearch } from "./helpers";

describe("tabSearch (Q11)", () => {
  it("sets the tab and clears file / line, keeping other params", () => {
    const sp = new URLSearchParams("tab=diff&file=src%2Fa.ts&line=12&trace=r1");
    const out = new URLSearchParams(tabSearch(sp, "overview"));
    expect(out.get("tab")).toBe("overview");
    expect(out.get("file")).toBeNull();
    expect(out.get("line")).toBeNull();
    expect(out.get("trace")).toBe("r1");
  });
});

describe("readFocus", () => {
  it("reads file and a positive integer line", () => {
    expect(readFocus(new URLSearchParams("file=src%2Fa.ts&line=12"))).toEqual({ file: "src/a.ts", line: 12 });
  });
  it("rejects a non-numeric or zero line", () => {
    expect(readFocus(new URLSearchParams("file=a.ts&line=abc"))).toEqual({ file: "a.ts", line: null });
    expect(readFocus(new URLSearchParams("file=a.ts&line=0"))).toEqual({ file: "a.ts", line: null });
    expect(readFocus(new URLSearchParams("file=a.ts&line=-3"))).toEqual({ file: "a.ts", line: null });
  });
  it("no file → null", () => {
    expect(readFocus(new URLSearchParams(""))).toEqual({ file: null, line: null });
  });
});
