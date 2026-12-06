import type { Container } from '../../platform/container.js';
import type { SkillImportPreview, SkillInput, SkillListItem, SkillPatch } from '@devdigest/shared';
import { SkillsRepository, type SkillRow } from './repository.js';
import { toSkillDto } from './helpers.js';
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
    const row = await this.repo.update(workspaceId, id, patch);
    return row ? this.withCount(row) : undefined;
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
