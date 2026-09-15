-- Why the estimator left work out.
--
-- The pricing is now correct: a task from the Builder's book is billed at the
-- price a customer paid for it, untouched. What remains wrong is SCOPE.
--
-- Invoice #798 bills one shed door as two tasks — "Exterior Storage Door"
-- $175 and "Exterior Door Prep & Paint" $175, $350 together. Every draft of
-- that job has priced the rehang and stopped. A prompt instruction to cover
-- the whole job did not change it, which is the expected outcome: an omission
-- costs the model nothing, because nothing in the output has to acknowledge it.
--
-- So the output now has to acknowledge it. The model must either price a task
-- or name it and say why not, and this column is where those reasons land.
-- Omission stops being free and starts being a sentence the Builder reads.
--
-- BUILDER-ONLY. `notes` goes to the homeowner on the quote page; this does
-- not. It is the contractor's own reasoning about work they chose not to
-- quote, and a customer reading "considered replacing the frame, $325" would
-- take it as a price. get_public_quote selects an explicit field list and this
-- column is deliberately absent from it — see 0012 for that function.
--
-- Nullable with no default: existing estimates have no record of what was
-- considered, and inventing an empty string would imply nothing was.

alter table public.estimates
  add column if not exists scope_notes text;

comment on column public.estimates.scope_notes is
  'Builder-only. Price-book tasks the estimator considered and excluded, with reasons. NEVER returned by get_public_quote.';
