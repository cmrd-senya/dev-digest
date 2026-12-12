import { z } from 'zod';

/**
 * Conformance, Onboarding, Eval, Memory, Conventions, Skills,
 * Agents and their DTOs.
 */

// ---- Conformance ----
export const ConformanceStatus = z.enum(['implemented', 'missing', 'out_of_scope']);
export type ConformanceStatus = z.infer<typeof ConformanceStatus>;

export const ConformanceItem = z.object({
  requirement: z.string(),
  status: ConformanceStatus,
  evidence_file: z.string().nullish(),
  notes: z.string().nullish(),
});
export type ConformanceItem = z.infer<typeof ConformanceItem>;

export const Conformance = z.object({
  spec_id: z.string(),
  spec_title: z.string(),
  items: z.array(ConformanceItem),
  completeness_pct: z.number().min(0).max(100),
});
export type Conformance = z.infer<typeof Conformance>;

// ---- Onboarding ----
export const OnboardingLink = z.object({
  label: z.string(),
  path: z.string(),
});
export type OnboardingLink = z.infer<typeof OnboardingLink>;

export const OnboardingSection = z.object({
  kind: z.string(),
  title: z.string(),
  body: z.string(), // markdown
  diagram: z.string().nullish(), // mermaid
  links: z.array(OnboardingLink),
});
export type OnboardingSection = z.infer<typeof OnboardingSection>;

export const Onboarding = z.object({
  sections: z.array(OnboardingSection),
});
export type Onboarding = z.infer<typeof Onboarding>;

// ---- Eval ----
export const EvalPerTrace = z.object({
  name: z.string(),
  pass: z.boolean(),
  expected: z.unknown(),
  actual: z.unknown(),
});
export type EvalPerTrace = z.infer<typeof EvalPerTrace>;

