import type { Container } from '../../platform/container.js';
import type { SkillImportPreview, SkillInput, SkillListItem, SkillPatch, SkillVersion } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { SkillsRepository, type SkillRow } from './repository.js';
import { normalizeVersionNote, toSkillDto } from './helpers.js';
import { extractSkill } from './import.js';

/**
 * Skills service: CRUD for the Skills page and the import preview. A skill is
 * text only; linking skills to agents is owned by the agents module.
 */
export class SkillsService {
  private repo: SkillsRepository;

  constructor(container: Container) {
    this.repo = new SkillsRepository(container.db);
  }

  async list(workspaceId: string): Promise<SkillListItem[]> {
    const rows = await this.repo.list(workspaceId);
    const counts = await this.repo.linkedAgentCounts(rows.map((r) => r.id));
    return rows.map((r) => toSkillDto(r, counts.get(r.id) ?? 0));
  }

  async get(workspaceId: string, id: string): Promise<SkillListItem | undefined> {
    const row = await this.repo.getById(workspaceId, id);
    return row ? this.withCount(row) : undefined;
  }

  async create(workspaceId: string, input: SkillInput): Promise<SkillListItem> {
    const row = await this.repo.insert({
      workspaceId,
      name: input.name,
      description: input.description,
      type: input.type,
      body: input.body,
      source: input.source ?? 'manual',
      enabled: input.enabled ?? true,
    });
    return toSkillDto(row, 0);
  }

  async update(workspaceId: string, id: string, patch: SkillPatch): Promise<SkillListItem | undefined> {
    const { version_note, ...fields } = patch;
    const row = await this.repo.update(workspaceId, id, fields, { note: normalizeVersionNote(version_note) });
    return row ? this.withCount(row) : undefined;
  }

  /** Body history, newest first (docs/features/skill-versions/spec.md R1). */
  async versions(workspaceId: string, id: string): Promise<SkillVersion[]> {
    const rows = await this.repo.listVersions(workspaceId, id);
    if (!rows) throw new NotFoundError('Skill not found');
    return rows;
  }

  /**
   * Restore an old body as a new version (R1.3): history is never rewritten.
   * A body equal to the current one changes nothing.
   */
  async restore(workspaceId: string, id: string, version: number): Promise<SkillListItem> {
    const snapshot = await this.repo.getVersion(workspaceId, id, version);
    if (!snapshot) throw new NotFoundError('Skill version not found');
    const row = await this.repo.update(workspaceId, id, { body: snapshot.body }, { restoredFrom: version });
    if (!row) throw new NotFoundError('Skill not found');
    return this.withCount(row);
  }

  async delete(workspaceId: string, id: string): Promise<boolean> {
    return this.repo.deleteById(workspaceId, id);
  }

  /** Parse an upload into an editable preview. Persists nothing. */
  preview(filename: string, contentBase64: string): SkillImportPreview {
    return extractSkill(filename, Buffer.from(contentBase64, 'base64'));
  }

  private async withCount(row: SkillRow): Promise<SkillListItem> {
    const counts = await this.repo.linkedAgentCounts([row.id]);
    return toSkillDto(row, counts.get(row.id) ?? 0);
  }
}
