-- Tiered materials markup.
--
-- A contractor does not mark up a $12 box of anchors the way they mark up a
-- $2,400 furnace: 15% on the anchors is invisible, 15% on the furnace is $360 a
-- customer can price-check from the driveway. The rate falls as the item rises.
--
-- Stored as BRACKETS, not tiers. Picking one rate by band inverts at every
-- boundary ($99 at 15% costs more than $101 at 12%), so each slice of an item's
-- cost is marked at its own rate the way tax brackets work. See
-- lib/pricing/materials.ts for the arithmetic and the reasoning.
--
-- Bands live in jsonb rather than columns so the ladder can be retuned without
-- a migration per change. lib/pricing/materials.ts falls back to the default
-- ladder if a row is ever malformed — a bad rate card should not stop a Builder
-- from quoting.

alter table public.builders
  add column if not exists materials_markup_bands jsonb not null default
    '[{"upToCents": 10000, "pct": 15},
      {"upToCents": 50000, "pct": 12},
      {"upToCents": null,  "pct": 10}]'::jsonb;

comment on column public.builders.materials_markup_bands is
  'Bracketed materials markup, keyed on UNIT cost (not line total): each slice of an item''s cost is marked at its own rate. Ascending, with exactly one open-ended band last. default_markup_pct remains the LABOUR margin.';

comment on column public.builders.default_markup_pct is
  'Labour margin only. Materials carry the tiered markup in materials_markup_bands, applied at draft time.';

-- unit_cost_cents on a materials line is what the CUSTOMER pays; cost_cents is
-- what the Builder paid. Keeping both is what lets the app show real margin
-- instead of asking the Builder to remember which number is which.
--
-- Nullable on purpose: its presence is also the marker that an estimate was
-- priced under the tiered scheme. Estimates drafted before this migration keep
-- the old whole-subtotal markup, so their totals do not move — one of them is
-- hash-pinned to a signed acceptance, and repricing a signed contract is
-- exactly what that hash exists to prevent.
alter table public.line_items
  add column if not exists cost_cents integer;

comment on column public.line_items.cost_cents is
  'True cost before markup, for materials priced under the tiered scheme. NULL on labour and on pre-0010 estimates, which are totalled the legacy way.';

-- The quote page has to know which markup scheme an estimate was priced under,
-- so the RPC now returns cost_cents. Without it the page falls back to the
-- legacy whole-subtotal markup and charges the tiered materials markup twice —
-- the customer would see a number the Builder never quoted.
--
-- Still nothing sensitive: cost_cents is the Builder's own cost, so it is
-- selected for the total arithmetic and never rendered on the page.

create or replace function public.get_public_quote(
  p_builder_slug text,
  p_quote_slug   text
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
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
          'cost_cents',       li.cost_cents,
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
$fn$;
