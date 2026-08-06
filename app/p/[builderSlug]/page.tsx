// Client Portal — Stage 1 intake (branded, magic-link-gated). PLACEHOLDER.
// This route reserves the seam from build-conventions: app/p/[builderSlug]/.
// Phase 1 builds the real guided flow here (category → guided photos → note → contact).
//
// NOTE (Next 16.2.7): dynamic-route `params` is a Promise — await it. Verify against
// node_modules/next/dist/docs once dependencies are installed (see AGENTS.md).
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
