import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/**
 * Spawns the real entry point the way .mcp.json does (tsx, own process) and
 * talks to it over stdio. Any stray stdout write would break the handshake.
 * The API URL points at a closed port, so tools must answer with the
 * "start ./scripts/dev.sh" hint instead of hanging or crashing.
 */
const ROOT = join(import.meta.dirname, '..');

describe('stdio entry point', () => {
  it('handshakes, lists tools and reports an unreachable API with a next step', async () => {
    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules', '.bin', 'tsx'),
      args: [join(ROOT, 'src', 'main.ts')],
      cwd: ROOT,
      env: { ...(process.env as Record<string, string>), DEVDIGEST_API_URL: 'http://127.0.0.1:9' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-smoke', version: '0.0.0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(5);
      const res = await client.callTool({ name: 'list_agents', arguments: {} });
      expect(res.isError).toBe(true);
      const first = (res.content as { type: string; text: string }[])[0]!;
      expect(first.text).toContain('./scripts/dev.sh');
    } finally {
      await client.close();
    }
  });
});
