import { posix } from 'node:path';
import type { IntentSource } from '@devdigest/shared';
import {
  DOC_EXTENSIONS,
  DOC_LIKE_URL_EXTENSIONS,
  DOC_LIKE_URL_WORDS,
  EXTERNAL_HOSTS,
  MAX_DOCS,
  MAX_EXTERNAL_SOURCES,
  MAX_ISSUES,
  REASONS,
  REF_MAX_CHARS,
  TICKET_KEY,
  TICKET_KEY_DENYLIST,
} from './constants.js';

/**
 * Pure parsing of the references in a PR body (SPEC-06 AC-19 … AC-28). No
 * network: external links are only recorded. Every regex here is linear in
 * the input (bounded repeats, no overlapping alternations), because the body
 * is untrusted and a backtracking regex would freeze the event loop.
 */

export type BodyRef =
  | { kind: 'issue'; n: number; ref: string }
  | { kind: 'doc'; path: string; ref: string }
  | { kind: 'doc_invalid'; ref: string }
  | { kind: 'external'; ref: string; reason: string };

export interface RepoName {
  owner: string;
  name: string;
}

/** Cut a ref to `REF_MAX_CHARS`. */
function capRef(ref: string): string {
  return ref.length <= REF_MAX_CHARS ? ref : `${ref.slice(0, REF_MAX_CHARS - 1)}…`;
}

/** AC-27: host + path, never the query string or fragment. */
export function externalRef(url: URL): string {
  return capRef(`${url.host}${url.pathname === '/' ? '' : url.pathname}`);
}

/** Exact host or a `*.`-pattern subdomain match from `EXTERNAL_HOSTS`. */
export function isExternalHost(host: string): boolean {
  const h = host.toLowerCase();
  return EXTERNAL_HOSTS.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".atlassian.net"
      return h.endsWith(suffix) && h.length > suffix.length;
    }
    return h === pattern;
  });
}

/**
 * D4 / AC-24: a document path relative to the repo root. A leading `/` means
 * the repo root (GitHub semantics). Windows drive paths, UNC paths, `~`,
 * `file:`, backslashes, NUL and anything that normalizes outside the root are
 * rejected.
 */
export function normalizeDocPath(raw: string): { ok: true; path: string } | { ok: false } {
  let s = raw.trim();
  while (s.length >= 2 && s.startsWith('`') && s.endsWith('`')) s = s.slice(1, -1).trim();
  if (
    s.length === 0 ||
    s.includes('\0') ||
    s.includes('\\') ||
    s.startsWith('~') ||
    /^file:/i.test(s) ||
    /^[A-Za-z]:/.test(s)
  ) {
    return { ok: false };
  }
  s = s.replace(/^\/+/, '');
  const norm = posix.normalize(s);
  if (norm === '.' || norm === '..' || norm.startsWith('../') || norm.startsWith('/') || norm.startsWith('-')) {
    return { ok: false };
  }
  return { ok: true, path: norm.replace(/^\.\//, '') };
}

function hasDocExtension(path: string): boolean {
  const p = path.toLowerCase();
  return DOC_EXTENSIONS.some((ext) => p.endsWith(ext));
}

function sameRepo(owner: string, name: string, repo: RepoName): boolean {
  return owner.toLowerCase() === repo.owner.toLowerCase() && name.toLowerCase() === repo.name.toLowerCase();
}

/** Classify one absolute http(s) URL; null when it is not a source. */
function classifyUrl(raw: string, repo: RepoName): BodyRef | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host === 'github.com' || host === 'www.github.com') {
    const seg = url.pathname.split('/').filter((x) => x.length > 0);
    const [owner, name, kind, ...rest] = seg;
    if (!owner || !name || !kind) return null;
    const own = sameRepo(owner, name, repo);
    if (kind === 'issues' && rest[0] && /^\d+$/.test(rest[0])) {
      const n = Number(rest[0]);
      return own
        ? { kind: 'issue', n, ref: `#${n}` }
        : { kind: 'external', ref: capRef(`github.com/${owner}/${name}/issues/${n}`), reason: REASONS.otherRepo };
    }
    if (kind === 'blob' && rest.length >= 2) {
      // `blob/<ref>/<path>`: the ref is the first segment; the file is read at
      // the PR head, not at that ref (D4).
      if (!own) return { kind: 'external', ref: externalRef(url), reason: REASONS.otherRepo };
      let path: string;
      try {
        path = rest.slice(1).map(decodeURIComponent).join('/');
      } catch {
        return { kind: 'doc_invalid', ref: externalRef(url) };
      }
      const norm = normalizeDocPath(path);
      return norm.ok ? { kind: 'doc', path: norm.path, ref: norm.path } : { kind: 'doc_invalid', ref: capRef(path) };
    }
    return null;
  }
  if (isExternalHost(host)) return { kind: 'external', ref: externalRef(url), reason: REASONS.external };
  const path = url.pathname.toLowerCase();
  if (DOC_LIKE_URL_EXTENSIONS.some((ext) => path.endsWith(ext)) || DOC_LIKE_URL_WORDS.test(url.pathname)) {
    return { kind: 'external', ref: externalRef(url), reason: REASONS.external };
  }
  return null;
}

/** A relative path token (no scheme) that names a document. */
function classifyPath(raw: string): BodyRef | null {
  if (!hasDocExtension(raw)) return null;
  const norm = normalizeDocPath(raw);
  return norm.ok ? { kind: 'doc', path: norm.path, ref: norm.path } : { kind: 'doc_invalid', ref: capRef(raw) };
}

interface Hit {
  start: number;
  end: number;
  ref: BodyRef | null;
}

