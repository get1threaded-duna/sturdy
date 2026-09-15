import { describe, expect, it } from 'vitest';
import { LeadStateError, parseLeadAnalysis, VISIT_CONFIDENCE_THRESHOLD } from '@/lib/lead-analysis';

describe('parseLeadAnalysis', () => {
  it('accepts and normalizes a complete vision result', () => {
    expect(parseLeadAnalysis({
      summary: '  Visible water staining below the supply line. ',
      observed_conditions: [' staining ', 4, 'corroded fitting'],
      likely_scope: ['Open and inspect'],
      unknowns: ['Condition behind wall'],
      safety_concerns: [],
      recommended_next_step: 'remote_estimate',
      confidence: 0.78,
    })).toEqual({
      summary: 'Visible water staining below the supply line.',
      observed_conditions: ['staining', 'corroded fitting'],
      likely_scope: ['Open and inspect'],
      unknowns: ['Condition behind wall'],
      safety_concerns: [],
      recommended_next_step: 'remote_estimate',
      confidence: 0.78,
    });
  });

  it('rejects a result without a summary or numeric confidence', () => {
    expect(() => parseLeadAnalysis({ summary: '', confidence: 0.8 })).toThrow('incomplete');
    expect(() => parseLeadAnalysis({ summary: 'Read', confidence: 'high' })).toThrow('incomplete');
  });

  it('defaults an unknown recommendation to the conservative site-visit path', () => {
    const parsed = parseLeadAnalysis({ summary: 'Unclear', confidence: 0.4 });
    expect(parsed.recommended_next_step).toBe('site_visit');
    expect(parsed.confidence).toBeLessThan(VISIT_CONFIDENCE_THRESHOLD);
  });
});

describe('LeadStateError', () => {
  // Regression: the analyze route used to map status by matching error text for
  // 'already running', so the sibling message thrown in the same guard —
  // 'This lead cannot be analyzed now.', raised when a lead has moved on to
  // `estimated` — fell through to 500. Both conflicts must carry 409.
  it('carries 409 for every state conflict, whatever the message', () => {
    for (const message of ['Analysis is already running.', 'This lead cannot be analyzed now.']) {
      const error = new LeadStateError(message);
      expect(error).toBeInstanceOf(Error);
      expect(error.status).toBe(409);
      expect(error.name).toBe('LeadStateError');
      expect(error.message).toBe(message);
    }
  });
});
