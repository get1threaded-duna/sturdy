import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Scroll-Journey Concepts — A/B',
  description: 'Two scroll-driven extreme-macro landing pages: Genesis and Circuitry.',
}

const cards = [
  {
    href: '/genesis',
    tag: 'CONCEPT #10 · FORGE',
    title: 'Genesis',
    line: 'A silicon wafer, revealed. Dive through transistor canyons to a chip on a fingertip.',
    accent: '#78eed6',
    bg: 'radial-gradient(120% 120% at 50% 20%, #0b1622 0%, #03040a 70%)',
  },
  {
    href: '/circuitry',
    tag: 'CONCEPT #2 · AXON',
    title: 'Circuitry',
    line: 'Keycap dunes to the gold contact arc, then out along the traces to the whole board.',
    accent: '#f5b95f',
    bg: 'radial-gradient(120% 120% at 50% 20%, #201509 0%, #0a0908 70%)',
  },
]

export default function Showcase() {
  return (
    <main
      style={{
        minHeight: '100vh', background: '#05060a', color: '#eef3fa',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        padding: '80px 24px', fontFamily: "'Barlow', sans-serif",
      }}
    >
      <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 12, letterSpacing: 5, color: '#8ba0b8', marginBottom: 10 }}>
        SCROLL-DRIVEN · EXTREME-MACRO · 8&nbsp;SECONDS
      </div>
      <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(40px,7vw,80px)', letterSpacing: 1, margin: '0 0 8px' }}>
        Two journeys, one scroll.
      </h1>
      <p style={{ color: '#93a2b6', margin: '0 0 48px', fontSize: 16 }}>Pick a concept to run the full journey.</p>

      <div
        style={{
          display: 'grid', gap: 24, width: '100%', maxWidth: 980,
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
        }}
      >
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            style={{
              display: 'block', textDecoration: 'none', color: 'inherit',
              border: `1px solid ${c.accent}33`, borderRadius: 16, padding: 32,
              background: c.bg, minHeight: 260,
            }}
          >
            <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 3, color: c.accent, marginBottom: 20 }}>
              {c.tag}
            </div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 56, letterSpacing: 1, lineHeight: 1 }}>
              {c.title}
            </div>
            <p style={{ color: '#aeb9c8', fontSize: 15, lineHeight: 1.55, margin: '16px 0 28px' }}>{c.line}</p>
            <span style={{ fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 1, color: c.accent }}>
              Run the journey →
            </span>
          </Link>
        ))}
      </div>
    </main>
  )
}
