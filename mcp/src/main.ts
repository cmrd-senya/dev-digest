import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { HttpApiClient } from './api-client.js';
import { realDeps } from './deps.js';
import { buildMcpServer } from './server.js';

/**
 * stdio entry point. stdout carries protocol frames only (spec R2.1): nothing
 * here may write to it; diagnostics go to stderr.
 */
const DEFAULT_API_URL = 'http://127.0.0.1:3001';

async function main(): Promise<void> {
  const apiUrl = process.env.DEVDIGEST_API_URL?.trim() || DEFAULT_API_URL;
  const server = buildMcpServer(realDeps(new HttpApiClient(apiUrl)));
  await server.connect(new StdioServerTransport());
  console.error(`devdigest-mcp: ready (API ${apiUrl})`);
}

process.on('uncaughtException', (err) => {
  console.error('devdigest-mcp: uncaught exception', err);
});
process.on('unhandledRejection', (err) => {
  console.error('devdigest-mcp: unhandled rejection', err);
});

main().catch((err) => {
  console.error('devdigest-mcp: failed to start', err);
  process.exit(1);
});
