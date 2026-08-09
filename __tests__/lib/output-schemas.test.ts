import { describe, expect, it } from 'vitest';
import { ANALYSIS_SCHEMA } from '@/lib/lead-analysis';
import { DRAFT_SCHEMA } from '@/lib/estimates/draft';

// Structured outputs (output_config.format) accept a narrow slice of JSON Schema.
// Size and range keywords are rejected with a 400 at request time — which means a
// bad schema doesn't fail a test or a build, it fails in production the first time
// a Builder clicks the button. These schemas are hand-written and passed raw (the
// SDK only strips unsupported keywords when it builds the schema for you), so
// guard them here.
const UNSUPPORTED = [
  'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minItems', 'maxItems', 'uniqueItems',
  'minProperties', 'maxProperties',
];

function collectKeywords(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) collectKeywords(child, found);
    return found;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (UNSUPPORTED.includes(key)) found.add(key);
      collectKeywords(value, found);
    }
  }
  return found;
}

describe('structured-output schemas', () => {
  it.each([
    ['ANALYSIS_SCHEMA (Stage 2)', ANALYSIS_SCHEMA],
    ['DRAFT_SCHEMA (Stage 3)', DRAFT_SCHEMA],
  ])('%s uses no keywords the API rejects', (_name, schema) => {
    expect([...collectKeywords(schema)]).toEqual([]);
  });

  it.each([
    ['ANALYSIS_SCHEMA (Stage 2)', ANALYSIS_SCHEMA],
    ['DRAFT_SCHEMA (Stage 3)', DRAFT_SCHEMA],
  ])('%s sets additionalProperties: false, which the API requires', (_name, schema) => {
    expect((schema as { additionalProperties?: boolean }).additionalProperties).toBe(false);
  });

  it('detects an unsupported keyword when one is present (guards the guard)', () => {
    const bad = { type: 'object', properties: { xs: { type: 'array', maxItems: 8 } } };
    expect([...collectKeywords(bad)]).toEqual(['maxItems']);
  });
});
