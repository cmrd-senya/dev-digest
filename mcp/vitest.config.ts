import { defineConfig } from 'vitest/config';

// No @devdigest/shared alias on purpose: src/ imports it with `import type`
// only (erased at build time), and test/boundary.test.ts enforces that.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
