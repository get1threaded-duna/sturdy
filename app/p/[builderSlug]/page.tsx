import { notFound } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/admin';
import IntakeForm from './IntakeForm';

// Client Portal — Stage 1 intake. Public, white-labeled per Builder.
// The homeowner is ANONYMOUS here: no login to send photos (login friction kills
// intake conversion). Magic-link auth appears later, at quote view/acceptance.
//
// Why the service-role client for this read: RLS on `builders` only permits
// `id = current_builder_id()`, so an anonymous visitor cannot select the row.
// This is a server component, and we project ONLY the public branding columns
// (slug, business_name, logo_url, brand_tokens) — never billing or Stripe fields.
//
// Next 16: dynamic-route `params` is async.

export const dynamic = 'force-dynamic';

type Builder = {
  id: string;
  business_name: string;
  logo_url: string | null;
  brand_tokens: Record<string, unknown> | null;
};

export default async function PortalIntakePage({
  params,
}: {
  params: Promise<{ builderSlug: string }>;
}) {
  const { builderSlug } = await params;

  // Supabase not configured (e.g. preview without env) — fail soft, not with a 500.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return (
      <main className="portal-shell">
        <p className="portal-note">This intake page isn&apos;t available right now.</p>
      </main>
    );
  }

  const supabase = createAdminClient();
  const { data } = await supabase
    .from('builders')
    .select('id, business_name, logo_url, brand_tokens')
    .eq('slug', builderSlug)
    .maybeSingle();

  if (!data) notFound();
  const builder = data as Builder;

  const accent =
    (builder.brand_tokens && typeof builder.brand_tokens.accent === 'string'
      ? (builder.brand_tokens.accent as string)
      : null) ?? undefined;

  return (
    <IntakeForm
      builderSlug={builderSlug}
      businessName={builder.business_name}
      logoUrl={builder.logo_url}
      accent={accent}
    />
  );
}
