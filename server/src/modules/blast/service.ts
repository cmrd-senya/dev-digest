import type { BlastRadiusReport } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { emptyBlastReport, mapBlastResult, type BlastFacadeResult } from './helpers.js';

// ---- Ports (implemented in infrastructure, wired in platform/container.ts) ----

/** The PR fields the map needs, already scoped to the workspace. */
export interface BlastPull {
  repoId: string;
  defaultBranch: string;
  /** Paths from the PR's persisted `pr_files`. */
  changedFiles: string[];
  /** Unified diff per path (`pr_files.patch`; null for binary or oversized files). */
  patches: Record<string, string | null>;
}

export interface BlastStore {
  findPull(workspaceId: string, prId: string): Promise<BlastPull | undefined>;
}

/** The two repo-intel facade reads this feature uses. Both never throw. */
export interface BlastIntel {
  getBlastRadius(
    repoId: string,
    changedFiles: string[],
    patches: Record<string, string | null>,
  ): Promise<BlastFacadeResult>;
  getIndexState(repoId: string): Promise<{ lastIndexedSha: string }>;
}

export interface BlastDeps {
  store: BlastStore;
  intel: BlastIntel;
}

/** Counts for the route's log line (spec R1.4). */
export interface BlastLog {
  repoId: string;
  files: number;
  symbols: number;
  callers: number;
  degraded: boolean;
  reason: string | null;
}

/**
 * Blast Radius (docs/features/blast-radius/spec.md). Reads the ready repo-intel
 * index through one facade call and maps it into the contract. No parsing, no
 * model call.
 */
export class BlastService {
  constructor(private readonly deps: BlastDeps) {}

  async forPull(workspaceId: string, prId: string): Promise<{ report: BlastRadiusReport; log: BlastLog }> {
    const pull = await this.deps.store.findPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const state = await this.deps.intel.getIndexState(pull.repoId);
    // Caller line numbers come from the indexed commit; before the first index,
    // the default branch is the best ref for a GitHub link.
    const sourceRef = state.lastIndexedSha || pull.defaultBranch || null;

    const report =
      pull.changedFiles.length === 0
        ? emptyBlastReport(sourceRef)
        : mapBlastResult(
            await this.deps.intel.getBlastRadius(pull.repoId, pull.changedFiles, pull.patches),
            sourceRef,
            pull.changedFiles.length,
          );

    return {
      report,
      log: {
        repoId: pull.repoId,
        files: pull.changedFiles.length,
        symbols: report.stats.symbols,
        callers: report.stats.callers,
        degraded: report.degraded,
        reason: report.reason,
      },
    };
  }
}
