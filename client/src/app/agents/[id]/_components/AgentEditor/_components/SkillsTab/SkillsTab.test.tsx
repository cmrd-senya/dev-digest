import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { Agent, AgentSkillLink, SkillListItem } from "@devdigest/shared";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import skillsMessages from "../../../../../../../../messages/en/skills.json";

const state = vi.hoisted(() => ({
  skills: [] as SkillListItem[],
  links: [] as AgentSkillLink[],
  mutate: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/hooks/skills", () => ({
  useSkills: () => ({ data: state.skills, isLoading: false, isError: false }),
  useAgentSkillLinks: () => ({ data: state.links, isLoading: false, isError: false }),
  useSetAgentSkills: () => ({ mutate: state.mutate }),
}));

import { SkillsTab } from "./SkillsTab";

const skill = (id: string, name: string, enabled = true): SkillListItem => ({
  id,
  name,
  description: name,
  type: "rubric",
  source: "manual",
  body: "b",
  enabled,
  version: 1,
  linked_agents: 1,
});

const AGENT = { id: "ag1", name: "Test Quality Reviewer" } as Agent;

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ agents: agentsMessages, skills: skillsMessages }}>
      <SkillsTab agent={AGENT} />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.mutate.mockReset();
});

describe("Agent editor · Skills tab", () => {
  state.skills = [skill("s1", "edge-cases"), skill("s2", "over-mocking", false), skill("s3", "flaky-tests")];
  state.links = [
    { agent_id: "ag1", skill_id: "s2", order: 0 },
    { agent_id: "ag1", skill_id: "s1", order: 1 },
  ];

  it("shows linked skills first in prompt order and the linked count", () => {
    renderTab();
    expect(screen.getByText("2 of 3 enabled")).toBeInTheDocument();
    const names = within(screen.getByRole("list")).getAllByRole("listitem").map((li) => li.dataset.testid);
    expect(names).toEqual(["skill-row-over-mocking", "skill-row-edge-cases", "skill-row-flaky-tests"]);
    // a globally disabled skill is marked as such
    expect(within(screen.getByTestId("skill-row-over-mocking")).getByText("off")).toBeInTheDocument();
  });

  it("checking a skill appends it; unchecking removes it", () => {
    renderTab();
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach flaky-tests" }));
    expect(state.mutate).toHaveBeenLastCalledWith(["s2", "s1", "s3"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach over-mocking" }));
    expect(state.mutate).toHaveBeenLastCalledWith(["s1"]);
  });

  it("reorders a linked skill with the arrow keys on its handle", () => {
    renderTab();
    fireEvent.keyDown(screen.getByRole("button", { name: /Reorder edge-cases/ }), { key: "ArrowUp" });
    expect(state.mutate).toHaveBeenLastCalledWith(["s1", "s2"]);
    expect(screen.getByRole("button", { name: /Reorder flaky-tests/ })).toBeDisabled();
  });

  it("reorders by drag and drop", () => {
    renderTab();
    fireEvent.dragStart(screen.getByTestId("skill-row-edge-cases"), { dataTransfer: { effectAllowed: "" } });
    fireEvent.dragOver(screen.getByTestId("skill-row-over-mocking"));
    fireEvent.drop(screen.getByTestId("skill-row-over-mocking"));
    expect(state.mutate).toHaveBeenLastCalledWith(["s1", "s2"]);
  });
});
