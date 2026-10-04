-- 0021_estimate_deposits.sql
--
-- Deposit terms are part of the quote, not a transient UI calculation.
-- Snapshot them on the estimate so changing policy later cannot rewrite what
-- an existing customer was shown or signed.

alter table public.builders
  add column if not exists deposit_threshold_cents integer not null default 50000
    check (deposit_threshold_cents >= 0),
  add column if not exists deposit_percent numeric(5,2) not null default 50
    check (deposit_percent >= 0 and deposit_percent <= 100);

alter table public.leads
  add column if not exists requires_multiple_visits boolean not null default false;

alter table public.estimates
  add column if not exists requires_multiple_visits boolean not null default false,
  add column if not exists deposit_threshold_cents integer not null default 50000
    check (deposit_threshold_cents >= 0),
  add column if not exists deposit_percent numeric(5,2) not null default 50
    check (deposit_percent >= 0 and deposit_percent <= 100),
  add column if not exists deposit_amount_cents integer not null default 0
    check (deposit_amount_cents >= 0);

comment on column public.estimates.deposit_amount_cents is
  'Deposit required before scheduling, snapshotted when this draft was priced. Zero means no deposit.';
comment on column public.estimates.requires_multiple_visits is
  'Builder scheduling judgment snapshotted with the estimate; multi-visit work requires a deposit regardless of total.';

-- Public quote field list stays explicit. Deposit terms are customer-facing;
-- internal scope_notes, task_ref, true material cost, and rate-sheet reasoning
-- remain private.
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
      'project_summary',          e.project_summary,
      'notes',                    e.notes,
      'markup_pct',               e.markup_pct,
      'customer_name',            e.customer_name,
      'issued_at',                e.issued_at,
      'requires_multiple_visits', e.requires_multiple_visits,
      'deposit_threshold_cents',  e.deposit_threshold_cents,
      'deposit_percent',          e.deposit_percent,
      'deposit_amount_cents',     e.deposit_amount_cents
    ),
    'line_items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'description',       li.description,
          'quantity',          li.quantity,
          'unit',              li.unit,
          'unit_cost_cents',   li.unit_cost_cents,
          'cost_cents',        li.cost_cents,
          'at_customer_price', li.at_customer_price,
          'category',          li.category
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
