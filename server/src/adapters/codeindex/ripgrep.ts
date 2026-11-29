import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import type {
  CodeIndex,
  RepoRef,
  CodeMatch,
  CodeSymbol,
  CodeReference,
  GitClient,
} from '@devdigest/shared';
import { extractSymbols, extractReferences } from './extract.js';

/**
 * CodeIndex — ripgrep search + an ENHANCED regex symbol/reference
 * extractor (A3, L04). The symbol/reference logic lives in `./extract.ts`
 * (unit-tested in isolation); see that file's header for why we strengthened
 * the regex extractor rather than wiring `web-tree-sitter` under the
 * parallel-phase no-install constraint.
 *
 * grep(): uses the `@vscode/ripgrep` binary when resolvable; otherwise falls
 * back to a pure-Node recursive scan so it works with zero native deps (tests).
 */

const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage']);
/** Files at or above this size are never scanned (walk + rg pre-filter). */
const MAX_FILE_BYTES = 2_000_000;

/** `Class.method` → `method`, the name `extractReferences` actually matches on. */
function bareName(symbol: string): string {
  return symbol.includes('.') ? symbol.split('.').pop()! : symbol;
}

let rgPathCache: string | null | undefined;
async function resolveRg(): Promise<string | null> {
  if (rgPathCache !== undefined) return rgPathCache;
  try {
    // Optional native dep; resolved at runtime. Falls back to pure-Node grep if absent.
    const mod = (await import(/* @vite-ignore */ '@vscode/ripgrep' as string)) as {
      rgPath?: string;
    };
    rgPathCache = mod.rgPath ?? null;
  } catch {
    rgPathCache = null;
  }
  return rgPathCache;
}

export class RipgrepCodeIndex implements CodeIndex {
  constructor(private git: Pick<GitClient, 'clonePathFor'>) {}

  private root(repo: RepoRef): string {
    return this.git.clonePathFor(repo);
  }

  async grep(repo: RepoRef, pattern: string): Promise<CodeMatch[]> {
    const root = this.root(repo);
    const rg = await resolveRg();
    if (rg) return this.grepWithRg(rg, root, pattern);
    return this.grepWithNode(root, pattern);
  }

  private grepWithRg(rg: string, root: string, pattern: string): Promise<CodeMatch[]> {
    return new Promise((resolve, reject) => {
      const matches: CodeMatch[] = [];
      // `-e` so a pattern starting with `-` (e.g. `--pre=<cmd>`, which makes rg
      // EXECUTE a program) is never read as a flag; `--no-config` ignores
      // RIPGREP_CONFIG_PATH; `--no-follow` keeps rg out of symlinks committed
      // to the (untrusted) clone — S6, security hardening.
      const proc = spawn(rg, [
        '--no-config',
        '--no-follow',
        '--line-number',
        '--no-heading',
        '--color=never',
        '-e',
        pattern,
        '--',
        root,
      ]);
      let buf = '';
      proc.stdout.on('data', (d) => {
        buf += d.toString();
      });
      proc.on('error', reject);
      proc.on('close', () => {
        for (const line of buf.split('\n')) {
          // <path>:<line>:<text>
          const m = line.match(/^(.*?):(\d+):(.*)$/);
          if (m) {
            matches.push({
              path: relative(root, m[1]!),
              line: Number(m[2]),
              text: m[3]!,
            });
          }
        }
        resolve(matches);
      });
    });
  }

  private async grepWithNode(root: string, pattern: string): Promise<CodeMatch[]> {
    const re = new RegExp(pattern);
    const matches: CodeMatch[] = [];
    for (const file of await this.walk(root)) {
      const content = await readFile(file, 'utf8').catch(() => '');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i]!)) {
          matches.push({ path: relative(root, file), line: i + 1, text: lines[i]! });
        }
      }
    }
    return matches;
  }

  /** Enhanced regex symbol extractor (functions, classes + methods, arrows, types). */
  async symbols(repo: RepoRef): Promise<CodeSymbol[]> {
    const root = this.root(repo);
    const out: CodeSymbol[] = [];
    for (const file of await this.walk(root)) {
      if (!CODE_EXT.has(extname(file))) continue;
      const content = await readFile(file, 'utf8').catch(() => '');
      const rel = relative(root, file);
      for (const s of extractSymbols(content)) {
        out.push({ path: rel, name: s.name, kind: s.kind, line: s.line });
      }
    }
    return out;
  }

  /** Enhanced reference finder: call sites / `new` / member-calls / JSX usage. */
  async references(repo: RepoRef, symbol: string): Promise<CodeReference[]> {
    const root = this.root(repo);
    // Pre-filter with ripgrep: only files that contain the bare name at all can
    // hold a reference, so we parse a handful of files instead of the whole repo
    // per symbol. Falls back to the full walk when rg is absent or errors.
    const rg = await resolveRg();
    const candidates = rg ? await this.filesContainingWithRg(rg, root, bareName(symbol)).catch(() => null) : null;
    const files = candidates ?? (await this.walk(root)).filter((f) => CODE_EXT.has(extname(f)));
    const out: CodeReference[] = [];
    for (const file of files) {
      const content = await readFile(file, 'utf8').catch(() => '');
      const rel = relative(root, file);
      for (const r of extractReferences(content, symbol)) {
        out.push({ fromPath: rel, toSymbol: symbol, line: r.line });
      }
    }
    return out;
  }

  /**
   * Absolute paths of code files (CODE_EXT, outside IGNORE_DIRS, under the size
   * cap) whose text contains `literal`, sorted for a stable order. Mirrors the
   * `walk()` selection: `--no-ignore --hidden` so .gitignore doesn't change the
   * result set. Same hardening flags as `grepWithRg` (S6). Exit 1 = no match.
   */
  private filesContainingWithRg(rg: string, root: string, literal: string): Promise<string[]> {
    const globs = [
      ...[...CODE_EXT].flatMap((ext) => ['-g', `*${ext}`]),
      ...[...IGNORE_DIRS].flatMap((d) => ['-g', `!**/${d}/**`]),
    ];
    return new Promise((resolve, reject) => {
      const proc = spawn(rg, [
        '--no-config',
        '--no-follow',
        '--no-ignore',
        '--hidden',
        '--files-with-matches',
        '--fixed-strings',
        '--color=never',
        `--max-filesize=${MAX_FILE_BYTES}`,
        ...globs,
        '-e',
        literal,
        '--',
        root,
      ]);
      let buf = '';
      proc.stdout.on('data', (d) => {
        buf += d.toString();
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code !== 0 && code !== 1) return reject(new Error(`rg exited with ${code}`));
        resolve(buf.split('\n').filter(Boolean).sort());
      });
    });
  }

  private async walk(dir: string, acc: string[] = []): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return acc;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue;
        await this.walk(join(dir, e.name), acc);
      } else if (e.isFile()) {
        const full = join(dir, e.name);
        const s = await stat(full).catch(() => null);
        if (s && s.size < MAX_FILE_BYTES) acc.push(full);
      }
    }
    return acc;
  }
}
