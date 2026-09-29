-- Remember which Airtable row each lead and invoice became.
--
-- The Builder runs his business out of an Airtable base — Lead Intake feeds a
-- GO/NO-GO formula and a daily touch list; Invoices tracks what is owed. Sturdy
-- is the system of record, Airtable is the dashboard he already works from, and
-- until now nothing connected them: every lead taken through /p/<slug> had to
-- be retyped.
--
-- WITHOUT THIS COLUMN A SYNC CAN ONLY CREATE. Re-syncing a lead whose status
-- changed would append a second row rather than update the first, and a lead
-- list with duplicates is worse than one that is merely out of date — the
-- Builder calls the same person twice and the GO/NO-GO count is wrong.
--
-- Nullable, and stays null when the sync is off or has failed. That is the
-- normal state for every row written before today, and for every row if
-- AIRTABLE_API_KEY is unset.
--
-- No RLS changes: both tables already scope on builder_id. Nothing here is
-- shown to a customer.

alter table public.leads
  add column if not exists airtable_record_id text;

alter table public.invoices
  add column if not exists airtable_record_id text;

comment on column public.leads.airtable_record_id is
  'Row id in the Airtable Lead Intake table, if synced. Null means never synced — the sync then creates rather than updates.';
comment on column public.invoices.airtable_record_id is
  'Row id in the Airtable Invoices table, if synced. Null means never synced.';
