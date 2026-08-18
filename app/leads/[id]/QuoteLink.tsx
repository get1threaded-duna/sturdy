'use client';

import { useEffect, useState } from 'react';

/**
 * The customer's link, available again after the send.
 *
 * A Builder who sent a quote last week and wants to nudge shouldn't have to
 * scroll back through their own text messages to find the URL. Built on the
 * client because the origin depends on where this is being viewed from —
 * preview, production, or a phone on the local network.
 */
export function QuoteLink({ builderSlug, quoteSlug }: { builderSlug: string; quoteSlug: string }) {
  const path = `/p/${encodeURIComponent(builderSlug)}/j/${encodeURIComponent(quoteSlug)}`;
  const [url, setUrl] = useState(path);
  const [copied, setCopied] = useState(false);

  useEffect(() => setUrl(`${window.location.origin}${path}`), [path]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard permission can be refused; the link is right there to select.
    }
  }

  return (
    <div>
      <p style={{ fontSize: 12, color: '#8899AA', margin: '0 0 8px', wordBreak: 'break-all', lineHeight: 1.5 }}>
        {url}
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          onClick={copy}
          style={{
            background: 'none', color: '#8899AA', border: '1px solid #1E2530',
            borderRadius: 7, padding: '7px 11px', fontSize: 11, fontWeight: 700,
            letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer',
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a
          href={path}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            color: '#8899AA', border: '1px solid #1E2530', borderRadius: 7,
            padding: '7px 11px', fontSize: 11, fontWeight: 700, letterSpacing: 1,
            textTransform: 'uppercase', textDecoration: 'none',
          }}
        >
          Preview
        </a>
      </div>
    </div>
  );
}
