-- Stage 6 — invoices.
--
-- Sturdy can quote, send and take an acceptance, and then the money loop stops:
-- `grep -rn invoice supabase/migrations/` returned nothing before this file. The
-- Builder finishes the job in Sturdy and then writes the bill somewhere else.
--
-- AN INVOICE IS A SNAPSHOT, NOT A VIEW. The obvious shortcut is to render one
-- from the estimate it came from. That is wrong the first time a price changes:
-- an issued invoice is a document the customer holds a copy of, and it must not
-- move because somebody edited a price book afterwards. So the lines are COPIED
-- at issue time and never read back through the estimate.
--
-- TAX IS CARRIED, NOT CALCULATED. Not yet. No Worries works MD, DC and VA, and
-- those three treat contractor labour and materials differently — in Maryland a
-- contractor improving real property is the CONSUMER of the materials, pays tax
-- at purchase, and charges the customer none. 38 of the Builder's 40 invoices
-- carry no tax at all, which is consistent with exactly that. The two that do
-- are at 6.0% and 6.3%.
--
-- Guessing here has legal consequences for the Builder, not aesthetic ones. So
-- the columns exist, `taxable` is per LINE because that is the axis the three
-- jurisdictions differ on, everything defaults to zero, and nothing computes a
-- tax until the Builder says what the treatment is. An invoice with no tax is
-- the current, correct behaviour for 95% of this business's work.
--
-- Rates are BASIS POINTS. 6.3% is 630. A percent-as-integer cannot express it
-- and a float has no business anywhere near money.

alter table public.builders
  add column if not exists next_invoice_number integer not null default 1;

comment on column public.builders.next_invoice_number is
  'Next human-facing invoice number for this business. Per-builder: numbering is the Builder''s own sequence and must never be global. Allocate via next_invoice_number(), never by reading and incrementing in app code.';

create table if not exists public.invoices (
  id            uuid primary key default gen_random_uuid(),
  builder_id    uuid not null references public.builders(id) on delete cascade,

  -- Where it came from. All nullable and all `on delete set null`: an invoice
  -- outlives the lead, quote and job it was built from. Deleting a lead must
  -- never delete the record of money owed.
  job_id        uuid references public.jobs(id)     on delete set null,
  quote_id      uuid references public.quotes(id)   on delete set null,
  estimate_id   uuid references public.estimates(id) on delete set null,
  client_id     uuid references public.clients(id)  on delete set null,

  -- The number the customer sees. Unique per builder, not globally: two
  -- businesses both having an invoice #799 is correct and expected.
  number        integer not null,

  status        text not null default 'draft'
                  check (status in ('draft','sent','paid','void')),

  -- Customer name is COPIED, like the lines. The client row can be renamed or
  -- deleted; the invoice says who it was billed to on the day.
  customer_name text,

  -- The slug IS the credential, as with quotes: there is no login on a customer
  -- -facing page. 16 CSPRNG bytes in base64url. Null until the invoice is sent.
  public_slug   text unique,

  -- Money. Integer cents throughout, and all of it a SNAPSHOT.
  subtotal_cents    integer not null default 0 check (subtotal_cents >= 0),
  tax_rate_bps      integer not null default 0 check (tax_rate_bps >= 0),
  tax_cents         integer not null default 0 check (tax_cents >= 0),
  total_cents       integer not null default 0 check (total_cents >= 0),
  -- Deposits and part payments. 5 of the Builder's 40 invoices carry a prior
  -- payment, so this is not hypothetical even before Stripe deposits exist.
  amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),

  notes         text,
  issued_at     timestamptz,
  due_at        timestamptz,
  paid_at       timestamptz,
  voided_at     timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (builder_id, number)
);

create index if not exists invoices_builder_idx  on public.invoices (builder_id, created_at desc);
create index if not exists invoices_job_idx      on public.invoices (job_id)   where job_id is not null;
create index if not exists invoices_quote_idx    on public.invoices (quote_id) where quote_id is not null;

