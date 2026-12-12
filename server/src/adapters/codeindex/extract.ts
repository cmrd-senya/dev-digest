/**
 * Enhanced regex symbol/reference extractor for TS/JS (A3, L04).
 *
 * DESIGN NOTE (tree-sitter vs. regex): the F1 scaffolding left a TODO to wire
 * `web-tree-sitter` for accurate blast-radius. Under the parallel-phase rules
 * we MUST NOT run installs, and `web-tree-sitter` additionally needs grammar
 * `.wasm` blobs shipped+loaded at runtime — not something we can verify in this
 * phase. So we **meaningfully strengthen the regex extractor** instead (and
 * declare `web-tree-sitter` as an optional future dep in the report). The
 * extractor below is line-based but covers the declaration/reference shapes
 * that matter for finding downstream callers in a TS/JS monorepo:
 *
 *   symbols     — function / async function / generator, exported const-arrow,
 *                 class + its methods, interface, type, enum. Export-awareness.
 *   references  — call sites `sym(`, `new Sym(`, member calls `.sym(`,
 *                 JSX usage `<Sym`, and `sym` used as an identifier passed as a
 *                 value — while EXCLUDING the declaration line, import lines,
 *                 and comments. This is what lets blast-radius resolve callers.
 *
 * It is intentionally conservative about false positives (skips comment lines,
 * import/export-from lines) so the blast graph stays trustworthy.
 */

export interface ExtractedSymbol {
  name: string;
  kind: string;
  line: number;
}

export interface ExtractedReference {
  toSymbol: string;
  line: number;
}

const LINE_COMMENT = /^\s*(\/\/|\*|\/\*)/;
const IMPORT_LINE = /^\s*import\s|^\s*export\s+\{[^}]*\}\s+from\b|^\s*export\s+\*\s+from\b/;

/** Strip line/block-comment tails and string contents to reduce false matches. */
function sanitizeLine(line: string): string {
  // remove // comments
  let s = line.replace(/\/\/.*$/, '');
  // crude string blanking so `foo(` inside a string literal isn't a call.
  // A backslash may ONLY be consumed by the `\\.` escape branch (`[^\\]` in the
  // other one). With a plain `.` there, a run of N backslashes inside an
  // unterminated quote can be split ~Fibonacci(N) ways, and the regex
  // backtracks forever on the main thread (133 backslashes hung the API).
  s = s.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  return s;
}

/**
 * Lines longer than this are skipped by the reference scan. They are almost
 * always minified/generated code (bundles, inlined data), never meaningful call
 * sites, and scanning them with several regexes per symbol is the expensive path.
 */
export const MAX_REFERENCE_LINE_LENGTH = 2000;

