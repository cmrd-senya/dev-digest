import type { ConventionCandidate, ConventionPatch } from '@devdigest/shared';
import type { GroundedCandidate, KeptConvention } from '../../src/modules/conventions/helpers.js';
import type { ConventionsStore, RepoRef, StoredConvention } from '../../src/modules/conventions/service.js';

/** In-memory `ConventionsStore` for service unit tests (onion rule 12). One workspace. */
export class FakeConventionsStore implements ConventionsStore {
  repos = new Map<string, RepoRef>();
  rows: (StoredConvention & { repoId: string })[] = [];
  private seq = 0;
  private clock = Date.parse('2026-01-01T00:00:00Z');

  async findRepo(_ws: string, repoId: string): Promise<RepoRef | undefined> {
    return this.repos.get(repoId);
  }

  async listByRepo(_ws: string, repoId: string): Promise<StoredConvention[]> {
    return this.rows
      .filter((r) => r.repoId === repoId)
      .sort((a, b) => b.candidate.created_at.localeCompare(a.candidate.created_at))
      .map(({ candidate, sampleCount }) => ({ candidate, sampleCount }));
  }

  async update(_ws: string, id: string, patch: ConventionPatch): Promise<ConventionCandidate | undefined> {
    const row = this.rows.find((r) => r.candidate.id === id);
    if (!row) return undefined;
    if (patch.rule !== undefined) row.candidate.rule = patch.rule;
    if (patch.status !== undefined) {
      row.candidate.status = patch.status;
      row.candidate.accepted = patch.status === 'accepted';
    }
    return row.candidate;
  }

  async replacePending(
    _ws: string,
    repoId: string,
    select: (kept: KeptConvention[]) => GroundedCandidate[],
    sampleCount: number,
  ): Promise<number> {
    const kept = this.rows
      .filter((r) => r.repoId === repoId && r.candidate.status !== 'pending')
      .map((r) => ({ rule: r.candidate.rule, evidencePath: r.candidate.evidence_path, evidenceSnippet: r.candidate.evidence_snippet }));
    const fresh = select(kept);
    this.rows = this.rows.filter((r) => r.repoId !== repoId || r.candidate.status !== 'pending');
    const created_at = new Date((this.clock += 1000)).toISOString();
    for (const c of fresh) {
      this.rows.push({
        repoId,
        sampleCount,
        candidate: {
          id: `c${++this.seq}`,
          rule: c.rule,
          category: c.category,
          evidence_path: c.evidencePath,
          evidence_snippet: c.evidenceSnippet,
          evidence_start_line: c.evidenceStartLine,
          evidence_end_line: c.evidenceEndLine,
          confidence: c.confidence,
          accepted: false,
          status: 'pending',
          created_at,
        },
      });
    }
    return fresh.length;
  }
}
