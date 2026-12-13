/**
 * Endpoint/cron attribution for blast radius (spec R6.4, R6.5).
 *
 * v1 attributed every endpoint of a caller's file and of every file importing
 * it, so one import from `app.ts` added `GET /health` to any change. Here an
 * endpoint is attributed only when a chain of references leads from the
 * changed symbol into that endpoint's handler (the registration call's line
 * range, `file_facts.sites`):
 *
 *   changed symbol S ← referenced at file:line
 *     inside a handler range  → that endpoint/cron
 *     elsewhere               → continue from the enclosing symbol, next hop
 *
 * A hop follows references made in the same file or in a file importing it,
 * whose `decl_file` is that file or unresolved (method calls on an instance
 * rarely resolve). Test files are never walked. Reads only the index.
 */
import type { FactSite } from '../../adapters/codeindex/extract.js';
import { ENDPOINT_WALK_HOPS, MAX_ENDPOINT_WALK_NODES } from './constants.js';
import { touchesRange, type PatchChanges } from './diff.js';
import type {
  FullSymbolRow,
  IndexerEdgeRow,
  IndexerFileFactsRow,
  WalkReferenceRow,
} from './repository.js';

/** The index reads the walk needs (implemented by RepoIntelRepository). */
export interface WalkReads {
  getSymbolRows(repoId: string, files: string[]): Promise<FullSymbolRow[]>;
  getFileFacts(repoId: string, files: string[]): Promise<IndexerFileFactsRow[]>;
  getImportersOf(repoId: string, files: string[]): Promise<IndexerEdgeRow[]>;
  getReferencesFrom(repoId: string, fromPaths: string[], names: string[]): Promise<WalkReferenceRow[]>;
}

/** A changed symbol with its base-side line range. */
export interface WalkStart {
  name: string;
  file: string;
  line: number;
  endLine: number;
}

export type SymbolFacts = Record<string, { endpoints: string[]; crons: string[] }>;

/** A `file_facts` row written before sites existed covers the whole file (v1). */
const WHOLE_FILE = Number.MAX_SAFE_INTEGER;

interface Node {
  file: string;
  name: string;
  /** Changed-symbol names this node was reached from. */
  origins: Set<string>;
}

