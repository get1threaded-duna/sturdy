/**
 * Read an error message out of a fetch Response.
 *
 * `await response.json()` throws when the body isn't JSON — and the body isn't
 * JSON precisely when things went most wrong: a killed invocation returns
 * nothing, a platform timeout returns an HTML error page. The parser's own
 * complaint then surfaces to the Builder as "Unexpected end of JSON input",
 * which describes our parsing problem rather than their failed estimate.
 *
 * Read the body once as text, try JSON, and fall back to something that says
 * what actually happened.
 */
export async function readError(response: Response, fallback: string): Promise<string> {
  let body = '';
  try {
    body = await response.text();
  } catch {
    return fallback;
  }

  if (body.trim()) {
    try {
      const parsed = JSON.parse(body) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error;
    } catch {
      // Not JSON — an HTML error page or a truncated body. Fall through.
    }
  }

  // An empty body with a 5xx is the signature of an invocation that was killed
  // rather than one that answered.
  if (!body.trim() && response.status >= 500) {
    return 'That took too long and was cut off. Nothing was saved — try again.';
  }
  return fallback;
}
