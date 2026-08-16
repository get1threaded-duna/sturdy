/**
 * Email one-time codes.
 *
 * A magic LINK cannot complete a sign-in for an app launched from a phone's
 * home screen. Standalone web apps get a storage container separate from the
 * browser, so the PKCE verifier is written in the app, the link opens in the
 * browser, and the exchange has nothing to work with. No amount of clearing
 * caches fixes it — the two containers simply aren't the same.
 *
 * A code sidesteps the whole problem: it is verified in the same context that
 * requested it. That also happens to suit the job — a contractor on site can
 * read the digits off a notification without leaving what they're doing.
 *
 * LENGTH IS NOT FIXED. Supabase's Email OTP Length is a dashboard setting
 * (6–10, default 6), so hardcoding a length couples this file to a value
 * nobody would think to check — change the setting and sign-in breaks with no
 * trace in the codebase. Accept the whole supported range instead, and let
 * Supabase reject a wrong code. That is its job, not ours.
 */

export const OTP_MIN_LENGTH = 6;
export const OTP_MAX_LENGTH = 10;

/**
 * Clean a typed or pasted code. People paste "123 456", copy a trailing space
 * out of an email, or type the letter O for zero — none of which should be a
 * failed sign-in.
 */
export function normalizeOtp(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_MAX_LENGTH);
}

/** Whether a normalized code is long enough to be worth submitting. */
export function isCompleteOtp(code: string): boolean {
  return normalizeOtp(code).length >= OTP_MIN_LENGTH;
}