export async function attributeFacts(
  reads: WalkReads,
  repoId: string,
  starts: WalkStart[],
  diffs: Map<string, PatchChanges | null>,
  isTestPath: (path: string) => boolean,
): Promise<SymbolFacts> {
  const syms = new Map<string, FullSymbolRow[]>();
  const sites = new Map<string, FactSite[]>();
  const importers = new Map<string, string[]>();

  const load = async (files: string[]) => {
    const needSyms = files.filter((f) => !syms.has(f));
    for (const f of needSyms) syms.set(f, []);
    if (needSyms.length > 0) {
      for (const r of await reads.getSymbolRows(repoId, needSyms)) syms.get(r.path)?.push(r);
    }
    const needFacts = files.filter((f) => !sites.has(f));
    for (const f of needFacts) sites.set(f, []);
    if (needFacts.length > 0) {
      for (const r of await reads.getFileFacts(repoId, needFacts)) sites.set(r.filePath, sitesOf(r));
    }
  };
  const loadImporters = async (files: string[]) => {
    const need = files.filter((f) => !importers.has(f));
    for (const f of need) importers.set(f, []);
    if (need.length === 0) return;
    for (const e of await reads.getImportersOf(repoId, need)) {
      if (!isTestPath(e.fromFile)) importers.get(e.toFile)?.push(e.fromFile);
    }
  };

  const found = new Map<string, { endpoints: Set<string>; crons: Set<string> }>();
  const attribute = (origin: string, site: FactSite) => {
    let f = found.get(origin);
    if (!f) {
      f = { endpoints: new Set(), crons: new Set() };
      found.set(origin, f);
    }
    (site.kind === 'endpoint' ? f.endpoints : f.crons).add(site.value);
  };

  // R6.5: diff lines inside a handler of the changed symbol's own file.
  await load([...new Set(starts.map((s) => s.file))]);
  for (const s of starts) {
    const d = diffs.get(s.file);
    if (!d) continue;
    for (const site of sites.get(s.file) ?? []) {
      const lo = Math.max(site.line, s.line);
      const hi = Math.min(site.endLine, s.endLine);
      if (lo <= hi && touchesRange(d, lo, hi)) attribute(s.name, site);
    }
  }

  // R6.4: walk references back to handlers.
  const visited = new Map<string, Set<string>>();
  let frontier = new Map<string, Node>();
  for (const s of starts) {
    const key = `${s.file}\u0000${s.name}`;
    const node = frontier.get(key) ?? { file: s.file, name: s.name, origins: new Set<string>() };
    node.origins.add(s.name);
    frontier.set(key, node);
    visited.set(key, new Set(node.origins));
  }

  for (let hop = 0; hop < ENDPOINT_WALK_HOPS && frontier.size > 0; hop += 1) {
    const nodes = [...frontier.values()];
    const files = [...new Set(nodes.map((n) => n.file))];
    await loadImporters(files);
    const fromFiles = new Set(files);
    for (const f of files) for (const imp of importers.get(f) ?? []) fromFiles.add(imp);
    const fromList = [...fromFiles].filter((f) => !isTestPath(f));
    await load(fromList);
    const refs = await reads.getReferencesFrom(repoId, fromList, [...new Set(nodes.map((n) => n.name))]);
    const refsByName = new Map<string, WalkReferenceRow[]>();
    for (const r of refs) {
      const arr = refsByName.get(r.toSymbol);
      if (arr) arr.push(r);
      else refsByName.set(r.toSymbol, [r]);
    }

    const next = new Map<string, Node>();
    for (const n of nodes) {
      const allowed = new Set([n.file, ...(importers.get(n.file) ?? [])]);
      for (const r of refsByName.get(n.name) ?? []) {
        if (!allowed.has(r.fromPath) || isTestPath(r.fromPath)) continue;
        if (r.declFile !== null && r.declFile !== n.file) continue; // resolved elsewhere
        const hits = (sites.get(r.fromPath) ?? []).filter((s) => s.line <= r.line && r.line <= s.endLine);
        if (hits.length > 0) {
          for (const o of n.origins) for (const s of hits) attribute(o, s);
          continue;
        }
        const enc = enclosingSymbol(syms.get(r.fromPath) ?? [], r.line);
        if (!enc || (enc === n.name && r.fromPath === n.file)) continue; // module level / recursion
        const key = `${r.fromPath}\u0000${enc}`;
        const seen = visited.get(key) ?? new Set<string>();
        const fresh = [...n.origins].filter((o) => !seen.has(o));
        if (fresh.length === 0) continue;
        if (!visited.has(key)) {
          if (visited.size >= MAX_ENDPOINT_WALK_NODES) continue;
          visited.set(key, seen);
        }
        for (const o of fresh) seen.add(o);
        const node = next.get(key) ?? { file: r.fromPath, name: enc, origins: new Set<string>() };
        for (const o of fresh) node.origins.add(o);
        next.set(key, node);
      }
    }
    frontier = next;
  }

  const out: SymbolFacts = {};
  for (const [name, f] of found) out[name] = { endpoints: [...f.endpoints], crons: [...f.crons] };
  return out;
}

function sitesOf(row: IndexerFileFactsRow): FactSite[] {
  if (row.sites.length > 0) return row.sites;
  return [
    ...row.endpoints.map((value) => ({ kind: 'endpoint' as const, value, line: 1, endLine: WHOLE_FILE })),
    ...row.crons.map((value) => ({ kind: 'cron' as const, value, line: 1, endLine: WHOLE_FILE })),
  ];
}

/** Innermost bare-name symbol whose range holds `line`; null at module level. */
export function enclosingSymbol(rows: FullSymbolRow[], line: number): string | null {
  let best: FullSymbolRow | null = null;
  for (const s of rows) {
    if (s.name.includes('.')) continue;
    const start = s.line ?? 0;
    const end = s.endLine ?? start;
    if (start <= line && line <= end && (!best || start >= (best.line ?? 0))) best = s;
  }
  return best?.name ?? null;
}
