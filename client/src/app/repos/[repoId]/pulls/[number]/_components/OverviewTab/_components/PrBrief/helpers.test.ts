import { describe, it, expect } from "vitest";
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";
import { focusTarget, missingLabelKeys, reviewHeadline, riskIcon, type FocusContext } from "./helpers";

const ctx: FocusContext = {
  prFilePaths: new Set(["src/mw/rate limit.ts", "src/config.ts"]),
  pathname: "/repos/r1/pulls/482",
  repoFullName: "acme/api",
  blastRef: "abc123",
};

describe("focusTarget (AC-71, AC-74)", () => {
  it("PR file with a line → diff tab with file and line", () => {
    expect(focusTarget("src/mw/rate limit.ts", 12, ctx)).toEqual({
      kind: "diff",
      href: "/repos/r1/pulls/482?tab=diff&file=src%2Fmw%2Frate%20limit.ts&line=12",
    });
  });
  it("PR file without a line → no line param", () => {
    expect(focusTarget("src/config.ts", null, ctx)).toEqual({
      kind: "diff",
      href: "/repos/r1/pulls/482?tab=diff&file=src%2Fconfig.ts",
    });
  });
  it("blast-only file → GitHub at the blast ref and line", () => {
    expect(focusTarget("src/api/index.ts", 23, ctx)).toEqual({
      kind: "github",
      url: "https://github.com/acme/api/blob/abc123/src/api/index.ts#L23",
    });
  });
  it("blast-only file without a repo name → plain text", () => {
    expect(focusTarget("src/api/index.ts", 23, { ...ctx, repoFullName: null })).toEqual({ kind: "text" });
  });
});

describe("riskIcon (AC-59)", () => {
  it("maps known kinds and falls back to the warning icon", () => {
    expect(riskIcon("security")).toBe("Shield");
    expect(riskIcon("dependency")).toBe("Layers");
    expect(riskIcon("performance")).toBe("Zap");
    expect(riskIcon("correctness")).toBe("AlertTriangle");
  });
});

describe("missingLabelKeys", () => {
  it("prefixes each source", () => {
    expect(missingLabelKeys(["intent", "smart_diff"])).toEqual(["missing.intent", "missing.smart_diff"]);
  });
});

const finding = (severity: string, dismissed = false) =>
  ({ severity, dismissed_at: dismissed ? "2026-12-01T00:00:00Z" : null }) as unknown as FindingRecord;
const review = (agent: string | null, score: number | null, verdict: ReviewRecord["verdict"], findings: FindingRecord[]) =>
  ({ agent_id: agent, score, verdict, findings }) as unknown as ReviewRecord;

describe("reviewHeadline (AC-68)", () => {
  it("null without reviews", () => {
    expect(reviewHeadline([])).toBeNull();
  });
  it("latest per agent, lowest score, summed findings and undismissed blockers", () => {
    const h = reviewHeadline([
      review("a", 80, "approve", [finding("WARNING"), finding("CRITICAL", true)]),
      review("b", 55, "request_changes", [finding("CRITICAL"), finding("CRITICAL")]),
      review(null, null, "comment", [finding("SUGGESTION")]),
      review("a", 10, "request_changes", [finding("CRITICAL")]), // older review of agent a: ignored
    ]);
    expect(h).toEqual({ verdict: "request_changes", score: 55, findingsCount: 5, blockers: 2 });
  });
  it("no scores → the newest review, verdict fallback", () => {
    expect(reviewHeadline([review("a", null, null, [])])).toEqual({
      verdict: "comment",
      score: null,
      findingsCount: 0,
      blockers: 0,
    });
  });
});
