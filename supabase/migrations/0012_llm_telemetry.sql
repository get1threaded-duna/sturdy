-- Per-call LLM cost telemetry.
--
-- One row per model call, written fire-and-forget by the telemetry sink
-- (see the ai-cost-toolkit telemetry module: supabaseSink -> this table).
-- The point of the table is a single query: group by route, sort by cost
-- desc, fix the top row, re-measure. Everything here exists to serve that.
--
-- GLOBAL, not builder-scoped. This is operational cost data, not customer
-- data, so it deliberately has NO builder_id and does NOT key on
-- current_builder_id() like every other table in this schema. tenant_id is
-- kept as a free-form label the sink may set, but it is not an RLS key.
--
-- RLS is still ON, deny-by-default per the engineering rules, with NO
-- policies: anon and authenticated get nothing. Only the service role (used
-- by the server-side sink, which bypasses RLS) writes and reads these rows.
-- Telemetry must never touch a user session's credentials or fail a request.
--
-- MONEY IS NOT INTEGER CENTS HERE. The rest of this schema stores money as
-- integer cents, but a single model call routinely costs a small fraction of
-- a cent (the sink emits USD to 6 decimals). Rounding to cents would collapse
-- almost every row to zero. Costs are therefore stored as numeric(14,6) USD.
-- This is the one intentional exception to the integer-cents rule.

create table public.llm_calls (
  id                  uuid primary key default gen_random_uuid(),
  ts                  timestamptz not null default now(),

  -- Logical call site, e.g. "support-chat" or "estimate-agent:tool-loop".
  -- This is the column you group by.
  route               text not null,
  model_id            text not null,
  tier                text not null,

  -- A semantic cache hit that skipped the model call entirely.
  semantic_cache_hit  boolean not null default false,
  -- Turn index within an agentic loop, if applicable.
  step                integer,

  latency_ms          integer not null,

  -- Token usage. Non-negative counts.
  input_tokens        integer not null default 0 check (input_tokens >= 0),
  output_tokens       integer not null default 0 check (output_tokens >= 0),
  cache_write_tokens  integer not null default 0 check (cache_write_tokens >= 0),
  cache_read_tokens   integer not null default 0 check (cache_read_tokens >= 0),

  -- Prompt-cache read fraction, 0..1.
  cache_hit_rate      numeric(5, 4) not null default 0
                        check (cache_hit_rate >= 0 and cache_hit_rate <= 1),

  -- USD to the micro-dollar. See header: intentional non-cents exception.
  cost_usd            numeric(14, 6) not null check (cost_usd >= 0),
  -- What the call would have cost with no caching, for savings math.
  baseline_usd        numeric(14, 6) not null check (baseline_usd >= 0),

  -- Optional free-form tenant label. NOT an RLS key (see header).
  tenant_id           text
);

-- The one query this table is for: cost by route over a time window.
create index llm_calls_route_ts_idx on public.llm_calls (route, ts desc);
create index llm_calls_ts_idx on public.llm_calls (ts desc);

-- Deny-by-default. RLS on, no policies: anon/authenticated see nothing,
-- only the service role (bypasses RLS) reads and writes.
alter table public.llm_calls enable row level security;