export const EvalRun = z.object({
  recall: z.number().min(0).max(1),
  precision: z.number().min(0).max(1),
  citation_accuracy: z.number().min(0).max(1),
  traces_passed: z.number().int(),
  traces_total: z.number().int(),
  duration_ms: z.number().int(),
  cost_usd: z.number().nullable(),
  per_trace: z.array(EvalPerTrace),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalOwnerKind = z.enum(['skill', 'agent']);
export type EvalOwnerKind = z.infer<typeof EvalOwnerKind>;

export const EvalCase = z.object({
  id: z.string(),
  owner_kind: EvalOwnerKind,
  owner_id: z.string(),
  name: z.string(),
  input_diff: z.string(),
  input_files: z.unknown(),
  input_meta: z.unknown(),
  expected_output: z.unknown(),
  notes: z.string().nullish(),
});
export type EvalCase = z.infer<typeof EvalCase>;

// ---- Memory ----
export const MemoryScope = z.enum(['repo', 'global', 'team']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryKind = z.enum([
  'decision',
  'convention',
  'preference',
  'fact',
  'learning',
]);
export type MemoryKind = z.infer<typeof MemoryKind>;

export const MemorySource = z.object({
  pr: z.number().int().nullish(),
  context: z.string(),
});
export type MemorySource = z.infer<typeof MemorySource>;

export const MemoryItem = z.object({
  content: z.string(),
  scope: MemoryScope,
  kind: MemoryKind,
  confidence: z.number().min(0).max(1),
  sources: z.array(MemorySource),
});
export type MemoryItem = z.infer<typeof MemoryItem>;

// ---- Skills ----
export const SkillType = z.enum(['rubric', 'convention', 'security', 'custom']);
export type SkillType = z.infer<typeof SkillType>;

// 'imported_file' = .md / .zip uploaded through the import preview (skills feature).
export const SkillSource = z.enum(['manual', 'imported_file', 'imported_url', 'extracted', 'community']);
export type SkillSource = z.infer<typeof SkillSource>;

export const Skill = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  type: SkillType,
  source: SkillSource,
  body: z.string(),
  enabled: z.boolean(),
  version: z.number().int(),
  evidence_files: z.array(z.string()).nullish(),
});
export type Skill = z.infer<typeof Skill>;

/** Field limits shared by the editor form and the API (spec R1.2). */
export const SKILL_LIMITS = { name: 80, description: 500, body: 20_000 } as const;

/** Create body for POST /skills (also the editable shape of an import preview). */
export const SkillInput = z.object({
  name: z.string().trim().min(1).max(SKILL_LIMITS.name),
  description: z.string().trim().min(1).max(SKILL_LIMITS.description),
  type: SkillType,
  body: z.string().min(1).max(SKILL_LIMITS.body),
  source: z.enum(['manual', 'imported_file', 'extracted']).optional(),
  enabled: z.boolean().optional(),
});
export type SkillInput = z.infer<typeof SkillInput>;

/** Longest change note on a skill version (docs/features/skill-versions/spec.md R1.2). */
export const SKILL_VERSION_NOTE_MAX = 200;

/** Patch body for PUT /skills/:id. `version_note` is stored only when the body changes. */
export const SkillPatch = SkillInput.omit({ source: true })
  .partial()
  .extend({ version_note: z.string().trim().max(SKILL_VERSION_NOTE_MAX).optional() });
export type SkillPatch = z.infer<typeof SkillPatch>;

/** One body snapshot of a skill (GET /skills/:id/versions). */
export const SkillVersion = z.object({
  version: z.number().int(),
  body: z.string(),
  note: z.string().nullable(),
  restored_from: z.number().int().nullable(),
  created_at: z.string(),
});
export type SkillVersion = z.infer<typeof SkillVersion>;

/** A skill as listed: plus how many agents link it (counted, never stored). */
export const SkillListItem = Skill.extend({
  linked_agents: z.number().int(),
});
export type SkillListItem = z.infer<typeof SkillListItem>;

/** Body of POST /skills/import/preview. */
export const SkillImportRequest = z.object({
  filename: z.string().min(1).max(255),
  content_base64: z.string().min(1),
});
export type SkillImportRequest = z.infer<typeof SkillImportRequest>;

/** What the server extracted from an uploaded .md / .zip. Nothing is persisted. */
export const SkillImportPreview = z.object({
  name: z.string(),
  description: z.string(),
  type: SkillType,
  body: z.string(),
  /** Path of the file the skill was read from ("SKILL.md", "foo/SKILL.md", "x.md"). */
  core_file: z.string(),
  /** Archive entries that were listed but not read or executed. */
  ignored_files: z.array(z.string()),
  /** Non-fatal notes (ignored frontmatter keys, defaulted fields, truncation). */
  warnings: z.array(z.string()),
});
export type SkillImportPreview = z.infer<typeof SkillImportPreview>;

export const CommunitySkill = z.object({
  name: z.string(),
  repo: z.string(),
  stars: z.number().int(),
  lang: z.string(),
  desc: z.string(),
});
export type CommunitySkill = z.infer<typeof CommunitySkill>;

// ---- Conventions ----
// docs/features/conventions-extractor/spec.md
/** Review state of an extracted convention. `accepted` mirrors `status === 'accepted'`. */
export const ConventionStatus = z.enum(['pending', 'accepted', 'rejected']);
export type ConventionStatus = z.infer<typeof ConventionStatus>;

/** Field limits shared by the card editor and PATCH /conventions/:id. */
export const CONVENTION_LIMITS = { rule: 500 } as const;

export const ConventionCandidate = z.object({
  id: z.string(),
  rule: z.string(),
  /** Short topic tag, e.g. "error handling" (model-provided, may be empty). */
  category: z.string(),
  evidence_path: z.string(),
  evidence_snippet: z.string(),
  /** 1-based line range of the snippet, computed by the grounding gate. */
  evidence_start_line: z.number().int().nullable(),
  evidence_end_line: z.number().int().nullable(),
  confidence: z.number().min(0).max(1),
  accepted: z.boolean(),
  status: ConventionStatus,
  created_at: z.string(),
});
export type ConventionCandidate = z.infer<typeof ConventionCandidate>;

/** GET /repos/:id/conventions and POST /repos/:id/conventions/extract. */
export const ConventionList = z.object({
  candidates: z.array(ConventionCandidate),
  /** Newest candidate's creation time; null before the first run. */
  last_scan_at: z.string().nullable(),
  /** Files sent to the model in the newest run. */
  sample_count: z.number().int(),
  /** Only on the extract response: what the run did (grounding drops are counted, not shown). */
  run: z
    .object({
      sent_files: z.number().int(),
      returned: z.number().int(),
      grounded: z.number().int(),
      added: z.number().int(),
    })
    .optional(),
});
export type ConventionList = z.infer<typeof ConventionList>;

/** Body of PATCH /conventions/:id. */
export const ConventionPatch = z
  .object({
    rule: z.string().trim().min(1).max(CONVENTION_LIMITS.rule),
    status: ConventionStatus,
  })
  .partial()
  .refine((p) => p.rule !== undefined || p.status !== undefined, {
    message: 'Nothing to update',
  });
export type ConventionPatch = z.infer<typeof ConventionPatch>;

// ---- Agents ----
// 'openrouter' routes through the OpenAI-compatible API (OpenAIProvider with a
// custom baseURL) — used by the CI runner for cheap models (DeepSeek/GLM/MiniMax).
export const Provider = z.enum(['openai', 'anthropic', 'openrouter']);
export type Provider = z.infer<typeof Provider>;

// Review execution strategy (matches @devdigest/reviewer-core's ReviewStrategy):
//  - single-pass: send the WHOLE diff in ONE model call (default)
//  - map-reduce:  one model call PER changed file (for very large diffs)
//  - auto:        single-pass, switching to map-reduce when the diff is large
export const ReviewStrategy = z.enum(['single-pass', 'map-reduce', 'auto']);
export type ReviewStrategy = z.infer<typeof ReviewStrategy>;

// CI gate policy — when a review should BLOCK (REQUEST_CHANGES + fail the check)
// vs just comment. Deterministic from finding severities, NOT the model's verdict:
//  - never:    never block, always comment (advisory only)
//  - critical: block iff >=1 CRITICAL finding (default)
//  - warning:  block iff >=1 WARNING or CRITICAL finding
//  - any:      block iff >=1 finding of any severity
export const CiFailOn = z.enum(['never', 'critical', 'warning', 'any']);
export type CiFailOn = z.infer<typeof CiFailOn>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  enabled: z.boolean(),
  version: z.number().int(),
  strategy: ReviewStrategy.default('single-pass'),
  ci_fail_on: CiFailOn.default('critical'),
  // Inject repo-intel context (repo skeleton + callers + rank note) into this
  // agent's review prompt. Default on; gated again by the global flag.
  repo_intel: z.boolean().default(true),
  /** Number of linked skills (counted from agent_skills on read). */
  skill_count: z.number().int().optional(),
});
export type Agent = z.infer<typeof Agent>;

export const AgentSkillLink = z.object({
  agent_id: z.string(),
  skill_id: z.string(),
  order: z.number().int(),
});
export type AgentSkillLink = z.infer<typeof AgentSkillLink>;

// The immutable config snapshot captured in `agent_versions` whenever an agent's
// config changes (everything but `enabled`). Mirrors the shape written by the
// agents repository — provider/model/prompt/output_schema/strategy/gate/repo_intel
// plus the ordered skill ids linked at snapshot time. Used for reproducibility
// (eval replays a past version) and for surfacing an agent's edit history.
export const AgentVersionConfig = z.object({
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  strategy: ReviewStrategy,
  ci_fail_on: CiFailOn,
  repo_intel: z.boolean(),
  skills: z.array(z.string()),
});
export type AgentVersionConfig = z.infer<typeof AgentVersionConfig>;

export const AgentVersion = z.object({
  agent_id: z.string(),
  version: z.number().int(),
  config: AgentVersionConfig,
  created_at: z.string(),
});
export type AgentVersion = z.infer<typeof AgentVersion>;
