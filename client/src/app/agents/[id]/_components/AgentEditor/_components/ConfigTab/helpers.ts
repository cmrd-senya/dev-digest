import type { Agent } from "@devdigest/shared";
import type { UpdateAgentInput } from "@/lib/hooks/agents";

/** The agent fields the Config form edits. `enabled` is not one of them: it is
 *  toggled directly, like the toggle in the agent list. */
export type ConfigDraft = Pick<
  Agent,
  "name" | "description" | "provider" | "model" | "system_prompt" | "strategy" | "ci_fail_on" | "repo_intel"
>;

/** The form's starting values for an agent. */
export function draftFrom(agent: Agent): ConfigDraft {
  return {
    name: agent.name,
    description: agent.description,
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.system_prompt,
    strategy: agent.strategy,
    ci_fail_on: agent.ci_fail_on,
    repo_intel: agent.repo_intel,
  };
}

/**
 * Only the fields the user changed since the form was opened. Saving the whole
 * form would overwrite changes made elsewhere in the meantime (e.g. the agent
 * list toggle) with the values the form copied on mount.
 */
export function changedFields(initial: ConfigDraft, draft: ConfigDraft): UpdateAgentInput["patch"] {
  const patch: UpdateAgentInput["patch"] = {};
  for (const key of Object.keys(draft) as (keyof ConfigDraft)[]) {
    if (draft[key] !== initial[key]) Object.assign(patch, { [key]: draft[key] });
  }
  return patch;
}
