-- Which lines are already at the customer's price.
--
-- Until now the labour margin was applied to every non-materials line at total
-- time, because every non-materials line was hours x cost rate. The price book
-- broke that assumption and nothing told the total.
--
-- A real draft: the book priced "Exterior Storage Door Repair" at $150 — the
-- Builder's own invoice number, what a customer actually paid. The total then
-- applied 30% labour margin on top, rounded the $195 up toward the next $25
-- increment, and landed on $203.00 with a $6.15 "Rounded to the nearest booking
-- increment" line attached. Three things wrong at once: a paid price marked up
-- a second time, a rounding line that did not land on an increment, and a total
-- the Builder would have had to explain to their own customer.
--
-- `at_customer_price` is the marker that a line's unit_cost_cents is FINAL —
-- no margin, no further arithmetic. It is set for two kinds of line:
--
--   * a line priced from the Builder's price book (task_ref names the entry)
--   * the floor / rounding adjustment, which is computed FROM the total and so
--     must not then be fed back through the markup that produced it
--
-- Materials already had this property and signalled it with `cost_cents`, which
-- stays as it is: pre-0010 estimates are read by that marker and one of them is
-- hash-pinned to a signed acceptance. This column is additive and defaults to
-- false, so every existing row keeps the total it was accepted at.
--
-- `task_ref` was computed at draft time and thrown away at the INSERT. Storing
-- it is what lets the quote page and the PDF see that a line came from the book
-- rather than from an hourly guess, and it is the audit trail for which of the
-- Builder's own prices a quote was actually built from.

alter table public.line_items
  add column if not exists at_customer_price boolean not null default false;

alter table public.line_items
  add column if not exists task_ref text;

comment on column public.line_items.at_customer_price is
  'unit_cost_cents is the final customer price — the labour margin must NOT be applied to it. Set for price-book lines and for floor/rounding adjustments.';
comment on column public.line_items.task_ref is
  'Name of the builder_tasks entry this line was priced from, when the book set the price.';

-- The public quote page computes its own total from these lines, so it has to
-- see the marker too. Without it a homeowner is shown the marked-up number and
-- the Builder is shown the honest one — the exact drift lib/pricing/total.ts
-- exists to prevent.
--
-- at_customer_price is not sensitive: it says how a price was arrived at, not
-- what the work cost the Builder. task_ref is deliberately NOT returned — the
-- names in a price book are the Builder's commercial knowledge and no customer
-- needs them to read a quote.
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
