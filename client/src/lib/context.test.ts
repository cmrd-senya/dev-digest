import { describe, it, expect } from "vitest";
import { CONTEXT_MAX_ATTACHMENTS as CONTRACT_MAX, ContextCategory } from "@devdigest/shared";
import { CONTEXT_CATEGORIES, CONTEXT_MAX_ATTACHMENTS } from "./context";

// Vitest resolves the shared contract at runtime (webpack in the app does not),
// so this is where the local mirror is checked against it.
describe("lib/context mirrors the contract", () => {
  it("has the same categories and attachment cap", () => {
    expect([...CONTEXT_CATEGORIES]).toEqual(ContextCategory.options);
    expect(CONTEXT_MAX_ATTACHMENTS).toBe(CONTRACT_MAX);
  });
});
