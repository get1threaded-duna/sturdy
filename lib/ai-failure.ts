/**
 * Turn an AI-service failure into something a contractor can act on.
 *
 * Routes used to pass `error.message` straight through. For an Anthropic SDK
 * error that message is the raw JSON body, so a Builder pressing Analyze saw:
 *
 *   400 {"type":"error","error":{"type":"invalid_request_error","message":
 *   "This API key is not scoped to a workspace, so this request must include
 *   the anthropic-workspace-id header..."}}
 *
 * The useful sentence is in there, buried in a dump nobody should be shown.
 * The opposite failure is worse: `/api/generate-estimate` rewrote everything
 * technical as "Sturdy hit a busy moment. Tap Generate again", so a rejected
 * key and a retired model id both told the Builder to retry forever.
 *
 * Between a JSON dump and a comforting lie there is a third option: say what
 * went wrong in a sentence, and say whether retrying can fix it.
 *
 * RETURNS NULL for anything that is not an AI-service failure. Routes raise
 * their own deliberate messages — "Lead not found.", "This job needs a site
 * visit before it can be priced." — and those are already written for the
 * Builder. Null means "not mine, handle it your way", so this can be added to
 * a route without disturbing the messages it already gets right.
 */

export type AiFailure = {
  message: string;
  /** Whether pressing the button again could plausibly succeed. */
  retryable: boolean;
};

/** HTTP status off an SDK error, without depending on its class identity. */
function statusOf(err: unknown): number | undefined {
  // Duck-typed rather than `instanceof Anthropic.APIError`: the SDK's error
  // classes are not the same object across bundling and test mocks, and a
  // failing instanceof inside an error handler would throw in the handler.
  const raw = (err as { status?: unknown } | null)?.status;
  return typeof raw === 'number' ? raw : undefined;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : typeof err === 'string' ? err : '';
}

export function describeAiFailure(err: unknown): AiFailure | null {
  const status = statusOf(err);
  const text = messageOf(err);

  if (status === 401 || status === 403) {
    return {
      message:
        'Sturdy cannot reach its AI service — the API key is being rejected. This needs fixing in settings; retrying will not help.',
      retryable: false,
    };
  }

  if (status === 400) {
    // Worth naming specifically: an org-level key with no workspace fails every
    // request until it is replaced, and the generic wording would send someone
    // hunting through the wrong settings.
    if (/workspace/i.test(text)) {
      return {
        message:
          'The AI API key is not tied to a workspace, so every request is refused. Create a key inside a workspace and replace it. Retrying will not help.',
        retryable: false,
      };
    }
    return {
      message:
        'Sturdy sent a request its AI service refused — a configuration problem, not a busy moment. Retrying will not help.',
      retryable: false,
    };
  }

  if (status === 429) {
    return { message: 'Sturdy is over its AI rate limit. Wait a moment and try again.', retryable: true };
  }

  if (status === 529 || (status !== undefined && status >= 500)) {
    return { message: 'The AI service is busy. Try again in a moment — your work is saved.', retryable: true };
  }

  // A truncated or non-JSON model response. The work happened; reading it failed.
  if (err instanceof SyntaxError) {
    return { message: 'Sturdy could not read what its AI service returned. Try again.', retryable: true };
  }

  // Anything carrying a raw payload is an unclassified service error rather
  // than one of our own messages. Never show it; say something true instead.
  if (/[{}]|error_type|request_id|"type":/i.test(text)) {
    return { message: 'Sturdy could not reach its AI service. Try again in a moment.', retryable: true };
  }

  return null; // not an AI failure — the caller's own message stands
}
