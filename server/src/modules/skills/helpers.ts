import type { SkillListItem, SkillSource, SkillType } from '@devdigest/shared';
import type { SkillRow } from '../../db/rows.js';

/** Empty or whitespace-only note → null. */
export function normalizeVersionNote(note: string | undefined): string | null {
  const v = note?.trim();
  return v ? v : null;
}

/** Map a skill row plus its linked-agent count to the public DTO. */
export function toSkillDto(row: SkillRow, linkedAgents: number): SkillListItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    type: row.type as SkillType,
    source: row.source as SkillSource,
    body: row.body,
    enabled: row.enabled,
    version: row.version,
    evidence_files: row.evidenceFiles ?? null,
    linked_agents: linkedAgents,
  };
}