-- The billed lines, copied at issue time. Deliberately NOT a view over
-- line_items: see the snapshot note above.
create table if not exists public.invoice_line_items (
  id              uuid primary key default gen_random_uuid(),
  invoice_id      uuid not null references public.invoices(id) on delete cascade,
  builder_id      uuid not null references public.builders(id) on delete cascade,

  description     text not null,
  quantity        numeric(10,2) not null default 1,
  unit            text not null default 'job',
  unit_cost_cents integer not null default 0,
  category        text,

  -- Per LINE, because that is the axis MD/DC/VA differ on: labour and materials
  -- are not taxed alike. Defaults false — no tax unless something says so.
  taxable         boolean not null default false,

  position        integer not null default 0,
  created_at      timestamptz not null default now()
);

create index if not exists invoice_line_items_invoice_idx
  on public.invoice_line_items (invoice_id, position);

-- RLS on every table, deny by default, in the same migration as the table.
alter table public.invoices           enable row level security;
alter table public.invoice_line_items enable row level security;

drop policy if exists invoices_select_own on public.invoices;
create policy invoices_select_own on public.invoices
  for select using (builder_id = public.current_builder_id());
drop policy if exists invoices_insert_own on public.invoices;
create policy invoices_insert_own on public.invoices
  for insert with check (builder_id = public.current_builder_id());
drop policy if exists invoices_update_own on public.invoices;
create policy invoices_update_own on public.invoices
  for update using (builder_id = public.current_builder_id())
          with check (builder_id = public.current_builder_id());
-- No delete policy, deliberately. An invoice is voided, never removed: a
-- deletable invoice is a hole in the Builder's own books.

drop policy if exists invoice_lines_select_own on public.invoice_line_items;
create policy invoice_lines_select_own on public.invoice_line_items
  for select using (builder_id = public.current_builder_id());
drop policy if exists invoice_lines_insert_own on public.invoice_line_items;
create policy invoice_lines_insert_own on public.invoice_line_items
  for insert with check (builder_id = public.current_builder_id());
drop policy if exists invoice_lines_update_own on public.invoice_line_items;
create policy invoice_lines_update_own on public.invoice_line_items
  for update using (builder_id = public.current_builder_id())
          with check (builder_id = public.current_builder_id());
drop policy if exists invoice_lines_delete_own on public.invoice_line_items;
create policy invoice_lines_delete_own on public.invoice_line_items
  for delete using (builder_id = public.current_builder_id());

drop trigger if exists invoices_updated_at on public.invoices;
create trigger invoices_updated_at
  before update on public.invoices
  for each row execute function public.set_updated_at();

-- Allocate the next number for a builder, atomically.
--
-- Read-then-increment in app code races: two invoices created in the same
-- second both read 799, both write 799, and the unique constraint rejects the
-- second — losing the work rather than the number. A single UPDATE ... RETURNING
-- takes a row lock for the duration of the statement, so concurrent callers
-- serialise and each gets its own value.
--
-- SECURITY DEFINER with a pinned search_path, and it re-checks ownership itself
-- rather than trusting the caller: the function bypasses RLS, so the builder id
-- must be the caller's own.
create or replace function public.next_invoice_number(p_builder_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_number integer;
begin
  if p_builder_id is distinct from public.current_builder_id() then
    raise exception 'not your builder';
  end if;

  update public.builders
     set next_invoice_number = next_invoice_number + 1
   where id = p_builder_id
   returning next_invoice_number - 1 into v_number;

  if v_number is null then
    raise exception 'builder not found';
  end if;
  return v_number;
end;
$fn$;

revoke all on function public.next_invoice_number(uuid) from public, anon;
grant execute on function public.next_invoice_number(uuid) to authenticated;

comment on table public.invoices is
  'Stage 6. A SNAPSHOT of what was billed — lines are copied from the estimate at issue time, never read back through it, so an issued invoice cannot move when a price book changes. Tax is carried but not calculated: see 0017 for why.';
