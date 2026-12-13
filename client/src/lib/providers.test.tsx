import { describe, it, expect, vi, beforeEach } from "vitest";

const { error } = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("./toast", () => ({
  notify: { error, success: vi.fn(), info: vi.fn() },
  ToastProvider: ({ children }: { children: unknown }) => children,
}));

import { makeQueryClient } from "./providers";

/** R1 (specs/pr-brief): a mutation can opt out of the global error toast. */
describe("makeQueryClient mutation errors", () => {
  beforeEach(() => error.mockReset());

  const runFailing = async (meta?: Record<string, unknown>) => {
    const qc = makeQueryClient();
    const m = qc.getMutationCache().build(qc, {
      mutationFn: async () => {
        throw new Error("boom");
      },
      meta,
    });
    await m.execute(undefined).catch(() => undefined);
  };

  it("does not toast when meta.inlineError is true", async () => {
    await runFailing({ inlineError: true });
    expect(error).not.toHaveBeenCalled();
  });

  it("toasts other mutation errors", async () => {
    await runFailing();
    expect(error).toHaveBeenCalledWith("boom");
  });
});
