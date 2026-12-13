import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusReport } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/blast.json";
import { BlastRadius } from "./BlastRadius";

/* Mocked at the network boundary: the real hooks and QueryClient run. */

const REPORT: BlastRadiusReport = {
  changed_symbols: [
    { name: "rateLimit", file: "src/middleware/ratelimit.ts", kind: "function" },
    { name: "bucketKey", file: "src/middleware/ratelimit.ts", kind: "function" },
    { name: "unused", file: "src/middleware/ratelimit.ts", kind: "const" },
  ],
  changed_files: 1,
  downstream: [
    {
      symbol: "rateLimit",
      callers: [
        { name: "publicRouter", file: "src/api/public/index.ts", line: 23 },
        { name: "webhookHandler", file: "src/api/public/webhooks.ts", line: 45 },
      ],
      endpoints_affected: ["GET /api/public/items", "POST /api/public/webhooks"],
      crons_affected: [],
    },
    {
      symbol: "bucketKey",
      callers: [{ name: "resetBuckets", file: "src/jobs/reset-buckets.ts", line: 8 }],
      endpoints_affected: [],
      crons_affected: ["reset-rate-buckets"],
    },
  ],
  summary: "3 changed symbols · 3 callers · 2 endpoints · 1 cron",
  stats: { symbols: 3, callers: 3, endpoints: 2, crons: 1 },
  impacted_endpoints: ["GET /api/public/items", "POST /api/public/webhooks"],
  impacted_crons: ["reset-rate-buckets"],
  source_ref: "abc123",
  degraded: false,
  reason: null,
};