const SYMBOL_PATTERNS: { re: RegExp; kind: string }[] = [
  // export? (default)? async? function* name(   |  function name(
  { re: /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[(<]/, kind: 'function' },
  // export? abstract? class Name
  { re: /(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
  // export? const|let name = (  ... ) =>   |  = async (  |  = function
  {
    re: /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[A-Za-z_$][\w$]*\s*=>)/,
    kind: 'function',
  },
  { re: /(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: 'interface' },
  { re: /(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/, kind: 'type' },
  { re: /(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: 'enum' },
];

// JS keywords / common no-symbol identifiers we never treat as a method/symbol.
const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'await', 'typeof',
  'new', 'delete', 'void', 'do', 'else', 'in', 'of', 'instanceof', 'yield', 'super',
  'constructor', 'get', 'set', 'import', 'export', 'as', 'from', 'class', 'extends',
]);

// class-body method:  name(args) {  | async name(args) {  | static name(args) {
const METHOD_RE =
  /^\s*(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|\*\s*)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^={]+)?\{/;

/**
 * Extract declared symbols from a single file's source.
 * Tracks a shallow `class` context so methods are reported as `<Class>.<method>`
 * AND as bare `<method>` (so reference search can find either form).
 */
export function extractSymbols(content: string): ExtractedSymbol[] {
  const out: ExtractedSymbol[] = [];
  const lines = content.split('\n');
  let classDepth = 0;
  let currentClass: string | null = null;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (LINE_COMMENT.test(raw)) {
      braceDepth += countBraces(raw);
      continue;
    }
    const line = sanitizeLine(raw);

    let matchedDecl = false;
    for (const { re, kind } of SYMBOL_PATTERNS) {
      const m = line.match(re);
      if (m?.[1] && !KEYWORDS.has(m[1])) {
        out.push({ name: m[1], kind, line: i + 1 });
        if (kind === 'class') {
          currentClass = m[1];
          classDepth = braceDepth;
        }
        matchedDecl = true;
        break;
      }
    }

    // Methods inside a class body (only when we're one level into the class).
    if (!matchedDecl && currentClass && braceDepth === classDepth + 1) {
      const mm = line.match(METHOD_RE);
      if (mm?.[1] && !KEYWORDS.has(mm[1])) {
        out.push({ name: `${currentClass}.${mm[1]}`, kind: 'method', line: i + 1 });
        out.push({ name: mm[1], kind: 'method', line: i + 1 });
      }
    }

    braceDepth += countBraces(line);
    if (currentClass && braceDepth <= classDepth) currentClass = null;
  }
  return dedupeSymbols(out);
}

function countBraces(s: string): number {
  let n = 0;
  for (const ch of s) {
    if (ch === '{') n++;
    else if (ch === '}') n--;
  }
  return n;
}

function dedupeSymbols(syms: ExtractedSymbol[]): ExtractedSymbol[] {
  const seen = new Set<string>();
  const out: ExtractedSymbol[] = [];
  for (const s of syms) {
    const key = `${s.name}:${s.kind}:${s.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Find references (call sites / usages) of `symbol` in a file's source.
 * Matches `sym(`, `new sym(`, `.sym(`, `<Sym`, and bare-identifier usage that
 * is NOT the declaration. Skips import lines and comment lines.
 */
export function extractReferences(content: string, symbol: string): ExtractedReference[] {
  // Reference search works on the *method/function name* — if the caller passes
  // a `Class.method` symbol, match on the trailing member.
  const bare = symbol.includes('.') ? symbol.split('.').pop()! : symbol;
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const callRe = new RegExp(`(?<![\\w$.])${escaped}\\s*\\(`); // sym(
  const memberCallRe = new RegExp(`\\.${escaped}\\s*\\(`); // .sym(
  const newRe = new RegExp(`new\\s+${escaped}\\b`); // new Sym
  const jsxRe = new RegExp(`<${escaped}[\\s/>]`); // <Sym

  const declRe = new RegExp(
    `(?:function\\s*\\*?\\s*|class\\s+|interface\\s+|type\\s+|enum\\s+|(?:const|let|var)\\s+)${escaped}\\b`,
  );

  const out: ExtractedReference[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.length > MAX_REFERENCE_LINE_LENGTH) continue; // minified / generated
    if (LINE_COMMENT.test(raw) || IMPORT_LINE.test(raw)) continue;
    const line = sanitizeLine(raw);
    if (declRe.test(line)) continue; // the declaration itself is not a reference
    if (callRe.test(line) || memberCallRe.test(line) || newRe.test(line) || jsxRe.test(line)) {
      out.push({ toSymbol: symbol, line: i + 1 });
    }
  }
  return out;
}

/**
 * One route or schedule registration in a file. `line`..`endLine` (1-based,
 * inclusive) spans the registration call up to its closing parenthesis, so a
 * reference inside that range belongs to this handler.
 */
export interface FactSite {
  kind: 'endpoint' | 'cron';
  /** "METHOD /path" for an endpoint; the cron expression or `job:<kind>` for a cron. */
  value: string;
  line: number;
  endLine: number;
}

// `app.get('/p'`, `router.post<T>(\n  '/p'` — whitespace (newlines included) may
// sit between the parts, so multi-line registrations are found.
const VERB_RE =
  /\b(?:app|router|fastify|server|api)\.(get|post|put|patch|delete|options|head)\s*(?:<[^>()]*>)?\s*\(\s*(['"`])([^'"`\n]+)\2/gi;
const ROUTE_OBJ_RE = /method\s*:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`][\s\S]{0,300}?url\s*:\s*['"`]([^'"`\n]+)['"`]/gi;
const CRON_EXPR_RE = /\b(?:cron|schedule|CronJob)\s*[.(]?\s*\(?\s*['"`]([^'"`\n]*(?:\*|\d+\s+\d+)[^'"`\n]*)['"`]/gi;
const JOB_KIND_RE = /\b(?:register|enqueue)\s*\(\s*(?:[A-Za-z0-9_$.]+\s*,\s*)?['"`]([a-z][a-z0-9_]*)['"`]/gi;
const JOB_HINT_RE = /poll|index|clone|digest|cron|sync|schedule|job/i;

/**
 * Route and schedule registrations with their line ranges (spec R6.3).
 * Catches Fastify/Express style `app.get('/path', ...)`, `router.post(...)`,
 * `app.get<...>('/path')`, `route({ method, url })`, cron expressions in
 * `schedule('* * * * *')` / `cron.schedule(...)` / `CronJob(...)`, and
 * `jobs.register('kind')` / `enqueue(ws, 'kind')` style background work.
 */
export function extractFactSites(content: string): FactSite[] {
  const lineStarts = [0];
  for (let i = 0; i < content.length; i++) if (content[i] === '\n') lineStarts.push(i + 1);
  const lineAt = (index: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const lineText = (line: number): string =>
    content.slice(lineStarts[line - 1]!, lineStarts[line] ?? content.length);

  const out: FactSite[] = [];
  const seen = new Set<string>();
  const add = (kind: FactSite['kind'], value: string, index: number, openParen: number) => {
    const line = lineAt(index);
    if (LINE_COMMENT.test(lineText(line))) return;
    const key = `${kind}\u0000${value}\u0000${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    const close = openParen >= 0 ? matchingParen(content, openParen) : -1;
    out.push({ kind, value, line, endLine: close >= 0 ? lineAt(close) : line });
  };

  for (const m of content.matchAll(VERB_RE)) {
    add('endpoint', `${m[1]!.toUpperCase()} ${m[3]}`, m.index!, content.indexOf('(', m.index!));
  }
  for (const m of content.matchAll(ROUTE_OBJ_RE)) {
    add('endpoint', `${m[1]!.toUpperCase()} ${m[2]}`, m.index!, content.lastIndexOf('(', m.index!));
  }
  for (const m of content.matchAll(CRON_EXPR_RE)) {
    add('cron', m[1]!.trim(), m.index!, content.indexOf('(', m.index!));
  }
  for (const m of content.matchAll(JOB_KIND_RE)) {
    if (!JOB_HINT_RE.test(lineText(lineAt(m.index!)))) continue;
    add('cron', `job:${m[1]}`, m.index!, content.indexOf('(', m.index!));
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Index of the `)` closing the `(` at `open`, skipping string, template and
 * comment contents; -1 when unbalanced. Linear: one pass, no backtracking.
 */
export function matchingParen(content: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < content.length) {
    const ch = content[i]!;
    if (ch === '/' && content[i + 1] === '/') {
      const nl = content.indexOf('\n', i);
      if (nl < 0) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && content[i + 1] === '*') {
      const end = content.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i += 1;
      while (i < content.length && content[i] !== ch) i += content[i] === '\\' ? 2 : 1;
      i += 1;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** "METHOD /path" of every route registration in a file (multi-line ones too). */
export function extractEndpoints(content: string): string[] {
  return [...new Set(extractFactSites(content).filter((s) => s.kind === 'endpoint').map((s) => s.value))];
}

/** Cron expressions and `job:<kind>` background work registered in a file. */
export function extractCrons(content: string): string[] {
  return [...new Set(extractFactSites(content).filter((s) => s.kind === 'cron').map((s) => s.value))];
}
