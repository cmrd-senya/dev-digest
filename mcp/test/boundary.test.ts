import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Spec R5: the MCP package is a thin adapter over the HTTP API. It may read the
 * shared contracts for types only and never reaches into server internals.
 */
const SRC = join(import.meta.dirname, '..', 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const IMPORT = /^\s*(import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm;

describe('package boundary', () => {
  const sources = files(SRC);

  it('imports @devdigest/shared with `import type` only', () => {
    for (const file of sources) {
      for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
        if (m[3]!.startsWith('@devdigest/shared')) {
          expect(m[2], `${relative(SRC, file)}: value import of ${m[3]}`).toBe('type ');
        }
      }
    }
  });

  it('never imports server or reviewer-core code', () => {
    for (const file of sources) {
      for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
        const spec = m[3]!;
        // Relative imports stay inside mcp/src (no ../../server/...).
        if (spec.startsWith('.')) {
          expect(resolve(dirname(file), spec).startsWith(SRC), `${relative(SRC, file)}: ${spec}`).toBe(true);
        }
        expect(spec, relative(SRC, file)).not.toMatch(/^@devdigest\/(?!shared)/);
      }
    }
  });

  it('never writes to stdout (stdio protocol channel)', () => {
    for (const file of sources) {
      const code = readFileSync(file, 'utf8');
      expect(code, relative(SRC, file)).not.toMatch(/console\.(log|info)\(|process\.stdout/);
    }
  });
});