type Reply = { status: number; body: unknown };
let routes: Record<string, () => Reply>;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
      calls.push(key);
      const reply = routes[key]?.() ?? { status: 404, body: { error: { code: "not_found", message: key } } };
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderBlast(repoFullName: string | null = "acme/payments-api") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast: messages }}>
        <BlastRadius prId="p1" repoId="r1" repoFullName={repoFullName} headSha="headsha" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("BlastRadius", () => {
  it("shows the summary counts, callers as file:line links and the endpoint and cron chips", async () => {
    routes = { "GET /pulls/p1/blast": () => ({ status: 200, body: REPORT }) };
    renderBlast();

    const link = await screen.findByRole("link", { name: "src/api/public/index.ts:23" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/payments-api/blob/abc123/src/api/public/index.ts#L23");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("publicRouter")).toBeInTheDocument();

    const stats = screen.getByLabelText(REPORT.summary);
    expect(stats).toHaveTextContent("3symbols3callers2endpoints1cron/jobs");

    const endpoints = screen.getByRole("list", { name: "Endpoints that depend on rateLimit" });
    expect(within(endpoints).getByText("GET /api/public/items")).toBeInTheDocument();
    const crons = screen.getByRole("list", { name: "Cron jobs that depend on bucketKey" });
    expect(within(crons).getByText("reset-rate-buckets")).toBeInTheDocument();

    expect(screen.getByText("2 callers")).toBeInTheDocument();
    expect(screen.getByText("1 caller")).toBeInTheDocument();
    expect(screen.getByText("1 changed symbol has no downstream callers.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("collapses and expands a symbol", async () => {
    routes = { "GET /pulls/p1/blast": () => ({ status: 200, body: REPORT }) };
    renderBlast();
    const toggle = await screen.findByRole("button", { name: "Show or hide callers of rateLimit" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "src/api/public/index.ts:23" })).not.toBeInTheDocument();
  });

  it("shows a clear message when nothing calls the changed symbols", async () => {
    routes = {
      "GET /pulls/p1/blast": () => ({
        status: 200,
        body: {
          ...REPORT,
          downstream: [],
          impacted_endpoints: [],
          impacted_crons: [],
          stats: { symbols: 3, callers: 0, endpoints: 0, crons: 0 },
        },
      }),
    };
    renderBlast();
    expect(await screen.findByText("3 changed symbols have no downstream callers.")).toBeInTheDocument();
  });

  it("marks an incomplete index with its reason and resyncs on click", async () => {
    let updatedAt = "2026-12-01T00:00:00Z";
    routes = {
      "GET /pulls/p1/blast": () => ({ status: 200, body: { ...REPORT, degraded: true, reason: "index_partial" } }),
      "GET /repos/r1/index-state": () => ({ status: 200, body: { status: "partial", updatedAt } }),
      "POST /repos/r1/resync": () => {
        updatedAt = "2026-12-12T00:00:00Z";
        return { status: 202, body: { status: "queued" } };
      },
    };
    renderBlast();
    const status = await screen.findByRole("status");
    expect(within(status).getByText("Index incomplete")).toBeInTheDocument();
    expect(within(status).getByText(/The index is partial/)).toBeInTheDocument();

    await waitFor(() => expect(calls).toContain("GET /repos/r1/index-state"));
    fireEvent.click(within(status).getByRole("button", { name: /Resync index/ }));
    await waitFor(() => expect(calls).toContain("POST /repos/r1/resync"));
    await waitFor(() => expect(calls.filter((c) => c === "GET /pulls/p1/blast")).toHaveLength(2));
  });

  it("lists endpoints the server could not attribute to a symbol", async () => {
    routes = {
      "GET /pulls/p1/blast": () => ({
        status: 200,
        body: { ...REPORT, impacted_endpoints: [...REPORT.impacted_endpoints, "DELETE /api/x"] },
      }),
    };
    renderBlast();
    const other = await screen.findByRole("list", { name: "Other affected endpoints" });
    expect(within(other).getByText("DELETE /api/x")).toBeInTheDocument();
  });

  it("says when the PR has no changed files", async () => {
    routes = {
      "GET /pulls/p1/blast": () => ({
        status: 200,
        body: {
          ...REPORT,
          changed_symbols: [],
          changed_files: 0,
          downstream: [],
          impacted_endpoints: [],
          impacted_crons: [],
          stats: { symbols: 0, callers: 0, endpoints: 0, crons: 0 },
        },
      }),
    };
    renderBlast();
    expect(await screen.findByText("This pull request has no changed files to map.")).toBeInTheDocument();
  });

  it("renders plain text instead of links until the repo name is known", async () => {
    routes = { "GET /pulls/p1/blast": () => ({ status: 200, body: REPORT }) };
    renderBlast(null);
    expect(await screen.findByText("src/api/public/index.ts:23")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an inline error with retry when the map fails to load", async () => {
    routes = { "GET /pulls/p1/blast": () => ({ status: 404, body: { error: { code: "not_found", message: "nope" } } }) };
    renderBlast();
    expect(await screen.findByText("Couldn't load the blast radius")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });
});

describe("BlastRadius symbol labels", () => {
  it("adds () only to functions and methods", async () => {
    routes = {
      "GET /pulls/p1/blast": () => ({
        status: 200,
        body: {
          ...REPORT,
          changed_symbols: [...REPORT.changed_symbols, { name: "Repo", file: "src/repo.ts", kind: "class" }],
          downstream: [...REPORT.downstream, { ...REPORT.downstream[1]!, symbol: "Repo" }],
        },
      }),
    };
    renderBlast();
    expect(await screen.findByText("rateLimit()")).toBeInTheDocument();
    expect(screen.getByText("Repo")).toBeInTheDocument();
  });
});

describe("BlastRadius degraded without a fix", () => {
  it("shows the reason but no Resync button when repo intel is off", async () => {
    routes = { "GET /pulls/p1/blast": () => ({ status: 200, body: { ...REPORT, degraded: true, reason: "flag_off" } }) };
    renderBlast();
    const status = await screen.findByRole("status");
    expect(within(status).getByText(/Repo intelligence is turned off/)).toBeInTheDocument();
    expect(within(status).queryByRole("button")).not.toBeInTheDocument();
  });
});
