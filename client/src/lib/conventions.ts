/* conventions.ts — runtime constants for the Conventions page
   (docs/features/conventions-extractor/spec.md). Mirrors the contract; the client
   bundles no runtime code from `@devdigest/shared`, only types. */
import type { ConventionStatus } from "@devdigest/shared";

export const CONVENTION_STATUSES = ["pending", "accepted", "rejected"] as const satisfies readonly ConventionStatus[];

/** Same limit as `CONVENTION_LIMITS` in the contract (PATCH /conventions/:id). */
export const CONVENTION_LIMITS = { rule: 500 } as const;
