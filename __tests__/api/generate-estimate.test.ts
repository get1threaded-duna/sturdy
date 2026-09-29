import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class Anthropic {
    messages = { create: messagesCreate };
  },
}));

import { POST } from '@/app/api/generate-estimate/route';

const VALID_ESTIMATE = {
  project_summary: 'Replace AC blower motor',
  line_items: [
    { category: 'labor', description: 'Motor swap', quantity: 2, unit: 'hr', unit_cost: 95 },
  ],
  notes: 'Standard residential unit assumed.',
};

// Text blocks the way the Anthropic SDK returns them
const textResponse = (...texts: string[]) => ({
  content: texts.map((text) => ({ type: 'text', text })),
});

const postJson = (body: unknown) =>
  POST(
    new Request('http://localhost/api/generate-estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }) as unknown as NextRequest
  );

// The prompt is the first (only) user message sent to the model
const sentPrompt = (): string => messagesCreate.mock.calls[0][0].messages[0].content;

beforeEach(() => {
  messagesCreate.mockReset();
  messagesCreate.mockResolvedValue(textResponse(JSON.stringify(VALID_ESTIMATE)));
});

describe('POST /api/generate-estimate — input validation', () => {
  it('returns 400 when transcript and textNotes are both missing', async () => {
    const res = await postJson({});
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Add a voice note or text description first');
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  it('returns 400 when transcript and textNotes are both empty strings', async () => {
    const res = await postJson({ transcript: '', textNotes: '' });
    expect(res.status).toBe(400);
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  it('returns 500 when the request body is not valid JSON', async () => {
    const res = await POST(
      new Request('http://localhost/api/generate-estimate', {
        method: 'POST',
        body: 'not json',
      }) as unknown as NextRequest
    );
    expect(res.status).toBe(500);
  });
});

describe('POST /api/generate-estimate — prompt assembly', () => {
  it('includes voice and notes lines in the job description', async () => {
    await postJson({ transcript: 'blower motor is shot', textNotes: 'customer wants it Friday' });
    expect(sentPrompt()).toContain('Voice: blower motor is shot');
    expect(sentPrompt()).toContain('Notes: customer wants it Friday');
  });

  it('omits the rate-card block when no rate card is sent', async () => {
    await postJson({ textNotes: 'fix the gutter' });
    expect(sentPrompt()).not.toContain("THIS CONTRACTOR'S RATES");
  });

  it('includes contractor rates when a rate card is sent', async () => {
    await postJson({
      textNotes: 'fix the gutter',
      rateCard: {
        businessName: 'Acme Repair',
        zip: '22405',
        standardRate: 95,
        specialtyRate: 140,
        serviceCallMin: 150,
        roundTo: 25,
      },
    });
    const prompt = sentPrompt();
    expect(prompt).toContain("THIS CONTRACTOR'S RATES");
    expect(prompt).toContain('Business: Acme Repair');
    expect(prompt).toContain('ZIP 22405');
    expect(prompt).toContain('$95/hr');
    expect(prompt).toContain('$140/hr');
    expect(prompt).toContain('Service call minimum: $150');
    expect(prompt).toContain('nearest $25');
  });

  it('a ZIP alone is enough to trigger the rate-card block', async () => {
    await postJson({ textNotes: 'fix the gutter', rateCard: { zip: '22405' } });
    expect(sentPrompt()).toContain("THIS CONTRACTOR'S RATES");
    expect(sentPrompt()).toContain('ZIP 22405');
  });

  it('defaults to the scope-grouped output format', async () => {
    await postJson({ textNotes: 'fix the gutter' });
    expect(sentPrompt()).toContain('SCOPE-GROUPED');

    messagesCreate.mockClear();
    await postJson({ textNotes: 'fix the gutter', rateCard: { outputFormat: 'scope_grouped' } });
    expect(sentPrompt()).toContain('SCOPE-GROUPED');
  });

  it('uses the itemized format when requested', async () => {
    await postJson({ textNotes: 'fix the gutter', rateCard: { outputFormat: 'itemized' } });
    expect(sentPrompt()).toContain('OUTPUT FORMAT — ITEMIZED');
    expect(sentPrompt()).not.toContain('SCOPE-GROUPED');
  });
});

describe('POST /api/generate-estimate — model response handling', () => {
  it('returns the parsed estimate on a clean JSON response', async () => {
    const res = await postJson({ textNotes: 'replace blower motor' });
    expect(res.status).toBe(200);
    expect((await res.json()).estimate).toEqual(VALID_ESTIMATE);
  });

  it('strips markdown code fences before parsing', async () => {
    messagesCreate.mockResolvedValue(
      textResponse('```json\n' + JSON.stringify(VALID_ESTIMATE) + '\n```')
    );
    const res = await postJson({ textNotes: 'replace blower motor' });
    expect(res.status).toBe(200);
    expect((await res.json()).estimate).toEqual(VALID_ESTIMATE);
  });

  it('joins multiple text blocks and ignores non-text blocks', async () => {
    const json = JSON.stringify(VALID_ESTIMATE);
    const mid = Math.floor(json.length / 2);
    messagesCreate.mockResolvedValue({
      content: [
        { type: 'text', text: json.slice(0, mid) },
        { type: 'thinking', thinking: 'hmm' },
        { type: 'text', text: json.slice(mid) },
      ],
    });
    const res = await postJson({ textNotes: 'replace blower motor' });
    expect(res.status).toBe(200);
    expect((await res.json()).estimate).toEqual(VALID_ESTIMATE);
  });

  it('returns 500 when the model response is not valid JSON', async () => {
    messagesCreate.mockResolvedValue(textResponse('Sure! Here is your estimate: ...'));
    const res = await postJson({ textNotes: 'replace blower motor' });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeTruthy();
  });

  it('never leaks a raw SDK message to the Builder', async () => {
    messagesCreate.mockRejectedValue(new Error('request_id=req_123 overloaded_error'));
    const body = await (await postJson({ textNotes: 'replace blower motor' })).json();
    expect(body.error).not.toContain('request_id');
    expect(body.error).not.toContain('overloaded_error');
  });

  it('still answers on a non-Error failure', async () => {
    messagesCreate.mockRejectedValue('boom');
    const res = await postJson({ textNotes: 'replace blower motor' });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeTruthy();
  });
});

// The whole point of classifying: a Builder pressing Generate again forever
// against a rejected API key is a failure the product inflicted on them. A
// rejected key and a retired model id both look like "busy" without this.
describe('POST /api/generate-estimate — is it worth retrying?', () => {
  const failWith = (status: number) => {
    const err = Object.assign(new Error('api error'), { status });
    messagesCreate.mockRejectedValue(err);
    return postJson({ textNotes: 'replace blower motor' });
  };

  it('says a rejected API key cannot be retried away', async () => {
    const body = await (await failWith(401)).json();
    expect(body.retryable).toBe(false);
    expect(body.error).toMatch(/key/i);
  });

  it('treats 403 the same as 401', async () => {
    expect((await (await failWith(403)).json()).retryable).toBe(false);
  });

  it('says a refused request is configuration, not a busy moment', async () => {
    // This is the real case: a hardcoded model id the API stopped accepting.
    const body = await (await failWith(400)).json();
    expect(body.retryable).toBe(false);
    expect(body.error).toMatch(/configuration/i);
  });

  it('does invite a retry when the service is genuinely busy', async () => {
    for (const status of [429, 529, 500, 503]) {
      const body = await (await failWith(status)).json();
      expect(body.retryable).toBe(true);
    }
  });

  it('invites a retry when the model returns unreadable JSON', async () => {
    messagesCreate.mockResolvedValue(textResponse('Sure! Here is your estimate'));
    const body = await (await postJson({ textNotes: 'x' })).json();
    expect(body.retryable).toBe(true);
  });

  it('survives an error with no status at all', async () => {
    // The handler must never throw inside itself — that would turn a bad
    // request into a blank 500 with nothing in the log.
    messagesCreate.mockRejectedValue(null);
    const res = await postJson({ textNotes: 'x' });
    expect(res.status).toBe(500);
    expect((await res.json()).retryable).toBe(true);
  });
});
