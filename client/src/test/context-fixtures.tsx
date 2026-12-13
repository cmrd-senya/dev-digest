/* Test helpers for the Project Context components: a fetch stub routed on
   `${method} ${pathname}` (query string in `calls`), a fresh QueryClient and
   the next-intl namespaces they use. Real hooks run; only the network is fake. */
import React from "react";
import { render, type RenderResult } from "@testing-library/react";
import { vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocList, SpecFile } from "@devdigest/shared";
import context from "../../messages/en/context.json";
import agents from "../../messages/en/agents.json";
import skills from "../../messages/en/skills.json";
import { ToastProvider } from "@/lib/toast";

export type Reply = { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
export type Route = (body: unknown, search: URLSearchParams) => Reply;
export const ok = (body: unknown) => ({ status: 200, body });
export const fail = (status: number, message = "nope") => ({
  status,
  body: { error: { code: status === 404 ? "not_found" : "error", message } },
});

export interface FetchStub {
  routes: Record<string, Route>;
  calls: { method: string; path: string; search: string; body: unknown }[];
}

export function stubFetch(routes: Record<string, Route>): FetchStub {
  const stub: FetchStub = { routes, calls: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      stub.calls.push({ method, path: u.pathname, search: u.search, body });
      const handler = stub.routes[`${method} ${u.pathname}`];
      const reply = await (handler ? handler(body, u.searchParams) : fail(404, `no route ${method} ${u.pathname}`));
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return stub;
}

export function renderWithProviders(ui: React.ReactElement): RenderResult {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ context, agents, skills }}>
        <ToastProvider>{ui}</ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

export const doc = (path: string, extra: Partial<SpecFile> = {}): SpecFile => ({
  path,
  size: 10,
  tokens: 100,
  category: path.startsWith("specs/") ? "specs" : path.startsWith("docs/") ? "docs" : "other",
  used_by_agents: 0,
  used_by_agent_names: [],
  ...extra,
});

export const docList = (docs: SpecFile[], extra: Partial<ContextDocList> = {}): ContextDocList => ({
  cloned: true,
  docs,
  truncated: false,
  total_tokens: docs.reduce((n, d) => n + (d.tokens ?? 0), 0),
  missing: [],
  ...extra,
});

/** A promise you resolve later, to hold a request open. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
