import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { SkillListItem } from "@devdigest/shared";
import messages from "../../../../../messages/en/skills.json";
import { SkillCard } from "./SkillCard";

afterEach(cleanup);

const SKILL: SkillListItem = {
  id: "sk1",
  name: "uncovered-branches",
  description: "Flag untested branches.",
  type: "rubric",
  source: "imported_file",
  body: "b",
  enabled: true,
  version: 1,
  linked_agents: 3,
};

function renderCard(props: Partial<React.ComponentProps<typeof SkillCard>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ skills: messages }}>
      <SkillCard skill={SKILL} {...props} />
    </NextIntlClientProvider>,
  );
}

describe("SkillCard", () => {
  it("renders name, description, type, source and linked agent count", () => {
    renderCard();
    expect(screen.getByText("uncovered-branches")).toBeInTheDocument();
    expect(screen.getByText("Flag untested branches.")).toBeInTheDocument();
    expect(screen.getByText("rubric")).toBeInTheDocument();
    expect(screen.getByText("Imported")).toBeInTheDocument();
    expect(screen.getByText("3 agents")).toBeInTheDocument();
  });

  it("pluralises the agent count", () => {
    renderCard({ skill: { ...SKILL, linked_agents: 1 } });
    expect(screen.getByText("1 agent")).toBeInTheDocument();
  });

  it("toggling does not open the skill", () => {
    const onClick = vi.fn();
    const onToggle = vi.fn();
    const { container } = renderCard({ onClick, onToggle });
    const toggle = container.querySelector("[role=switch], button")!;
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(false);
    expect(onClick).not.toHaveBeenCalled();
  });
});
