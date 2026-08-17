-- Stage 4 — the public quote page.
--
-- A homeowner opens sturdy.app/p/<builder>/j/<slug> with no account and no
-- session. RLS on every portal table keys on current_builder_id(), which is
-- null for an anonymous visitor, so they can read nothing — correctly.
--
-- The intake page solves this with the service role. That is defensible there
-- (it writes a lead nobody can read back), but a quote page is different: it
-- returns money, a customer's name, and a Builder's terms to anyone with a URL.
-- A SECURITY DEFINER function is the tighter tool — it returns EXACTLY the
-- columns a quote page needs and nothing else, and the shape is enforced by the
-- database rather than by remembering to project carefully in TypeScript.
--
-- Security notes:
--   * search_path is pinned, or a caller could shadow `public` and have the
--     definer's rights execute their own function.
--   * The slug is the credential, so it must be unguessable — see lib/quotes.ts.
--   * Only quotes that have actually been sent are visible. A draft is not a
--     quote yet, and an expired one stops resolving.
--   * Nothing here exposes billing, Stripe, or rate-card columns.

create or replace function public.get_public_quote(
  p_builder_slug text,
  p_quote_slug   text
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'quote', jsonb_build_object(
      'id',           q.id,
      'status',       q.status,
      'expires_at',   q.expires_at,
      'accepted_at',  q.accepted_at
    ),
    'builder', jsonb_build_object(
      'business_name', b.business_name,
      'logo_url',      b.logo_url,
      'brand_tokens',  b.brand_tokens
    ),
    'estimate', jsonb_build_object(
      'project_summary', e.project_summary,
      'notes',           e.notes,
      'markup_pct',      e.markup_pct,
      'customer_name',   e.customer_name,
      'issued_at',       e.issued_at
    ),
    'line_items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'description',      li.description,
          'quantity',         li.quantity,
          'unit',             li.unit,
          'unit_cost_cents',  li.unit_cost_cents,
          'category',         li.category
        )
        order by li.position
      )
      from public.line_items li
      where li.estimate_id = e.id
    ), '[]'::jsonb)
  )
  from public.quotes q
  join public.builders  b on b.id = q.builder_id
  join public.estimates e on e.id = q.estimate_id
  where b.slug = p_builder_slug
    and q.public_slug = p_quote_slug
    and q.status in ('sent', 'viewed', 'accepted')
    and (q.expires_at is null or q.expires_at > now());
$$;

-- Stage 4: "Viewed 3 times, not accepted" is a follow-up trigger, so the count
-- has to be real. Separate from the read so a page render is not a write, and
-- so a failed count can never block the homeowner seeing their quote.
create or replace function public.record_quote_view(
  p_builder_slug text,
  p_quote_slug   text
)
returns void
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  update public.quotes q
  set viewed_count = q.viewed_count + 1,
      -- 'sent' becomes 'viewed'; an accepted quote must not regress.
      status = case when q.status = 'sent' then 'viewed' else q.status end
  from public.builders b
  where b.id = q.builder_id
    and b.slug = p_builder_slug
    and q.public_slug = p_quote_slug
    and q.status in ('sent', 'viewed');
$$;

-- Anonymous visitors are the entire point of these two.
grant execute on function public.get_public_quote(text, text) to anon, authenticated;
grant execute on function public.record_quote_view(text, text) to anon, authenticated;
