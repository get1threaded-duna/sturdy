'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { OTP_MAX_LENGTH, OTP_MIN_LENGTH, isCompleteOtp, normalizeOtp } from '@/lib/auth/otp';

/**
 * Passwordless login for Builders. Supabase sends ONE email carrying both a
 * six-digit code and a link; either signs you in.
 *
 * The code is the primary path and the link is the fallback, not the other way
 * around. Sturdy lives on a contractor's home screen, and a home-screen web app
 * gets a storage container separate from the browser — so a link requested in
 * the app opens in the browser, where the PKCE verifier doesn't exist, and the
 * sign-in cannot complete. Verifying a code happens in the same context that
 * asked for it, so it works everywhere the link does and in the one place it
 * can't.
 *
 * Requires `{{ .Token }}` in the Supabase Magic Link email template; without it
 * the email carries only the link and the code box has nothing to accept.
 */

const S = {
  input: {
    width: '100%',
    boxSizing: 'border-box' as const,
    background: '#0D1520',
    border: '1px solid #1E2A3A',
    borderRadius: 10,
    color: '#E8EDF2',
    fontSize: 16,
    padding: '13px 14px',
    outline: 'none',
    marginBottom: 12,
  },
  button: (busy: boolean) => ({
    width: '100%',
    background: busy ? '#1E2A3A' : '#2F6BFF',
    border: 'none',
    borderRadius: 10,
    color: '#fff',
    fontSize: 16,
    fontWeight: 600,
    padding: '13px 14px',
    cursor: busy ? ('default' as const) : ('pointer' as const),
  }),
  link: {
    background: 'none',
    border: 'none',
    color: '#8A97A6',
    fontSize: 13,
    padding: '10px 0 0',
    cursor: 'pointer',
    textDecoration: 'underline',
  },
};

type Status = 'idle' | 'sending' | 'sent' | 'verifying' | 'error';

export default function LoginForm({ initialError }: { initialError?: string | null }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Status>(initialError ? 'error' : 'idle');
  const [message, setMessage] = useState(initialError ?? '');
  // Kept separately from `status` so the code screen can show an error without
  // collapsing back to the email form and losing what was typed.
  const [codeError, setCodeError] = useState('');

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setStatus('sending');
    setMessage('');

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });

    if (error) {
      setStatus('error');
      setMessage(error.message);
    } else {
      setStatus('sent');
    }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    const token = normalizeOtp(code);
    if (!isCompleteOtp(token)) {
      setCodeError(`That code looks too short — it should be at least ${OTP_MIN_LENGTH} digits.`);
      return;
    }
    setStatus('verifying');
    setCodeError('');

    const supabase = createClient();
    const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });

    if (error) {
      setStatus('sent');
      setCodeError(error.message);
      return;
    }
    // Full navigation, not a client route change: the session lives in cookies
    // the server has to read, and Server Components won't see it otherwise.
    window.location.assign('/leads');
  }

  function startOver() {
    setStatus('idle');
    setCode('');
    setCodeError('');
    setMessage('');
  }

  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: '#05080C',
        color: '#E8EDF2',
        padding: 24,
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div style={{ width: '100%', maxWidth: 360 }}>
        <h1 style={{ fontSize: 26, letterSpacing: 4, margin: '0 0 6px' }}>STURDY</h1>
        <p style={{ color: '#8A97A6', fontSize: 14, margin: '0 0 24px' }}>
          Sign in to sync your estimates across devices.
        </p>

        {status === 'sent' || status === 'verifying' ? (
          <form onSubmit={verifyCode}>
            <p style={{ color: '#7FD1A6', fontSize: 15, lineHeight: 1.5, margin: '0 0 16px' }}>
              We sent a sign-in code to <strong>{email}</strong>. Enter it below.
            </p>
            <input
              // inputMode + autoComplete let phones surface the code from the
              // notification instead of making anyone switch apps to read it.
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              value={code}
              onChange={(e) => setCode(normalizeOtp(e.target.value))}
              placeholder="Code from your email"
              maxLength={OTP_MAX_LENGTH}
              aria-label="Sign-in code from your email"
              style={{ ...S.input, fontSize: 22, letterSpacing: 6, textAlign: 'center' }}
            />
            <button type="submit" disabled={status === 'verifying'} style={S.button(status === 'verifying')}>
              {status === 'verifying' ? 'Checking…' : 'Sign in'}
            </button>
            {codeError && (
              <p style={{ color: '#F08A8A', fontSize: 13, marginTop: 12, lineHeight: 1.5 }}>{codeError}</p>
            )}
            <p style={{ color: '#5C6B7A', fontSize: 12, marginTop: 14, lineHeight: 1.5 }}>
              The same email also has a sign-in link. On a phone, the code is more reliable.
            </p>
            <button type="button" onClick={startOver} style={S.link}>
              Use a different email
            </button>
          </form>
        ) : (
          <form onSubmit={sendCode}>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@business.com"
              autoComplete="email"
              style={S.input}
            />
            <button type="submit" disabled={status === 'sending'} style={S.button(status === 'sending')}>
              {status === 'sending' ? 'Sending…' : 'Email me a sign-in code'}
            </button>
            {status === 'error' && (
              <p style={{ color: '#F08A8A', fontSize: 13, marginTop: 12, lineHeight: 1.5 }}>{message}</p>
            )}
          </form>
        )}
      </div>
    </main>
  );
}
