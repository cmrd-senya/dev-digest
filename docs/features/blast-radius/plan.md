# Blast Radius: plan

Status: done · Spec: [`spec.md`](./spec.md)

1. Contracts (both `@devdigest/shared` copies): `contracts/blast.ts` with
   `BlastDegradedReason`, `BlastStats`, `BlastRadiusReport`; export from `index.ts`.
2. repo-intel facade (R3): per-symbol cap, same-file filter, `index_partial`,
   fallback reason, importer walk for endpoints; `test/repo-intel-blast.test.ts`.
3. Server `modules/blast`: `helpers.ts` (pure mapping), `service.ts` (ports +
   `BlastService`), `repository.ts` (PR + files lookup), `index.ts` (factory),
   `routes.ts` (`GET /pulls/:id/blast`, response schema); container getter;
   register in `modules/index.ts`.
4. Server tests: `test/blast-helpers.test.ts` (mapping), `test/blast.it.test.ts`
   (route over a mocked facade).
5. Client: `lib/hooks/blast.ts`, `OverviewTab/_components/BlastRadius/`
   (component, helpers, styles, test), strings in `messages/en/blast.json`,
   `page.tsx` passes `prId` / repo / head sha.
6. MCP: real `get_blast_radius` (`api-client` `getBlast`, output schema, tool,
   tests, README, spec table).
7. Docs: code maps, READMEs, specs indexes; verify; LEARNINGS.
