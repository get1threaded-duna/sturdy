import { describe, expect, it } from 'vitest';
import { readError } from '@/lib/api-response';

// The body is least likely to be JSON exactly when things went most wrong, so
// these cases are the ones a Builder actually hits.

function res(body: string, status = 500): Response {
  return new Response(body, { status });
}

describe('readError', () => {
  it('uses the API error message when there is one', async () => {
    const message = await readError(res(JSON.stringify({ error: 'Analyze the photos first.' }), 409), 'fallback');
    expect(message).toBe('Analyze the photos first.');
  });

  it('explains an empty 5xx as being cut off, not as a parsing problem', async () => {
    const message = await readError(res('', 500), 'fallback');
    expect(message).toMatch(/cut off/i);
    expect(message).not.toMatch(/JSON/i);
  });

  it('falls back rather than showing an HTML error page', async () => {
    const message = await readError(res('<!DOCTYPE html><h1>504 Gateway Timeout</h1>', 504), 'Could not draft an estimate.');
    expect(message).toBe('Could not draft an estimate.');
  });

  it('falls back on truncated JSON — the case that produced "Unterminated string"', async () => {
    const message = await readError(res('{"error":"Could not sav', 500), 'Could not draft an estimate.');
    expect(message).toBe('Could not draft an estimate.');
  });

  it('falls back when the JSON has no error field', async () => {
    expect(await readError(res(JSON.stringify({ ok: false }), 500), 'fallback')).toBe('fallback');
  });

  it('ignores a blank error string', async () => {
    expect(await readError(res(JSON.stringify({ error: '   ' }), 400), 'fallback')).toBe('fallback');
  });

  it('falls back on an empty 4xx, which is not a timeout', async () => {
    expect(await readError(res('', 404), 'fallback')).toBe('fallback');
  });
});
