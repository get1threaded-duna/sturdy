import { describe, expect, it } from 'vitest';
import { describeAiFailure } from '@/lib/ai-failure';

// A Builder saw this, verbatim, after pressing Analyze:
//
//   400 {"type":"error","error":{"type":"invalid_request_error","message":
//   "This API key is not scoped to a workspace..."}}
//
// And on another route, every fault — rejected key, retired model id, genuine
// overload — arrived as "Sturdy hit a busy moment. Tap Generate again." Two of
// those retry forever. Both failures are what this module exists to prevent.

const apiError = (status: number, message = 'api error') =>
  Object.assign(new Error(message), { status });

describe('describeAiFailure — what a Builder is told', () => {
  it('never leaks a raw JSON payload', () => {
    const raw =
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"This API key is not scoped to a workspace"}}';
    const result = describeAiFailure(apiError(400, raw));
    expect(result?.message).not.toContain('{');
    expect(result?.message).not.toContain('invalid_request_error');
  });

  it('names the workspace problem specifically, because the generic wording misdirects', () => {
    const result = describeAiFailure(apiError(400, 'API key is not scoped to a workspace'));
    expect(result?.message).toMatch(/workspace/i);
    expect(result?.retryable).toBe(false);
  });

  it('names a rejected key rather than calling it a busy moment', () => {
    const result = describeAiFailure(apiError(401));
    expect(result?.message).toMatch(/key/i);
    expect(result?.retryable).toBe(false);
  });
});

describe('describeAiFailure — is retrying worth it', () => {
  it.each([401, 403, 400])('says no for %i', status => {
    expect(describeAiFailure(apiError(status))?.retryable).toBe(false);
  });

  it.each([429, 500, 502, 503, 529])('says yes for %i', status => {
    expect(describeAiFailure(apiError(status))?.retryable).toBe(true);
  });

  it('distinguishes a rate limit from an outage, since the wait differs', () => {
    expect(describeAiFailure(apiError(429))?.message).toMatch(/rate limit/i);
    expect(describeAiFailure(apiError(529))?.message).toMatch(/busy/i);
  });

  it('invites a retry when the response could not be parsed', () => {
    const result = describeAiFailure(new SyntaxError('Unexpected end of JSON input'));
    expect(result?.retryable).toBe(true);
  });
});

describe("describeAiFailure — leaving the caller's own messages alone", () => {
  // These are written for the Builder already. Replacing them with a generic
  // AI-service sentence would make the product less useful, not more.
  it.each([
    'Lead not found.',
    'This job needs a site visit before it can be priced.',
    'Analyze the photos before drafting an estimate.',
    'Photo analysis is already running for this lead.',
  ])('returns null for %s', message => {
    expect(describeAiFailure(new Error(message))).toBeNull();
  });

  it('claims anything carrying a raw payload, even with no status', () => {
    // No status to go on, but this is plainly not one of ours.
    const result = describeAiFailure(new Error('{"type":"error","error_type":"overloaded"}'));
    expect(result).not.toBeNull();
    expect(result?.message).not.toContain('{');
  });
});

describe('describeAiFailure — never throws inside the error handler', () => {
  // A handler that throws turns a diagnosable fault into a blank 500 with
  // nothing useful logged. That is how the original bug stayed hidden.
  it.each([null, undefined, 'boom', 42, {}, { status: 'not a number' }])(
    'survives %s',
    value => {
      expect(() => describeAiFailure(value)).not.toThrow();
    }
  );

  it('returns null for a bare unrecognised value rather than inventing a fault', () => {
    expect(describeAiFailure({})).toBeNull();
  });
});
