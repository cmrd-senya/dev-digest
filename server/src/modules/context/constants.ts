import { MAX_CHECKOUT_FILE_BYTES } from '../../platform/contained-read.js';

/**
 * Project Context limits (specs/project-context/spec.md, NFR "Budgets").
 * Fixed constants: there is no per-agent or Settings option.
 */

/** Docs bigger than this are not listed (same cap as `readContainedFile`). */
export const MAX_DOC_BYTES = MAX_CHECKOUT_FILE_BYTES;
/** At most this many docs are listed per repo (AC-4). */
export const MAX_LISTED_DOCS = 2000;
/** One `specs` entry is truncated to this many tokens (AC-39). */
export const MAX_DOC_TOKENS = 20_000;
/** The whole Project context block stays within this many tokens (AC-40). */
export const MAX_BLOCK_TOKENS = 50_000;
/** Appended on its own line to a truncated entry (AC-39). */
export const TRUNCATION_MARKER = '[truncated by DevDigest]';
/** Extensions of listed documents, matched case-insensitively. */
export const DOC_EXTENSIONS = ['.md', '.mdx'] as const;
