# Conventions Extractor: plan

Status: in progress · Spec: [`spec.md`](./spec.md)

1. Contracts (both `@devdigest/shared` copies): `ConventionStatus`, extended
   `ConventionCandidate`, `ConventionList`, `ConventionPatch`;
   `SkillInput.source += extracted`.
2. Schema: `conventions` + `status`, `category`, `evidence_start_line`,
   `evidence_end_line`, `sample_count`, `created_at`; `pnpm db:generate`.
3. Server `modules/conventions`: `helpers.ts` (grounding, dedupe, DTO, pure),
   `prompt.ts`, `constants.ts`, `repository.ts`, `service.ts`, `routes.ts`;
   register in `modules/index.ts`; `ConflictError` in `platform/errors.ts`.
4. Server tests: `conventions-helpers.test.ts`, `conventions.it.test.ts`.
5. Client: contracts copy, `lib/conventions.ts`, `lib/hooks/conventions.ts`, nav
   item, page `repos/[repoId]/conventions`, `ConventionsWorkspace`,
   `ConventionCard`, `CreateSkillModal`, strings; component tests.
6. API Contract Reviewer texts in `api-contract-reviewer/`.
7. Docs: package code maps, READMEs; verify; LEARNINGS.
