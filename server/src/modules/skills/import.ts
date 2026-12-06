import { unzipSync } from 'fflate';
import { parse as parseYaml } from 'yaml';
import { SKILL_LIMITS, SkillType, type SkillImportPreview } from '@devdigest/shared';
import { ValidationError } from '../../platform/errors.js';
import {
  CORE_FILE_NAME,
  MARKDOWN_EXTENSIONS,
  MAX_CORE_BYTES,
  MAX_UPLOAD_BYTES,
  READ_FRONTMATTER_KEYS,
} from './constants.js';

/**
 * Skill import: turn an uploaded `.md` or `.zip` into an editable preview.
 *
 * Pure: bytes in, preview out. Nothing is persisted and nothing from the upload
 * is executed. From an archive only the Markdown core (`SKILL.md`, or the only
 * `.md`) is decompressed; every other entry is listed in `ignored_files`.
 */
export function extractSkill(filename: string, bytes: Uint8Array): SkillImportPreview {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ValidationError(`File is larger than ${MAX_UPLOAD_BYTES / 1024} KiB`);
  }
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) return fromZip(bytes);
  if (MARKDOWN_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    if (bytes.byteLength > MAX_CORE_BYTES) {
      throw new ValidationError(`Skill file is larger than ${MAX_CORE_BYTES / 1000} KB`);
    }
    return fromMarkdown(decodeUtf8(bytes), baseName(filename), [], []);
  }
  throw new ValidationError('Upload a Markdown file (.md) or a .zip archive');
}

function fromZip(bytes: Uint8Array): SkillImportPreview {
  const entries: { path: string; size: number }[] = [];
  let unsafe: string | undefined;
  // First pass: list entries without decompressing anything.
  try {
    unzipSync(bytes, {
      filter: (f) => {
        if (!f.name.endsWith('/')) entries.push({ path: f.name, size: f.originalSize });
        if (isUnsafePath(f.name)) unsafe = f.name;
        return false;
      },
    });
  } catch {
    throw new ValidationError('The archive could not be read as a .zip');
  }
  if (unsafe) throw new ValidationError(`The archive contains an unsafe path: ${unsafe}`);

  const core = pickCore(entries.map((e) => e.path));
  if (!core) {
    throw new ValidationError(
      `No skill found: the archive needs a ${CORE_FILE_NAME} (or exactly one .md file)`,
    );
  }
  const coreEntry = entries.find((e) => e.path === core)!;
  if (coreEntry.size > MAX_CORE_BYTES) {
    throw new ValidationError(`${core} is larger than ${MAX_CORE_BYTES / 1000} KB`);
  }

  // Second pass: decompress the core only.
  const files = unzipSync(bytes, { filter: (f) => f.name === core });
  const data = files[core];
  if (!data || data.byteLength > MAX_CORE_BYTES) {
    throw new ValidationError(`${core} could not be extracted`);
  }
  const ignored = entries.map((e) => e.path).filter((p) => p !== core).sort();
  const warnings =
    ignored.length > 0
      ? [`${ignored.length} other file(s) in the archive were not imported or run`]
      : [];
  const fallbackName = core.includes('/') ? core.split('/').at(-2)! : baseName(core);
  return { ...fromMarkdown(decodeUtf8(data), fallbackName, ignored, warnings), core_file: core };
}

/** Pick SKILL.md (shallowest wins), else the archive's only Markdown file. */
export function pickCore(paths: string[]): string | undefined {
  const byDepth = (a: string, b: string) => a.split('/').length - b.split('/').length;
  const skillMd = paths
    .filter((p) => (p.split('/').at(-1) ?? '').toLowerCase() === CORE_FILE_NAME.toLowerCase())
    .sort(byDepth);
  if (skillMd[0]) return skillMd[0];
  const md = paths.filter((p) => MARKDOWN_EXTENSIONS.some((ext) => p.toLowerCase().endsWith(ext)));
  return md.length === 1 ? md[0] : undefined;
}

function isUnsafePath(path: string): boolean {
  return path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split(/[\\/]/).includes('..');
}

/** Parse Markdown with optional YAML frontmatter into a preview. */
export function fromMarkdown(
  text: string,
  fallbackName: string,
  ignored: string[],
  baseWarnings: string[],
): SkillImportPreview {
  const warnings = [...baseWarnings];
  const { meta, body: rawBody } = splitFrontmatter(text, warnings);
  const body = rawBody.trim();
  if (!body) throw new ValidationError('The skill body is empty');

  const extraKeys = Object.keys(meta).filter((k) => !READ_FRONTMATTER_KEYS.includes(k));
  if (extraKeys.length > 0) {
    warnings.push(`Ignored frontmatter keys: ${extraKeys.join(', ')}`);
  }

  let name = str(meta.name) ?? firstHeading(body);
  if (!name) {
    name = fallbackName;
    warnings.push('No name in the file: used the file name');
  }

  let description = str(meta.description);
  if (!description) {
    description = firstParagraph(body) ?? '';
    warnings.push('No description in the frontmatter: used the first paragraph, rewrite it as a directive');
  }

  const parsedType = SkillType.safeParse(str(meta.type));
  if (!parsedType.success) {
    warnings.push(meta.type === undefined ? 'No type given: set to custom' : `Unknown type "${String(meta.type)}": set to custom`);
  }

  return {
    name: clip(name, SKILL_LIMITS.name, 'name', warnings),
    description: clip(description, SKILL_LIMITS.description, 'description', warnings),
    type: parsedType.success ? parsedType.data : 'custom',
    body: clip(body, SKILL_LIMITS.body, 'body', warnings),
    core_file: fallbackName,
    ignored_files: ignored,
    warnings,
  };
}

function splitFrontmatter(
  text: string,
  warnings: string[],
): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (!match) return { meta: {}, body: normalized };
  const body = normalized.slice(match[0].length);
  try {
    const meta: unknown = parseYaml(match[1] ?? '');
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      return { meta: meta as Record<string, unknown>, body };
    }
  } catch {
    // fall through: treat as no frontmatter
  }
  warnings.push('The frontmatter could not be parsed and was ignored');
  return { meta: {}, body };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : undefined;
}

function firstHeading(body: string): string | undefined {
  const m = /^#{1,6}\s+(.+)$/m.exec(body);
  return m?.[1]?.trim() || undefined;
}

function firstParagraph(body: string): string | undefined {
  return body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('#') && !p.startsWith('```'))
    ?.replace(/\s+/g, ' ');
}

function clip(value: string, max: number, field: string, warnings: string[]): string {
  if (value.length <= max) return value;
  warnings.push(`The ${field} was cut to ${max} characters`);
  return value.slice(0, max);
}

function baseName(path: string): string {
  const file = path.split(/[\\/]/).at(-1) ?? path;
  return file.replace(/\.[^.]+$/, '') || 'imported-skill';
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ValidationError('The skill file is not valid UTF-8 text');
  }
}
