-- Read one invoice for an anonymous visitor.
--
-- Same shape and the same reasoning as get_public_quote (0008, widened in
-- 0012): the customer-facing page holds NO elevated credential. It calls this
-- with the anon key, and the database decides what a public invoice may show.
-- No future edit to a route file can widen that by accident.
--
-- WHAT A DRAFT MUST NOT DO IS EXIST. Only 'sent' and 'paid' are returned, and
-- only with a slug. An invoice is created as a draft the Builder reviews, and a
-- draft becoming readable because someone guessed a URL would put a number in
-- front of a customer that the Builder had not agreed to send — the same
-- liability the quote path is built to prevent.
--
-- No expiry, deliberately, unlike quotes. A quote goes stale because a price
-- stops being offered; a bill does not stop being owed, and a customer must be
-- able to open it months later to pay it or to check what they paid.
--
-- UNLIKE THE QUOTE PAGE, PER-LINE AMOUNTS ARE RETURNED. A quote sells a job and
-- shows one number; an invoice is a document someone checks, files and may hand
-- to an accountant, and #798 itemises every line. There is nothing sensitive in
-- them: invoice_line_items holds no cost, only what was billed.

create or replace function public.get_public_invoice(
  p_builder_slug  text,
  p_invoice_slug  text
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'invoice', jsonb_build_object(
      'number',            i.number,
      'status',            i.status,
      'customer_name',     i.customer_name,
      'issued_at',         i.issued_at,
      'due_at',            i.due_at,
      'paid_at',           i.paid_at,
      'notes',             i.notes,
      'subtotal_cents',    i.subtotal_cents,
      'tax_rate_bps',      i.tax_rate_bps,
      'tax_cents',         i.tax_cents,
      'total_cents',       i.total_cents,
      'amount_paid_cents', i.amount_paid_cents
    ),
    'builder', jsonb_build_object(
      'business_name', b.business_name,
      'logo_url',      b.logo_url,
      'brand_tokens',  b.brand_tokens
    ),
    'line_items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'description',     li.description,
          'quantity',        li.quantity,
          'unit',            li.unit,
          'unit_cost_cents', li.unit_cost_cents,
          'taxable',         li.taxable
        )
        order by li.position
      )
      from public.invoice_line_items li
      where li.invoice_id = i.id
    ), '[]'::jsonb)
  )
  from public.invoices i
  join public.builders b on b.id = i.builder_id
  where b.slug = p_builder_slug
    and i.public_slug = p_invoice_slug
    and i.status in ('sent', 'paid');
$fn$;

-- anon is the point: the page is opened by someone with no account. The grant
-- is on this function only, and the function returns exactly the fields above.
revoke all on function public.get_public_invoice(text, text) from public;
grant execute on function public.get_public_invoice(text, text) to anon, authenticated;
