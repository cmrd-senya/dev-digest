import { describe, it, expect } from "vitest";
import type { Agent } from "@devdigest/shared";
import { changedFields, draftFrom } from "./helpers";

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};

describe("ConfigTab draft", () => {
  it("never carries `enabled`, which is toggled outside the form", () => {
    expect(draftFrom(AGENT)).not.toHaveProperty("enabled");
  });

  it("an untouched form has nothing to save", () => {
    const initial = draftFrom(AGENT);
    expect(changedFields(initial, { ...initial })).toEqual({});
  });

  it("returns only the edited fields", () => {
    const initial = draftFrom(AGENT);
    const draft = { ...initial, name: "Sec v2", repo_intel: false };
    expect(changedFields(initial, draft)).toEqual({ name: "Sec v2", repo_intel: false });
  });

  it("drops a field edited back to its starting value", () => {
    const initial = draftFrom(AGENT);
    expect(changedFields(initial, { ...initial, model: initial.model })).toEqual({});
  });
});
