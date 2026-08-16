'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';

/**
 * Magic-link login for Builders. Email only, no passwords (matches the auth
 * model in build-conventions.md). On submit Supabase emails a link that lands
 * on /auth/callback, which establishes the session.
 */
export default function LoginForm({ initialError }: { initialError?: string | null }) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>(
    initialError ? 'error' : 'idle'
  );
  const [message, setMessage] = useState(initialError ?? '');

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setStatus('sending');
    setMessage('');

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });

    if (error) {
      setStatus('error');
      setMessage(error.message);
    } else {
      setStatus('sent');
    }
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

        {status === 'sent' ? (
          <p style={{ color: '#7FD1A6', fontSize: 15, lineHeight: 1.5 }}>
            Check your email — we sent a sign-in link to <strong>{email}</strong>.
          </p>
        ) : (
          <form onSubmit={sendLink}>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@business.com"
              autoComplete="email"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#0D1520',
                border: '1px solid #1E2A3A',
                borderRadius: 10,
                color: '#E8EDF2',
                fontSize: 16,
                padding: '13px 14px',
                outline: 'none',
                marginBottom: 12,
              }}
            />
            <button
              type="submit"
              disabled={status === 'sending'}
              style={{
                width: '100%',
                background: status === 'sending' ? '#1E2A3A' : '#2F6BFF',
                border: 'none',
                borderRadius: 10,
                color: '#fff',
                fontSize: 16,
                fontWeight: 600,
                padding: '13px 14px',
                cursor: status === 'sending' ? 'default' : 'pointer',
              }}
            >
              {status === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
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
