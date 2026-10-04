export type DepositPolicy = {
  threshold: number;
  percentage: number;
};

export type DepositPolicyCents = {
  thresholdCents: number;
  percentage: number;
};

export type DepositResult = {
  required: boolean;
  amount: number;
  threshold: number;
  percentage: number;
};

export type DepositResultCents = {
  required: boolean;
  amountCents: number;
  thresholdCents: number;
  percentage: number;
};

export const DEFAULT_DEPOSIT_POLICY: DepositPolicy = {
  threshold: 500,
  percentage: 50,
};

export const DEFAULT_DEPOSIT_POLICY_CENTS: DepositPolicyCents = {
  thresholdCents: 50_000,
  percentage: 50,
};

const finiteNonNegative = (value: number, fallback: number) =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

const finitePercentage = (value: number, fallback: number) => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
};

/**
 * Deposit policy in integer cents for persisted estimates and public quotes.
 *
 * A deposit is required when the final customer total is strictly over the
 * configured threshold OR the work needs more than one visit. Keeping this
 * path in cents means the database snapshot and every UI surface agree exactly.
 */
export const calculateDepositCents = (
  totalCents: number,
  requiresMultipleVisits: boolean,
  policy: DepositPolicyCents = DEFAULT_DEPOSIT_POLICY_CENTS
): DepositResultCents => {
  const thresholdCents = Math.round(
    finiteNonNegative(policy.thresholdCents, DEFAULT_DEPOSIT_POLICY_CENTS.thresholdCents)
  );
  const percentage = finitePercentage(
    policy.percentage,
    DEFAULT_DEPOSIT_POLICY_CENTS.percentage
  );
  const normalizedTotal = Math.max(
    0,
    Math.round(Number.isFinite(totalCents) ? totalCents : 0)
  );
  const required = normalizedTotal > thresholdCents || requiresMultipleVisits;
  const amountCents = required ? Math.round(normalizedTotal * (percentage / 100)) : 0;

  return { required, amountCents, thresholdCents, percentage };
};

/**
 * Dollar wrapper retained for the legacy local/PDF bridge on the homepage.
 */
export const calculateDeposit = (
  total: number,
  requiresMultipleVisits: boolean,
  policy: DepositPolicy = DEFAULT_DEPOSIT_POLICY
): DepositResult => {
  const threshold = finiteNonNegative(policy.threshold, DEFAULT_DEPOSIT_POLICY.threshold);
  const cents = calculateDepositCents(
    Math.round((Number.isFinite(total) ? total : 0) * 100),
    requiresMultipleVisits,
    { thresholdCents: Math.round(threshold * 100), percentage: policy.percentage }
  );

  return {
    required: cents.required,
    amount: cents.amountCents / 100,
    threshold: cents.thresholdCents / 100,
    percentage: cents.percentage,
  };
};
