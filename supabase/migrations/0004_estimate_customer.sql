-- 0004_estimate_customer.sql
-- Two nullable columns so historical estimates import faithfully:
--   customer_name — whose job it was (the single most useful identifier)
--   issued_at     — the original document date (created_at is import time)
--
-- Both nullable, so this is non-breaking: the live app ignores them until wired,
-- and the importer populates them for historical rows.

alter table public.estimates
  add column customer_name text,
  add column issued_at date;
