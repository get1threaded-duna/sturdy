/**
 * Which model prices a job.
 *
 * Its own module so both estimate routes can share it without the legacy `/`
 * route pulling in the whole Stage 3 pipeline — the admin client, the price
 * book, the rate-card maths — none of which it uses.
 *
 * One place to change is the point: a model id hardcoded in a route sat there
 * until the API stopped accepting it, and the failure surfaced to the Builder
 * as "Sturdy hit a busy moment".
 */
export const ESTIMATE_MODEL = process.env.ANTHROPIC_ESTIMATE_MODEL || 'claude-sonnet-5';
