-- Rate-limit anonymous intake by origin, not just by contact details.
--
-- The existing cap is 5 leads per hour per CLIENT record, and the check only
-- runs when an existing client matched on email or phone (lib/leads/create.ts).
-- A submitter who varies the email each time creates a new client every
-- submission and never meets the limit at all.
--
-- That is not a theoretical hole. `/p/<slug>` is public and unauthenticated by
-- design — login friction kills intake conversion — and every accepted lead
-- writes photos to storage and then spends an Anthropic vision call on them.
-- The cost of abuse lands on the Builder, in money and in an inbox they can no
-- longer read.
--
-- `intake_ip` gives the limiter something the submitter does not choose.
--
-- WHY THE RAW ADDRESS, and not a hash. An unsalted hash of an IPv4 address is
-- reversible by brute force — the whole space is four billion values — so it
-- would buy privacy in appearance only. A salted hash would mean a new secret
-- to deploy and rotate, and would make the one thing this is for, recognising
-- a persistent abuser, harder than it needs to be. The row already holds the
-- submitter's name, email and phone: the address is the least sensitive thing
-- on it.
--
-- inet, not text: Postgres validates the value, stores it compactly, and
-- handles IPv6 without anyone reasoning about string formats.
--
-- Nullable on purpose. A proxy that strips the header must not fail a real
-- homeowner's submission — the lead is worth more than the limit. Leads with
-- no address simply do not participate in the IP cap.
--
-- RETENTION. This is only needed for the one-hour window. Nothing prunes it
-- yet; a periodic `update leads set intake_ip = null where created_at <
-- now() - interval '30 days'` belongs with the first scheduled job this
-- project gains.

alter table public.leads
  add column if not exists intake_ip inet;

-- Supports exactly the limiter's query: this address, this builder, last hour.
-- Partial, because the Builder-created path never sets the column and there is
-- no reason to index those rows.
create index if not exists leads_intake_ip_idx
  on public.leads (intake_ip, builder_id, created_at desc)
  where intake_ip is not null;

comment on column public.leads.intake_ip is
  'Origin address of an anonymous /p/<slug> submission, for rate limiting. Null for Builder-created leads and when no address could be determined. Never shown to the Builder.';
