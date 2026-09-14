/**
 * What counts as an hourly line.
 *
 * Shared because two different rules turn on it and they must agree. The floor
 * uses it to decide whether a job is small enough for the small-job minimum;
 * the price book uses it to decide whether a line may out-bill a fixed task
 * price. If those two disagreed about what "hourly" means, a job could take the
 * small-job floor while its lines were treated as lump sums, or the reverse.
 *
 * The distinction matters most in the price book. A line priced by the hour is
 * a real duration estimate and may legitimately exceed a flat task price on a
 * big job. A line the model priced as a lump sum is a GUESS at a number, and a
 * guess must never beat a price a customer has already paid — that is the drift
 * the price book exists to stop.
 */
export const HOUR_UNITS = new Set(['hr', 'hrs', 'hour', 'hours']);

export const isHourlyUnit = (unit: string): boolean =>
  HOUR_UNITS.has(unit.trim().toLowerCase());
