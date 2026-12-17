/* context.ts — runtime Project Context constants for the web app.
   Mirrors the contract (the client imports only types from `@devdigest/shared`);
   `satisfies` and context.test.ts catch drift. */
import type { ContextCategory } from "@devdigest/shared";

/** Document categories in display order (contract enum `ContextCategory`). */
export const CONTEXT_CATEGORIES = ["specs", "docs", "insights", "other"] as const satisfies readonly ContextCategory[];

/** Most docs one agent or skill may attach per repo (`CONTEXT_MAX_ATTACHMENTS`). */
export const CONTEXT_MAX_ATTACHMENTS = 50;
