# Cross-model review

Model: openai/gpt-5.6-terra
Tokens: in 26032 / out 4475

1. **High — Phase 2 (`buildFilesSection`, `buildBlastSection`, `buildFindingsSection`, `buildDocsSection`) / AC-33**  
   The plan does not actually wrap all untrusted prompt content with `wrapUntrusted()`. Only `fitText()` renders `wrapUntrusted(label, body)`, while changed-file paths/ranges, Blast symbols/callers, findings, and documents are rendered as raw section text and concatenated by `buildBriefMessages`. This violates AC-33 and leaves prompt-injection payloads in repo paths, findings, symbols, and docs outside the guard.  
   **Fix:** Make every source section render through a single wrapper at the section boundary, e.g. `wrapUntrusted("changed_files", renderedContent)`. Count the fully wrapped representation for quota enforcement. Do not rely on individual helpers to sometimes wrap content.

2. **High — Phases 2–3 / AC-24**  
   P1 does not guarantee the 8,000-token cap. The section quotas already sum to exactly 8,000, but `buildBriefMessages` adds blank separators and `Return the brief as JSON.` after section fitting. Phase 6 adds final total-budget enforcement, but AC-24 is P1. Thus a maximal normal P1 request can exceed the required budget.  
   **Fix:** Enforce the final `tokenizer.count` of the complete system and user messages in Phase 3, before the model call. Reserve framing/separator tokens within the fixed quotas or reduce content quotas accordingly. Test a fixture that fills every section and assert the actual submitted messages are `<= 8_000`.

3. **High — Decision Q7; Phase 3 context repository / AC-19**  
   The plan excludes documents attached only to disabled skills (`skills.enabled = true`). AC-19 requires the union of paths attached in the repository “in any agent or skill,” with no enabled-skill restriction. This changes the specified input set and can incorrectly mark Project Context incomplete.  
   **Fix:** Include `skill_context_docs` for all skills in the repo/workspace regardless of `skills.enabled`. Update the integration test so a disabled-skill-only attachment is included, not excluded.

4. **Medium — Phase 3 `BriefService.generate` / AC-13**  
   `generate()` reads `pull.headSha` before the LLM call, stores that SHA, and always returns `stale: false` with the same old SHA. If PR synchronization updates `pull_requests.head_sha` during the potentially 60-second generation, the saved brief is immediately stale, but the POST response violates AC-13.  
   **Fix:** After saving, re-read the current PR head SHA (scoped to the workspace) and compute `stale` from the saved record versus that current value. Add a test that changes `head_sha` while a gated model call is in flight and expects the POST response to return `stale: true`.

5. **Medium — Decision Q5; Phase 3 in-flight `Set<prId>` / AC-10**  
   The concurrency guard is process-local. Two requests routed to different Node processes/containers can both pass the `Set` check and generate simultaneously, violating the requirement that every concurrent POST for the PR gets `brief_in_progress`. “Loopback-only” does not establish a single-process deployment, and the spec does not make that limitation.  
   **Fix:** Use a shared/database-backed per-PR lock, such as a PostgreSQL advisory lock or an existing distributed lock facility, held for the generation duration and released in `finally`. Keep the local set only as an optional fast path. Add an integration-level test around the shared lock abstraction.

6. **Medium — Decision Q9; Phase 3 source collection / AC-21**  
   The plan adds `review_findings` to `missing_sources` only when there are no reviews. AC-21 requires missing sources when a source is unavailable **or empty**. A PR can have reviews but no findings after selecting latest reviews or filtering dismissed findings; that is an empty findings source and should be reported as missing.  
   **Fix:** Compute the selected, filtered findings first and add `review_findings` when that final collection is empty. Add tests for reviews with zero findings and reviews whose findings are all dismissed.

7. **Medium — Phases 5–6 `FileCard` effects / AC-73**  
   The proposed P1 effect is keyed only on `[focused]`. The P2 line-scroll behavior is described as an extension of that flow but does not specify adding `focusLine` to the dependencies. Navigating from `?file=a&line=10` to `?file=a&line=20` leaves `focused === true`, so the effect need not rerun and the new line will not be scrolled to or highlighted reliably.  
   **Fix:** Use an effect keyed on both `focused` and `focusLine`, and perform scrolling after the card is open/rendered. Add a test that rerenders the same focused file with a different line and asserts scrolling moves to the new row.

8. **Low — Phase 2 `buildFilesSection` / AC-26**  
   The file-section algorithm can drop even the highest-churn file if one formatted line is larger than the section quota—for example, a file with a very long path or thousands of hunk ranges. It will emit only `+1 more files…`, contrary to AC-26’s requirement to retain the highest-churn files.  
   **Fix:** Bound/compact hunk-range output per file and truncate an oversized rendered file entry with an explicit truncation marker, so at least the highest-churn file path and statistics remain in the section. Add a pathological many-hunk test.

Overall verdict: the plan is detailed but not safe to implement as written: it misses the core prompt-isolation guarantee for several untrusted sources, delays a P1 token-budget guarantee until P2, contradicts the required Project Context source set, and has correctness gaps around stale responses and concurrent generation.
