import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCurrentBuilder } from '@/lib/subscription';
import { getLead } from '@/lib/leads';
import { AnalyzeLeadButton } from './AnalyzeLeadButton';

// Lead detail — the full intake in one card: photos, category, note, contact.
// This is also the surface Stage 2's analysis and Stage 3's draft estimate will
// render into, which is why the analysis block already has a home below.
//
// Next 16: dynamic-route `params` is async.

export const dynamic = 'force-dynamic';

const C = {
  bg: '#080A0D', surf: '#111620', border: '#1E2530',
  blue: '#4A90D9', orange: '#C05621', text: '#EEF0F0', muted: '#8899AA', faint: '#3A4A58',
};

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const builder = await getCurrentBuilder();
  if (!builder) redirect('/login');

  const { id } = await params;
  const lead = await getLead(id);
  if (!lead) notFound(); // missing, or RLS says it isn't this Builder's

  return (
    <main style={{ background: C.bg, color: C.text, minHeight: '100vh', fontFamily: "'Barlow', system-ui, sans-serif" }}>
      <header style={{ borderBottom: `1px solid ${C.border}`, padding: '14px 20px' }}>
        <div style={{ maxWidth: 640, margin: '0 auto' }}>
          <Link href="/leads" style={{ color: C.faint, fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', textDecoration: 'none' }}>
            ← All leads
          </Link>
        </div>
      </header>

      <div style={{ maxWidth: 640, margin: '0 auto', padding: 20 }}>
        <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>{lead.category || 'Uncategorized'}</h1>
        <p style={{ fontSize: 12, color: C.faint, margin: '0 0 20px' }}>
          {new Date(lead.created_at).toLocaleString()} · {lead.status.replace('_', ' ')}
        </p>

        {/* Photos */}
        {lead.photos.length > 0 && (
          <section style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
              Photos
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
              {lead.photos.map(p => (
                <figure key={p.id} style={{ margin: 0 }}>
                  {p.signedUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.signedUrl}
                      alt={p.kind || 'Job photo'}
                      style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 10, border: `1px solid ${C.border}`, display: 'block' }}
                    />
                  ) : (
                    <div style={{ width: '100%', aspectRatio: '1', borderRadius: 10, border: `1px solid ${C.border}`, background: C.surf, display: 'grid', placeItems: 'center', fontSize: 11, color: C.faint }}>
                      unavailable
                    </div>
                  )}
                  <figcaption style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: C.faint, marginTop: 4 }}>
                    {p.kind || 'photo'}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        {/* Customer note */}
        {lead.note && (
          <section style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
              What they said
            </h2>
            <div style={{ background: C.surf, borderLeft: `2px solid ${C.orange}`, borderRadius: '0 10px 10px 0', padding: '12px 14px' }}>
              <p style={{ fontSize: 14, color: C.muted, margin: 0, lineHeight: 1.6 }}>{lead.note}</p>
            </div>
          </section>
        )}

        {/* Contact */}
        <section style={{ marginBottom: 20 }}>
          <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
            Contact
          </h2>
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, fontSize: 14, lineHeight: 1.8 }}>
            <div>{lead.client?.name || <span style={{ color: C.faint }}>No name given</span>}</div>
            {lead.client?.email && (
              <a href={`mailto:${lead.client.email}`} style={{ color: C.blue, textDecoration: 'none', display: 'block' }}>
                {lead.client.email}
              </a>
            )}
            {lead.client?.phone && (
              <a href={`tel:${lead.client.phone}`} style={{ color: C.blue, textDecoration: 'none', display: 'block' }}>
                {lead.client.phone}
              </a>
            )}
          </div>
        </section>

        {/* Analysis — populated by Stage 2 */}
        <section>
          <h2 style={{ fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', color: C.blue, margin: '0 0 10px' }}>
            Sturdy&apos;s read
          </h2>
          <div style={{ background: C.surf, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
            {lead.analysis ? (
              <>
                <p style={{ fontSize: 14, color: C.text, margin: '0 0 8px', lineHeight: 1.6 }}>{lead.analysis.summary}</p>
                {lead.analysis.structured_json?.observed_conditions?.length ? (
                  <AnalysisList title="Visible" items={lead.analysis.structured_json.observed_conditions} />
                ) : null}
                {lead.analysis.structured_json?.likely_scope?.length ? (
                  <AnalysisList title="Likely scope" items={lead.analysis.structured_json.likely_scope} />
                ) : null}
                {lead.analysis.structured_json?.unknowns?.length ? (
                  <AnalysisList title="Confirm on site" items={lead.analysis.structured_json.unknowns} warning />
                ) : null}
                {lead.analysis.structured_json?.safety_concerns?.length ? (
                  <AnalysisList title="Safety flags" items={lead.analysis.structured_json.safety_concerns} warning />
                ) : null}
                {lead.analysis.confidence !== null && (
                  <div style={{ fontSize: 11, color: C.faint, marginTop: 12 }}>
                    Confidence {Math.round(lead.analysis.confidence * 100)}%
                    {lead.analysis.structured_json?.recommended_next_step === 'site_visit' && (
                      <span style={{ color: '#D9A24A' }}> · Site visit recommended</span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p style={{ fontSize: 13, color: C.faint, margin: 0, lineHeight: 1.6 }}>
                No read yet. New intake is analyzed automatically, or start it here.
              </p>
            )}
            {lead.status !== 'analyzing' && (
              <AnalyzeLeadButton leadId={lead.id} hasAnalysis={Boolean(lead.analysis)} />
            )}
            {lead.status === 'analyzing' && (
              <p style={{ fontSize: 11, color: C.blue, margin: '10px 0 0' }}>Reading photos now…</p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

function AnalysisList({ title, items, warning = false }: { title: string; items: string[]; warning?: boolean }) {
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: warning ? '#D9A24A' : C.faint }}>
        {title}
      </div>
      <ul style={{ color: C.muted, fontSize: 12, lineHeight: 1.55, margin: '5px 0 0', paddingLeft: 18 }}>
        {items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}
      </ul>
    </div>
  );
}
