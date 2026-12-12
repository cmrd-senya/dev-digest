import { describe, it, expect } from 'vitest';
import {
  extractSymbols,
  extractReferences,
  extractEndpoints,
  extractCrons,
  extractFactSites,
  MAX_REFERENCE_LINE_LENGTH,
} from '../src/adapters/codeindex/extract.js';

/**
 * A3 — unit tests for the enhanced TS/JS symbol/reference extractor (L04).
 * Pure (no DB/network) — the core of blast-radius accuracy.
 */
describe('extractSymbols', () => {
  it('finds functions, arrows, classes, methods, interfaces, types', () => {
    const src = `
export function rateLimit(req) { return true; }
const helper = (x) => x + 1;
export const compute = async (n: number) => n * 2;
export class Bucket {
  refill(now: number) { return now; }
  static make() { return new Bucket(); }
}
export interface Config { port: number }
export type Id = string;
`;
    const syms = extractSymbols(src);
    const names = syms.map((s) => s.name);
    expect(names).toContain('rateLimit');
    expect(names).toContain('helper');
    expect(names).toContain('compute');
    expect(names).toContain('Bucket');
    expect(names).toContain('refill'); // class method (bare)
    expect(names).toContain('Bucket.refill'); // class method (qualified)
    expect(names).toContain('Config');
    expect(names).toContain('Id');
    expect(syms.find((s) => s.name === 'Bucket')?.kind).toBe('class');
    expect(syms.find((s) => s.name === 'Config')?.kind).toBe('interface');
  });

  it('ignores keywords and comment lines', () => {
    const src = `
// function notReal(x) {}
/* class AlsoNot {} */
if (x) { doThing(); }
`;
    const syms = extractSymbols(src);
    expect(syms.map((s) => s.name)).not.toContain('notReal');
    expect(syms.map((s) => s.name)).not.toContain('AlsoNot');
    expect(syms.map((s) => s.name)).not.toContain('if');
  });
});

describe('extractReferences (downstream callers)', () => {
  it('finds call sites and excludes the declaration', () => {
    const caller = `
import { rateLimit } from './mw';
export function handler(req) {
  if (!rateLimit(req)) return 429;
  return 200;
}
`;
    const refs = extractReferences(caller, 'rateLimit');
    // exactly the call site on the if-line, NOT the import line
    expect(refs.length).toBe(1);
    expect(refs[0]!.line).toBe(4);
  });

  it('matches member calls, new, and JSX usage', () => {
    expect(extractReferences('obj.compute(1)', 'compute').length).toBe(1);
    expect(extractReferences('const b = new Bucket()', 'Bucket').length).toBe(1);
    expect(extractReferences('return <Widget id={1} />', 'Widget').length).toBe(1);
  });

  it('does not count the declaration line as a reference', () => {
    const decl = `export function rateLimit(req) { return true; }`;
    expect(extractReferences(decl, 'rateLimit').length).toBe(0);
  });

  it('stays linear on an unterminated string full of backslashes (regex backtracking regression)', () => {
    // The old string-blanking regex backtracked ~Fibonacci(N) on this shape
    // (133 backslashes froze the API's event loop for good). 34 keeps the old
    // regex at ~2s so this FAILS on a regression instead of hanging the suite.
    const src = `const re = "${'\\'.repeat(34)}x;\nflush();`;
    const start = performance.now();
    const refs = extractReferences(src, 'flush');
    expect(performance.now() - start).toBeLessThan(200);
    expect(refs.map((r) => r.line)).toEqual([2]);
  });

  it('still blanks strings with escaped quotes, so calls inside them are not references', () => {
    expect(extractReferences(`log("say \\"flush(\\" now");`, 'flush')).toHaveLength(0);
    expect(extractReferences(`log('a\\\\'); flush();`, 'flush')).toHaveLength(1);
  });

  it('skips over-long (minified) lines', () => {
    const minified = `${'a=1;'.repeat(MAX_REFERENCE_LINE_LENGTH)}flush();`;
    expect(extractReferences(`${minified}\nflush();`, 'flush').map((r) => r.line)).toEqual([2]);
  });
});

describe('extractEndpoints / extractCrons', () => {
  it('detects fastify/express route registrations', () => {
    const src = `
app.get('/users', handler);
router.post("/users/:id", update);
app.get<{ Params: { id: string } }>('/pulls/:id/blast', blast);
`;
    const eps = extractEndpoints(src);
    expect(eps).toContain('GET /users');
    expect(eps).toContain('POST /users/:id');
    expect(eps).toContain('GET /pulls/:id/blast');
  });

  it('detects cron expressions and background job kinds', () => {
    const src = `
cron.schedule('*/5 * * * *', poll);
jobs.register('poll_repo', handler);
`;
    const crons = extractCrons(src);
    expect(crons.some((c) => c.includes('*/5'))).toBe(true);
    expect(crons).toContain('job:poll_repo');
  });

  it('detects a registration whose path is on the next line', () => {
    const src = `
  app.post(
    '/pulls/:id/review',
    { schema: { params: IdParams } },
    async (req) => service.runReview(req.params.id),
  );
`;
    expect(extractEndpoints(src)).toEqual(['POST /pulls/:id/review']);
  });
});

describe('extractFactSites (spec R6.3)', () => {
  it('spans each registration from its line to the closing parenthesis', () => {
    const src = [
      "app.get('/a', async () => {", // 1
      "  const s = ')';", // 2: a paren in a string does not close the call
      '  // ) nor in a comment', // 3
      '  return run(1);', // 4
      '});', // 5
      'app.post(', // 6
      "  '/b',", // 7
      '  (req) => go(req),', // 8
      ');', // 9
      "cron.schedule('*/5 * * * *', () => poll());", // 10
    ].join('\n');
    expect(extractFactSites(src)).toEqual([
      { kind: 'endpoint', value: 'GET /a', line: 1, endLine: 5 },
      { kind: 'endpoint', value: 'POST /b', line: 6, endLine: 9 },
      { kind: 'cron', value: '*/5 * * * *', line: 10, endLine: 10 },
    ]);
  });

  it('ignores commented-out registrations', () => {
    expect(extractFactSites("// app.get('/old', h);\n")).toEqual([]);
  });

  it('keeps an unbalanced registration on its own line', () => {
    expect(extractFactSites("app.get('/x', (")).toEqual([
      { kind: 'endpoint', value: 'GET /x', line: 1, endLine: 1 },
    ]);
  });
});
