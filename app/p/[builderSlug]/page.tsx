// Client Portal — Stage 1 intake (branded, magic-link-gated). PLACEHOLDER.
// Reserves the seam from build-conventions: app/p/[builderSlug]/.
// Phase 1 builds the real guided flow here (category → guided photos → note → contact),
// writing into the leads / lead_photos tables from 0005_portal.sql.
//
// NOTE (Next 16): dynamic-route `params` is async — await it. See AGENTS.md.
export default async function PortalIntakePage({
  params,
}: {
  params: Promise<{ builderSlug: string }>;
}) {
  const { builderSlug } = await params;

  return (
    <main style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <h1>Client intake — {builderSlug}</h1>
      <p>Portal Stage 1 placeholder. Guided photo intake ships in Phase 1.</p>
    </main>
  );
}
