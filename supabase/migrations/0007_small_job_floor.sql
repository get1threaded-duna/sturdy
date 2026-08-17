-- A single service call minimum prices small work wrong.
--
-- $145 is the right floor for rolling a truck to a real job, but it is not what
-- a contractor charges to hang one TV on a bracket already in the wall. Applied
-- flat, the minimum turned a $97 estimate into $150 for an hour's work — and
-- the Builder said plainly they would charge $125.
--
-- So the floor becomes two floors, chosen by the size of the job:
--   small_job_min_cents   applies when labour is at or under the threshold
--   service_call_min_cents applies to everything larger
--
-- Materials sit outside both. Parts are billed at cost on top of whichever
-- floor applies; a minimum exists to cover a tradesperson's time, and inflating
-- it with cable clips would be charging twice for the same trip.
--
-- Nullable: a Builder who hasn't set a small-job floor keeps the single
-- service call minimum, exactly as before.

alter table public.builders
  add column small_job_min_cents   integer,
  add column small_job_max_hours   numeric(4,2);

comment on column public.builders.small_job_min_cents is
  'Minimum total (before materials) for jobs at or under small_job_max_hours of labour. Null = use service_call_min_cents for every job.';

comment on column public.builders.small_job_max_hours is
  'Labour-hour threshold under which small_job_min_cents applies instead of service_call_min_cents.';
