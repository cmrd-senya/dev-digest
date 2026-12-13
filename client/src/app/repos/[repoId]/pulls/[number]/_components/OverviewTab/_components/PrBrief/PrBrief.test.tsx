import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusReport, PrBriefRecord, PrBriefResponse, PrFile, ReviewRecord } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import blast from "../../../../../../../../../../messages/en/blast.json";
import prReview from "../../../../../../../../../../messages/en/prReview.json";
import { stubFetch, ok, fail, deferred, type FetchStub, type Route } from "@/test/context-fixtures";
import { PrBrief } from "./PrBrief";
import { OverviewTab } from "../../OverviewTab";

/* Real hooks and QueryClient; only the network is stubbed (client LEARNINGS 2026-12-06). */

vi.mock("next/navigation", () => ({ usePathname: () => "/repos/r1/pulls/482" }));

const FILES: PrFile[] = [
  { path: "src/middleware/ratelimit.ts", additions: 84, deletions: 0 },
  { path: "src/config.ts", additions: 4, deletions: 0 },
];

const REPORT: BlastRadiusReport = {
  changed_symbols: [],
  downstream: [],
  summary: "0 symbols",
  changed_files: 2,
  stats: { symbols: 0, callers: 0, endpoints: 0, crons: 0 },
  impacted_endpoints: [],
  impacted_crons: [],
  source_ref: "blastref",
  degraded: false,
  reason: null,
};

const RECORD: PrBriefRecord = {
  version: 1,
  head_sha: "a1b2c3d4e5f6",
  generated_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  model: "openai/gpt-4.1",
  summary: "Adds a token-bucket rate limiter.",
  risks: [
    {
      kind: "security",
      title: "Secret committed in config",
      explanation: "A live key is in plain text.",
      severity: "high",
      file_refs: ["src/config.ts"],
    },
  ],
  review_focus: [
    { file: "src/middleware/ratelimit.ts", line: 12, reason: "Key derivation" },
    { file: "src/api/public/index.ts", line: 23, reason: "Caller of the limiter" },
  ],
  intent: null,
  missing_sources: ["intent", "smart_diff"],
};

const resp = (b: PrBriefRecord | null, extra: Partial<PrBriefResponse> = {}): PrBriefResponse => ({
  brief: b,
  stale: false,
  current_head_sha: "a1b2c3d4e5f6",
  ...extra,
});

let stub: FetchStub;
function setRoutes(routes: Record<string, Route>) {
  stub = stubFetch({ "GET /pulls/p1/blast": () => ok(REPORT), ...routes });
}