const URL_RE = /https?:\/\/[^\s<>()[\]"'`]{1,2000}/g;
const MD_LINK_RE = /\[[^\]\n]{0,500}\]\(([^)\s]{1,2000})\)/g;
const SHORTHAND_RE = /\b([\w.-]{1,100})\/([\w.-]{1,100})#(\d{1,7})\b/g;
const ISSUE_RE = /(?<![\w&/#])#(\d{1,7})\b/g;
const TOKEN_RE = /[^\s()<>[\]"'`,;|*]{1,1000}/g;
const INLINE_CODE_RE = /`[^`\n]{0,1000}`/g;
const TRAILING_PUNCT = /[.:!?]+$/;

function overlaps(spans: Hit[], start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

/**
 * Every reference of the body in order of appearance, without duplicates
 * (issue by number, doc by normalized path, external by ref). Precedence when
 * spans overlap: Markdown links, then URLs, then `owner/repo#N`, then `#N`,
 * then bare paths, then ticket keys.
 */
export function parseBodyRefs(body: string | null, repo: RepoName): BodyRef[] {
  if (!body) return [];
  const claimed: Hit[] = [];
  const claim = (start: number, end: number, ref: BodyRef | null) => {
    if (overlaps(claimed, start, end)) return;
    claimed.push({ start, end, ref });
  };

  for (const m of body.matchAll(MD_LINK_RE)) {
    const target = m[1]!;
    const start = m.index!;
    const ref = /^https?:\/\//i.test(target) ? classifyUrl(target, repo) : classifyPath(target.split('#')[0]!);
    claim(start, start + m[0].length, ref);
  }
  for (const m of body.matchAll(URL_RE)) {
    const raw = m[0].replace(TRAILING_PUNCT, '');
    claim(m.index!, m.index! + m[0].length, classifyUrl(raw, repo));
  }
  for (const m of body.matchAll(SHORTHAND_RE)) {
    const [, owner, name, num] = m;
    const n = Number(num);
    const ref: BodyRef = sameRepo(owner!, name!, repo)
      ? { kind: 'issue', n, ref: `#${n}` }
      : { kind: 'external', ref: capRef(`github.com/${owner}/${name}/issues/${n}`), reason: REASONS.otherRepo };
    claim(m.index!, m.index! + m[0].length, ref);
  }
  for (const m of body.matchAll(ISSUE_RE)) {
    const n = Number(m[1]);
    if (n > 0) claim(m.index!, m.index! + m[0].length, { kind: 'issue', n, ref: `#${n}` });
  }
  for (const m of body.matchAll(TOKEN_RE)) {
    const raw = m[0].replace(TRAILING_PUNCT, '');
    if (raw.includes('://')) continue;
    const ref = classifyPath(raw);
    if (ref) claim(m.index!, m.index! + raw.length, ref);
  }
  const code = [...body.matchAll(INLINE_CODE_RE)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, ref: null }));
  for (const m of body.matchAll(TICKET_KEY)) {
    const key = m[0];
    const prefix = key.slice(0, key.indexOf('-'));
    if ((TICKET_KEY_DENYLIST as readonly string[]).includes(prefix)) continue;
    const start = m.index!;
    if (overlaps(code, start, start + key.length)) continue;
    claim(start, start + key.length, { kind: 'external', ref: key, reason: REASONS.external });
  }

  const seen = new Set<string>();
  const out: BodyRef[] = [];
  for (const h of claimed.sort((a, b) => a.start - b.start)) {
    if (!h.ref) continue;
    const key =
      h.ref.kind === 'issue' ? `issue:${h.ref.n}` : h.ref.kind === 'doc' ? `doc:${h.ref.path}` : `${h.ref.kind}:${h.ref.ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h.ref);
  }
  return out;
}

/** One planned source, in body order: fetch it, or record it as is. */
export type PlannedRef =
  | { kind: 'issue'; n: number; ref: string }
  | { kind: 'doc'; path: string; ref: string }
  | { kind: 'record'; source: IntentSource };

/**
 * AC-21 / D7: the first `MAX_ISSUES` issues and `MAX_DOCS` documents are
 * fetched; the rest are `unavailable` / `limit`. Invalid paths and external
 * links are recorded without any I/O; more than `MAX_EXTERNAL_SOURCES`
 * external links collapse into one `+N more links` entry.
 */
export function applyLimits(refs: BodyRef[]): PlannedRef[] {
  const out: PlannedRef[] = [];
  let issues = 0;
  let docs = 0;
  let externals = 0;
  let extraExternals = 0;
  for (const r of refs) {
    if (r.kind === 'issue') {
      if (issues < MAX_ISSUES) {
        issues++;
        out.push(r);
      } else {
        out.push({ kind: 'record', source: { kind: 'issue', ref: r.ref, status: 'unavailable', reason: REASONS.limit } });
      }
    } else if (r.kind === 'doc') {
      if (docs < MAX_DOCS) {
        docs++;
        out.push(r);
      } else {
        out.push({ kind: 'record', source: { kind: 'doc', ref: r.ref, status: 'unavailable', reason: REASONS.limit } });
      }
    } else if (r.kind === 'doc_invalid') {
      out.push({ kind: 'record', source: { kind: 'doc', ref: r.ref, status: 'unavailable', reason: REASONS.invalidPath } });
    } else if (externals < MAX_EXTERNAL_SOURCES) {
      externals++;
      out.push({ kind: 'record', source: { kind: 'external', ref: r.ref, status: 'unavailable', reason: r.reason } });
    } else {
      extraExternals++;
    }
  }
  if (extraExternals > 0) {
    out.push({
      kind: 'record',
      source: { kind: 'external', ref: `+${extraExternals} more links`, status: 'unavailable', reason: REASONS.limit },
    });
  }
  return out;
}
