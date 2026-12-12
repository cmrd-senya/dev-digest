/** Conventions Extractor limits (docs/features/conventions-extractor/spec.md). */

/** Top-ranked source files sent to the model (spec R2.1). */
export const SAMPLE_FILES = 12;

/**
 * Config files looked up in each config dir when present (spec R2.2). Style
 * configs come first; `package.json` (mostly dependencies) last.
 */
export const CONFIG_FILES = [
  'tsconfig.json',
  '.eslintrc',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.yml',
  '.eslintrc.yaml',
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.js',
  '.prettierrc.cjs',
  '.prettierrc.yml',
  '.prettierrc.yaml',
  'prettier.config.js',
  'prettier.config.cjs',
  'prettier.config.mjs',
  '.editorconfig',
  'package.json',
] as const;

/** Config lookup: repo root + up to 2 top-level package folders of the samples. */
export const CONFIG_DIRS = 3;
/** Most config files sent, so configs never crowd out source files. */
export const MAX_CONFIG_FILES = 6;

/** Per-file truncation before the prompt (spec R2.3). */
export const FILE_MAX_LINES = 300;
export const FILE_MAX_CHARS = 12_000;

/** Most candidates the model may return (spec R3.3). */
export const MAX_CANDIDATES = 12;

export const RULE_MAX = 500;
export const CATEGORY_MAX = 40;
/** Longest snippet kept as evidence. */
export const SNIPPET_MAX_LINES = 15;
/** Shortest evidence, in non-whitespace chars: `});` or `export` proves nothing (spec R4.4). */
export const MIN_SNIPPET_CHARS = 10;

export const EXTRACT_SCHEMA_NAME = 'ConventionExtraction';
export const EXTRACT_TIMEOUT_MS = 120_000;
export const EXTRACT_MAX_TOKENS = 4_000;