beforeEach(() => setRoutes({ "GET /pulls/p1/brief": () => ok(resp(RECORD)) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ brief, blast, prReview }}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const renderBrief = (repoFullName: string | null = "acme/payments-api", reviews?: ReviewRecord[]) =>
  wrap(
    <PrBrief
      prId="p1"
      repoId="r1"
      repoFullName={repoFullName}
      headSha="a1b2c3d4e5f6"
      files={FILES}
      reviews={reviews}
    />,
  );

const briefCalls = (method: string) => stub.calls.filter((c) => c.method === method && c.path === "/pulls/p1/brief");

describe("PrBrief", () => {
  it("shows the empty state with Generate brief when there is no brief (AC-49)", async () => {
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp(null)) });
    renderBrief();
    expect(await screen.findByRole("button", { name: /Generate brief/ })).toBeInTheDocument();
    expect(screen.getByText("No brief yet")).toBeInTheDocument();
  });

  /** First GET → no brief; any later GET never answers, so a rendered brief must come from the POST. */
  const firstGetThenHang = (): Route => {
    let n = 0;
    return () => (n++ === 0 ? ok(resp(null)) : deferred<{ status: number; body: unknown }>().promise);
  };

  it("Generate posts and renders the returned brief from the cache (AC-50)", async () => {
    setRoutes({
      "GET /pulls/p1/brief": firstGetThenHang(),
      "POST /pulls/p1/brief": () => ok(resp(RECORD)),
    });
    renderBrief();
    fireEvent.click(await screen.findByRole("button", { name: /Generate brief/ }));
    expect(await screen.findByText("Adds a token-bucket rate limiter.")).toBeInTheDocument();
    expect(briefCalls("POST")).toHaveLength(1);
  });

  it("keeps Generate and refresh disabled while the POST is in flight (AC-51)", async () => {
    const held = deferred<{ status: number; body: unknown }>();
    setRoutes({
      "GET /pulls/p1/brief": () => ok(resp(RECORD)),
      "POST /pulls/p1/brief": () => held.promise,
    });
    renderBrief();
    const refresh = await screen.findByRole("button", { name: /Refresh brief/ });
    fireEvent.click(refresh);
    await waitFor(() => expect(screen.getByRole("button", { name: /Refresh brief/ })).toBeDisabled());
    held.resolve(ok(resp(RECORD)));
    await waitFor(() => expect(screen.getByRole("button", { name: /Refresh brief/ })).not.toBeDisabled());

    // Empty state: the Generate button is disabled too.
    cleanup();
    const held2 = deferred<{ status: number; body: unknown }>();
    setRoutes({ "GET /pulls/p1/brief": firstGetThenHang(), "POST /pulls/p1/brief": () => held2.promise });
    renderBrief();
    fireEvent.click(await screen.findByRole("button", { name: /Generate brief/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Generating brief/ })).toBeDisabled());
    held2.resolve(ok(resp(RECORD)));
    await screen.findByText("Adds a token-bucket rate limiter.");
  });

  it("a failed POST shows an inline error with the server message and Retry; the old brief stays (AC-53)", async () => {
    setRoutes({
      "GET /pulls/p1/brief": () => ok(resp(RECORD)),
      "POST /pulls/p1/brief": () => fail(502, "Brief generation failed: provider down"),
    });
    renderBrief();
    fireEvent.click(await screen.findByRole("button", { name: /Refresh brief/ }));
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent("Brief generation failed: provider down");
    expect(screen.getByText("Adds a token-bucket rate limiter.")).toBeInTheDocument();
    fireEvent.click(within(note).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(briefCalls("POST")).toHaveLength(2));
  });

  it("a failed GET shows an inline error with Retry (AC-54)", async () => {
    setRoutes({ "GET /pulls/p1/brief": () => fail(500, "db down") });
    renderBrief();
    expect(await screen.findByText("Could not load the brief")).toBeInTheDocument();
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp(RECORD)) });
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    expect(await screen.findByText("Adds a token-bucket rate limiter.")).toBeInTheDocument();
  });

  it("banner: summary, relative time and model; Generated without (AC-55, AC-56)", async () => {
    renderBrief();
    expect(await screen.findByText("Adds a token-bucket rate limiter.")).toBeInTheDocument();
    expect(screen.getByText("generated 2 hours ago · openai/gpt-4.1")).toBeInTheDocument();
    expect(screen.getByText("Generated without: Intent, Smart Diff")).toBeInTheDocument();
  });

  it("Intent card only when the brief has an intent (AC-57)", async () => {
    const { unmount } = renderBrief();
    await screen.findByText("Adds a token-bucket rate limiter.");
    expect(screen.queryByRole("region", { name: "Intent" })).toBeNull();
    unmount();
    setRoutes({
      "GET /pulls/p1/brief": () =>
        ok(resp({ ...RECORD, intent: { intent: "Stop abuse", in_scope: ["public API"], out_of_scope: ["admin"] } })),
    });
    renderBrief();
    const card = await screen.findByRole("region", { name: "Intent" });
    expect(within(card).getByText("Stop abuse")).toBeInTheDocument();
    expect(within(card).getByText("public API")).toBeInTheDocument();
    expect(within(card).getByText("admin")).toBeInTheDocument();
  });

  it("risk rows: title, first file with tooltip, severity label (AC-58)", async () => {
    renderBrief();
    const card = await screen.findByRole("region", { name: "Risk areas" });
    expect(within(card).getByText("Secret committed in config")).toBeInTheDocument();
    expect(within(card).getByText("High severity:")).toBeInTheDocument();
    expect(within(card).getByTitle("src/config.ts")).toHaveTextContent("src/config.ts");
  });

  it("no risks → noRisks (AC-60); no focus → empty message (AC-64)", async () => {
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp({ ...RECORD, risks: [], review_focus: [] })) });
    renderBrief();
    expect(await screen.findByText("No notable risks flagged.")).toBeInTheDocument();
    expect(screen.getByText("Nothing specific to read first")).toBeInTheDocument();
  });

  it("renders the Blast radius block next to the risks (AC-62)", async () => {
    renderBrief();
    expect(await screen.findByRole("region", { name: "Blast radius" })).toBeInTheDocument();
  });

  it("review focus: items in order with count; diff links and GitHub links (AC-63, AC-71, AC-74, AC-77)", async () => {
    renderBrief();
    const card = await screen.findByRole("region", { name: /Review focus/ });
    expect(within(card).getByText(/2 items/)).toBeInTheDocument();
    const items = within(card).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("src/middleware/ratelimit.ts:12— Key derivation");
    expect(items[1]).toHaveTextContent("src/api/public/index.ts:23— Caller of the limiter");

    const links = within(card).getAllByRole("link");
    expect(links[0]!.getAttribute("href")).toContain("tab=diff&file=");
    expect(links[0]!.getAttribute("href")).toContain("&line=12");
    expect(links[0]).not.toHaveAttribute("target");
    expect(links[1]).toHaveAttribute("target", "_blank");
    await waitFor(() =>
      expect(links[1]!.getAttribute("href")).toBe(
        "https://github.com/acme/payments-api/blob/blastref/src/api/public/index.ts#L23",
      ),
    );
    // Focusable, with the full path as a tooltip.
    links[0]!.focus();
    expect(document.activeElement).toBe(links[0]);
    expect(within(links[0]!).getByTitle("src/middleware/ratelimit.ts")).toBeInTheDocument();
  });

  it("model text renders as literal text (AC-70)", async () => {
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp({ ...RECORD, summary: "<b>x</b> **bold**" })) });
    const { container } = renderBrief();
    expect(await screen.findByText("<b>x</b> **bold**")).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
  });

  it("stale: badge with the short sha and Regenerate posts (AC-65)", async () => {
    let regenerated = false;
    setRoutes({
      "GET /pulls/p1/brief": () =>
        ok(regenerated ? resp(RECORD) : resp(RECORD, { stale: true, current_head_sha: "ffff0000" })),
      "POST /pulls/p1/brief": () => {
        regenerated = true;
        return ok(resp(RECORD));
      },
    });
    renderBrief();
    expect(await screen.findByText("Generated for a1b2c3d, PR has new commits")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Regenerate/ }));
    await waitFor(() => expect(briefCalls("POST")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/PR has new commits/)).toBeNull());
  });

  it("dropped note when grounding removed items (AC-66)", async () => {
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp({ ...RECORD, dropped: { risks: 1, review_focus: 1 } })) });
    renderBrief();
    expect(await screen.findByText("2 items removed: file not in this PR")).toBeInTheDocument();
    cleanup();
    setRoutes({ "GET /pulls/p1/brief": () => ok(resp({ ...RECORD, dropped: { risks: 0, review_focus: 0 } })) });
    renderBrief();
    await screen.findByText("Adds a token-bucket rate limiter.");
    expect(screen.queryByText(/removed: file not in this PR/)).toBeNull();
  });

  it("cost and tokens of the generation (AC-67)", async () => {
    setRoutes({
      "GET /pulls/p1/brief": () =>
        ok(resp({ ...RECORD, usage: { tokens_in: 8200, tokens_out: 1300, cost_usd: 0.0013 } })),
    });
    renderBrief();
    expect(await screen.findByText("$0.0013 · 8.2K→1.3K tokens")).toBeInTheDocument();
    cleanup();
    setRoutes({
      "GET /pulls/p1/brief": () => ok(resp({ ...RECORD, usage: { tokens_in: 10, tokens_out: 5, cost_usd: null } })),
    });
    renderBrief();
    expect(await screen.findByText("— · 10→5 tokens")).toBeInTheDocument();
  });

  it("shows a skeleton while the first generation is pending (AC-52)", async () => {
    const held = deferred<{ status: number; body: unknown }>();
    setRoutes({ "GET /pulls/p1/brief": firstGetThenHang(), "POST /pulls/p1/brief": () => held.promise });
    renderBrief();
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Generate brief/ }));
    expect(await screen.findByRole("progressbar", { name: "Generating brief…" })).toBeInTheDocument();
    held.resolve(ok(resp(RECORD)));
    await screen.findByText("Adds a token-bucket rate limiter.");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("expanding a risk shows its explanation (AC-61)", async () => {
    renderBrief();
    const toggle = await screen.findByRole("button", { name: /Secret committed in config/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("A live key is in plain text.")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("A live key is in plain text.")).toBeInTheDocument();
  });

  it("a risk file opens Files changed (AC-76)", async () => {
    renderBrief();
    const link = await screen.findByRole("link", { name: "Open src/config.ts in Files changed" });
    expect(link.getAttribute("href")).toBe("/repos/r1/pulls/482?tab=diff&file=src%2Fconfig.ts");
  });

  it("with reviews, the verdict and score render with the summary (AC-68)", async () => {
    const reviews = [
      {
        id: "rv1",
        pr_id: "p1",
        agent_id: "a1",
        run_id: "run1",
        kind: "review",
        verdict: "request_changes",
        summary: "Review summary",
        score: 61,
        model: "m",
        created_at: "2026-12-01T00:00:00Z",
        findings: [{ severity: "CRITICAL", dismissed_at: null }],
      },
    ] as unknown as ReviewRecord[];
    renderBrief("acme/payments-api", reviews);
    expect(await screen.findByText("Adds a token-bucket rate limiter.")).toBeInTheDocument();
    expect(screen.getByText("61")).toBeInTheDocument();
    expect(screen.getByText(/Request changes|Changes requested/i)).toBeInTheDocument();
    expect(screen.queryByText("Review summary")).toBeNull();
  });

  it("OverviewTab renders PR Brief before Description (AC-48)", async () => {
    const { container } = wrap(
      <OverviewTab prBody="The description" prId="p1" repoId="r1" repoFullName="acme/payments-api" headSha="sha" files={FILES} />,
    );
    await screen.findByText("Adds a token-bucket rate limiter.");
    const text = container.textContent ?? "";
    expect(text.indexOf("PR Brief")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("PR Brief")).toBeLessThan(text.indexOf("Description"));
    expect(screen.getAllByRole("region", { name: "Blast radius" })).toHaveLength(1);
  });
});
