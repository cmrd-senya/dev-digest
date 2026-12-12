/**
 * Per-file facts the indexer stores in `file_facts` (full and incremental
 * pipelines share this): endpoints, crons, and their sites with line ranges
 * (blast spec R6.3). Returns null when the file registers nothing.
 */
import { extractFactSites } from '../../../adapters/codeindex/extract.js';
import type { IndexerFileFactsRow } from '../repository.js';

export function factsOf(filePath: string, source: string): IndexerFileFactsRow | null {
  const sites = extractFactSites(source);
  if (sites.length === 0) return null;
  const values = (kind: 'endpoint' | 'cron') => [
    ...new Set(sites.filter((s) => s.kind === kind).map((s) => s.value)),
  ];
  return { filePath, endpoints: values('endpoint'), crons: values('cron'), sites };
}
