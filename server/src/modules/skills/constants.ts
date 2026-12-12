/** Import limits and names (spec R2). */
export const MAX_UPLOAD_BYTES = 1024 * 1024;
/** Uncompressed size cap of the skill core (zip-bomb guard). */
export const MAX_CORE_BYTES = 200_000;
/** Route body limit: base64 of MAX_UPLOAD_BYTES plus JSON overhead. */
export const IMPORT_BODY_LIMIT = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4096;
export const CORE_FILE_NAME = 'SKILL.md';
export const MARKDOWN_EXTENSIONS = ['.md', '.markdown'] as const;
/** Frontmatter keys the import reads; anything else is reported as ignored. */
export const READ_FRONTMATTER_KEYS: readonly string[] = ['name', 'description', 'type'];
/** Version given to a newly created skill. */
export const INITIAL_SKILL_VERSION = 1;
