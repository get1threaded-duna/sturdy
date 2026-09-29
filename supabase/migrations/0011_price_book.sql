-- The Builder's price book.
--
-- Every pricing error this product has made came from the same place: the model
-- inventing a price for work the Builder already knows the price of. A real
-- example — a warped shed door. The contractor's own invoices price rehanging
-- one at $150 and repairing a damaged frame at $325; the estimator quoted
-- $942.50, more than the largest invoice that business had ever sent.
--
-- The fix is not a better prompt. It is a lookup.
--
-- TWO KINDS OF ENTRY, because the Builder's own invoices contain two kinds of
-- price and treating them alike would over-fit badly:
--
--   'fixed'      A discrete, repeatable task with a price that travels between
--                customers. "Install a light fixture, $75." The estimator COPIES
--                these, and the copy is enforced in code — see applyPriceBook.
--
--   'comparable' A real job whose price was sized to that job. "Paint a walk-in
--                closet and ceiling, $300" was priced for that closet; painting
--                scales with area. "Interior drywall punchlist, $575" was mostly
--                nail holes, priced generously BECAUSE it was a punchlist. These
--                are shown to the model as anchors to reason from, never copied.
--
-- That second category carries the rule a model would never guess: a punchlist
-- of small repairs prices ABOVE the sum of its parts, not below. Many small jobs
-- in one visit means setup, moving around a house, and drying time between each.
--
-- RLS keys on builder_id via current_builder_id(), like every other table here.
-- A price book is the most commercially sensitive thing a contractor owns.

-- Written to be RE-RUNNABLE. These are applied by hand in the Supabase SQL
-- editor, and a run that fails partway (a dropped connection, a statement the
-- editor split badly) leaves the table created and the policies missing. Plain
-- `create table` then fails with 42P07 and there is no way forward except
-- picking the file apart by hand. Every statement below is safe to run twice.
create table if not exists public.builder_tasks (
  id           uuid primary key default gen_random_uuid(),
  builder_id   uuid not null references public.builders(id) on delete cascade,

  name         text not null,
  -- What the task includes, in the Builder's own words. This is what the model
  -- matches against, and what a customer reads on the quote.
  description  text,
  kind         text not null default 'fixed'
                 check (kind in ('fixed', 'comparable')),
  price_cents  integer not null check (price_cents >= 0),
  unit         text not null default 'job',
  -- Trade grouping: doors, drywall, painting, mounting, electrical, exterior...
  category     text,

  -- For comparables: why this job cost what it did, so the model can judge
  -- whether the job in front of it is bigger or smaller.
  scope_note   text,

  source       text not null default 'manual'
                 check (source in ('manual', 'invoice_import', 'accepted_quote')),
  source_ref   text,                    -- invoice number, quote id
  -- Prices imported from older invoices may predate a rate rise. Surfaced in the
  -- UI so a Builder can confirm rather than quietly quoting last year's price.
  confidence   text not null default 'confirmed'
                 check (confidence in ('confirmed', 'needs_review')),

  times_used   integer not null default 0,
  last_used_at timestamptz,
  active       boolean not null default true,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists builder_tasks_builder_idx on public.builder_tasks (builder_id) where active;
-- One entry per task name per builder: re-importing an invoice must update the
-- price rather than stack a second row the estimator could pick either of.
create unique index if not exists builder_tasks_name_idx
  on public.builder_tasks (builder_id, lower(name));

alter table public.builder_tasks enable row level security;

drop policy if exists builder_tasks_select_own on public.builder_tasks;
create policy builder_tasks_select_own on public.builder_tasks
  for select using (builder_id = public.current_builder_id());
drop policy if exists builder_tasks_insert_own on public.builder_tasks;
create policy builder_tasks_insert_own on public.builder_tasks
  for insert with check (builder_id = public.current_builder_id());
drop policy if exists builder_tasks_update_own on public.builder_tasks;
create policy builder_tasks_update_own on public.builder_tasks
  for update using (builder_id = public.current_builder_id())
          with check (builder_id = public.current_builder_id());
drop policy if exists builder_tasks_delete_own on public.builder_tasks;
create policy builder_tasks_delete_own on public.builder_tasks
  for delete using (builder_id = public.current_builder_id());

drop trigger if exists builder_tasks_updated_at on public.builder_tasks;
create trigger builder_tasks_updated_at
  before update on public.builder_tasks
  for each row execute function public.set_updated_at();
