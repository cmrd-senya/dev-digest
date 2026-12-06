import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConventionCandidate, ConventionList } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/conventions.json";
import { ToastProvider } from "@/lib/toast";

/* Mocked at the network boundary: the real hooks, QueryClient and modal run. */

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

import { ConventionsWorkspace } from "./ConventionsWorkspace";

const REPO = {
  id: "r1",
  workspace_id: "w",
  owner: "acme",
  name: "quick-blog",
  full_name: "acme/quick-blog",
  default_branch: "main",
  clone_path: "/tmp/x",
  last_polled_at: null,
  created_by: null,
};

const cand = (id: string, rule: string, status: ConventionCandidate["status"]): ConventionCandidate => ({
  id,
  rule,
  category: "error handling",
  evidence_path: "src/a.ts",
  evidence_snippet: "throw new NotFoundError('x');",
  evidence_start_line: 3,
  evidence_end_line: 3,
  confidence: 0.8,
  accepted: status === "accepted",
  status,
  created_at: "2026-12-06T11:00:00.000Z",
});

const EMPTY: ConventionList = { candidates: [], last_scan_at: null, sample_count: 0 };
const LISTED: ConventionList = {
  candidates: [cand("1", "RULE-ONE", "pending"), cand("2", "RULE-TWO", "rejected")],
  last_scan_at: "2026-12-06T11:00:00.000Z",
  sample_count: 12,
};

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const fail = (status: number, message: string): Reply => ({
  status,
  body: { error: { code: status === 409 ? "conflict" : "not_found", message } },
});

let routes: Record<string, (body: unknown) => Reply>;
const calls: { method: string; path: string; body: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path}`];
      const reply = handler ? handler(body) : fail(404, `no route ${method} ${path}`);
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
  nav.push.mockReset();
});

function renderWs() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ conventions: messages }} now={new Date("2026-12-06T12:00:00Z")}>
        <ToastProvider>
          <ConventionsWorkspace repoId="r1" repo={REPO} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("ConventionsWorkspace", () => {
  it("runs the first extraction from the empty state and shows the run result", async () => {
    routes = {
      "GET /repos/r1/conventions": () => ok(EMPTY),
      "POST /repos/r1/conventions/extract": () =>
        ok({ ...LISTED, run: { sent_files: 12, returned: 5, grounded: 2, added: 2 } }),
    };
    renderWs();
    fireEvent.click(await screen.findByRole("button", { name: /Run extraction/ }));
    expect(await screen.findByText("RULE-ONE")).toBeInTheDocument();
    expect(screen.getByText(/5 proposed · 2 passed the evidence check · 2 new/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("says when a run found nothing grounded", async () => {
    routes = {
      "GET /repos/r1/conventions": () => ok(EMPTY),
      "POST /repos/r1/conventions/extract": () =>
        ok({ ...EMPTY, last_scan_at: "2026-12-06T11:59:00.000Z", run: { sent_files: 12, returned: 3, grounded: 0, added: 0 } }),
    };
    renderWs();
    fireEvent.click(await screen.findByRole("button", { name: /Run extraction/ }));
    expect(await screen.findByText("No grounded conventions found")).toBeInTheDocument();
  });

  it("shows the server's message when the extraction fails", async () => {
    routes = {
      "GET /repos/r1/conventions": () => ok(EMPTY),
      "POST /repos/r1/conventions/extract": () => fail(409, "The repo is not indexed yet."),
    };
    renderWs();
    fireEvent.click(await screen.findByRole("button", { name: /Run extraction/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Extraction failed");
    expect(alert).toHaveTextContent("The repo is not indexed yet.");
  });

  it("shows a load error and retries", async () => {
    let fails = true;
    routes = { "GET /repos/r1/conventions": () => (fails ? fail(404, "Repo not found") : ok(LISTED)) };
    renderWs();
    expect(await screen.findByText("Could not load conventions.")).toBeInTheDocument();
    fails = false;
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    expect(await screen.findByText("RULE-ONE")).toBeInTheDocument();
  });

  it("accepts a candidate, then creates a skill from it and opens the skill", async () => {
    routes = {
      "GET /repos/r1/conventions": () => ok(LISTED),
      "PATCH /conventions/1": () => ok(cand("1", "RULE-ONE", "accepted")),
      "POST /skills": (body) => ok({ id: "s9", ...(body as object) }),
    };
    renderWs();
    expect(await screen.findByText("0 of 2 accepted")).toBeInTheDocument();
    expect(screen.getByText(/Detected from 12 sample files/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create skill/ })).toBeDisabled();

    const card = screen.getByRole("article", { name: "RULE-ONE" });
    fireEvent.click(within(card).getByRole("button", { name: /^Accept$/ }));
    await waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/conventions/1", body: { status: "accepted" } }));
    expect(await screen.findByText("1 of 2 accepted")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create skill/ }));
    const dialog = await screen.findByText("Create skill from conventions");
    expect(dialog).toBeInTheDocument();
    const createButtons = screen.getAllByRole("button", { name: /Create skill/ });
    fireEvent.click(createButtons[createButtons.length - 1]!);

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/skills/s9"));
    const saved = calls.find((c) => c.method === "POST" && c.path === "/skills")!.body as { body: string };
    expect(saved).toMatchObject({ type: "convention", source: "extracted" });
    expect(saved.body).toContain("RULE-ONE");
    expect(saved.body).not.toContain("RULE-TWO");
  });
});
