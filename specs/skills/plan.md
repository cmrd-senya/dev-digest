# Skills: plan

Status: done (browser check pending) · Spec: [`spec.md`](./spec.md)

1. Contracts (both `@devdigest/shared` copies): `SkillSource += imported_file`,
   `SkillInput`, `SkillListItem`, `SkillImportPreview`, `Agent.skill_count`,
   `PromptAssembly.skills_tokens`.
2. reviewer-core: skills block in the system message (`prompt.ts`), tests.
3. Server `modules/skills`: `repository.ts`, `service.ts`, `import.ts` (pure
   extraction), `helpers.ts` (DTO), `routes.ts`; register in `modules/index.ts`.
   `renderSkill` lives in reviewer-core; run-executor reads links through
   `container.agentsRepo`, so no new container entry.
4. Agents: `skill_count` on list/get (one grouped query), workspace check on link.
5. run-executor: resolve effective skills, pass to `reviewPullRequest`, log line,
   `skills_tokens` in the trace.
6. Seed: Test Quality Reviewer + 3 skills; prompt doc + importable
   `examples/flaky-tests.md`.
7. Tests: server unit (import, render), `skills.it.test.ts`.
8. Client: contracts copy, `lib/hooks/skills.ts`, nav item, `/skills` page
   (`SkillsListView`, `SkillCard`, `SkillPreviewDrawer`, `SkillEditorModal`,
   `ImportSkillModal`), Agent editor `SkillsTab`, `AgentCard` count, trace token
   label; component tests.
9. Docs: package READMEs/code maps, `docs/agent-prompts/README.md` assembly order.
10. Verify: typecheck + tests in all three packages, run the app, LEARNINGS.
