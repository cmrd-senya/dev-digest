import { readdir, stat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { MAX_DOC_BYTES } from './constants.js';
import { isDocFile } from './helpers.js';

export interface DocFileEntry {
  /** Repo-relative POSIX path. */
  path: string;
  size: number;
}

/**
 * Every regular Markdown file under `root` (AC-1): excluded directory names
 * are not entered, symlinks (files and dirs) are skipped, files over
 * `MAX_DOC_BYTES` are dropped. Returns the full list sorted by path; the
 * caller applies the listing cap. An unreadable directory is skipped.
 */
export async function listDocFiles(root: string, excludedDirs: readonly string[]): Promise<DocFileEntry[]> {
  const excluded = new Set(excludedDirs);
  const out: DocFileEntry[] = [];

  async function walk(abs: string, rel: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const childAbs = join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (excluded.has(e.name)) continue;
        await walk(childAbs, childRel);
      } else if (e.isFile() && isDocFile(e.name)) {
        try {
          const info = await stat(childAbs);
          if (info.size <= MAX_DOC_BYTES) out.push({ path: childRel, size: info.size });
        } catch {
          // vanished or unreadable: not listed
        }
      }
    }
  }

  await walk(root, '');
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}
