import { describe, it, expect } from 'vitest';
import { BriefModelOutput, PrBriefRecord, PrBriefResponse } from '@devdigest/shared';

/** PR Brief contracts (SPEC-04): P1 records, version gate, severity enum. */

const P1_RECORD = {
  version: 1,
  head_sha: 'a1b2c3d4',
  generated_at: '2026-12-13T10:00:00.000Z',
  model: 'openai/gpt-test',
  summary: 'Adds rate limiting.',
  risks: [
    {
      kind: 'security',
      title: 'Limiter bypass',
      explanation: 'Header spoofing.',
      severity: 'high',
      file_refs: ['src/middleware/ratelimit.ts'],
    },
  ],
  review_focus: [{ file: 'src/middleware/ratelimit.ts', line: 12, reason: 'Key derivation' }],
  intent: null,
  missing_sources: ['intent', 'smart_diff'],
};

describe('PR Brief contracts', () => {
  it('PrBriefRecord accepts a P1 record without dropped / usage / input_tokens', () => {
    expect(PrBriefRecord.safeParse(P1_RECORD).success).toBe(true);
    expect(PrBriefResponse.safeParse({ brief: P1_RECORD, stale: false, current_head_sha: 'a1b2c3d4' }).success).toBe(
      true,
    );
  });

  it('PrBriefRecord rejects version 2', () => {
    expect(PrBriefRecord.safeParse({ ...P1_RECORD, version: 2 }).success).toBe(false);
  });

  it('BriefModelOutput rejects severity "critical"', () => {
    const out = {
      summary: 's',
      risks: [{ kind: 'x', title: 't', explanation: 'e', severity: 'critical', file_refs: [] }],
      review_focus: [],
    };
    expect(BriefModelOutput.safeParse(out).success).toBe(false);
  });
});
