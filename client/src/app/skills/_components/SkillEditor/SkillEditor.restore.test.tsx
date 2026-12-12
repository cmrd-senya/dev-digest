import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillListItem, SkillVersion } from "@devdigest/shared";
import messages from "../../../../../messages/en/skills.json";
import { ToastProvider } from "@/lib/toast";
import { SkillEditor } from "./SkillEditor";

/* Restore with the real hooks and a real QueryClient; only `fetch` is faked.
   Guards docs/features/skill-versions/spec.md R2.4: the draft reset must run
   even when the user leaves the Versions tab before the restore returns.
   TanStack skips per-call mutate callbacks of an unmounted caller, so if the
   mutation lived in VersionsTab this test would fail. */

const SKILL: SkillListItem = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag happy-path-only tests.",
  type: "rubric",
  source: "manual",
  body: "CURRENT BODY",
  enabled: true,
  version: 3,
  linked_agents: 0,
};
const VERSIONS: SkillVersion[] = [
  { version: 3, body: "CURRENT BODY", note: null, restored_from: null, created_at: "2026-05-03T10:00:00.000Z" },
  { version: 1, body: "OLD BODY", note: null, restored_from: null, created_at: "2026-05-01T10:00:00.000Z" },
];
const RESTORED: SkillListItem = { ...SKILL, version: 4, body: "OLD BODY" };

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let releaseRestore: () => void;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  const restoreDone = new Promise<void>((resolve) => {
    releaseRestore = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
      calls.push(route);
      if (route === "GET /skills/sk1/versions") return json(VERSIONS);
      if (route === "POST /skills/sk1/versions/1/restore") {
        await restoreDone; // held open until the test switches tabs
        return json(RESTORED);
      }
      return json([]);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SkillEditor restore", () => {
  it("resets the Config draft when a restore lands after leaving the Versions tab", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const ui = (tab: "versions" | "config", skill: SkillListItem) => (
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ skills: messages }} timeZone="UTC">
          <ToastProvider>
            <SkillEditor skill={skill} tab={tab} onTab={() => {}} onCreated={() => {}} onClose={() => {}} />
          </ToastProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );

    const { rerender } = render(ui("versions", SKILL));
    fireEvent.click(await screen.findByRole("button", { name: /^Restore$/ }));
    await waitFor(() => expect(calls).toContain("POST /skills/sk1/versions/1/restore"));

    // The user switches to Config while the request is still in flight.
    rerender(ui("config", SKILL));
    expect(screen.getByRole("textbox", { name: "Skill body" })).toHaveValue("CURRENT BODY");

    // The request finishes; the page then passes the restored skill down (as the
    // detail query does in the app).
    await act(async () => releaseRestore());
    expect(await screen.findByText("Restored v1 as v4")).toBeInTheDocument();
    rerender(ui("config", RESTORED));

    expect(screen.getByRole("textbox", { name: "Skill body" })).toHaveValue("OLD BODY");
    expect(screen.queryByText("unsaved")).toBeNull();
  });
});
