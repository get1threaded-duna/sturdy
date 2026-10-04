export type DepositPolicy = {
  threshold: number;
  percentage: number;
};

export type DepositResult = {
  required: boolean;
  amount: number;
  threshold: number;
  percentage: number;
};

export const DEFAULT_DEPOSIT_POLICY: DepositPolicy = {
  threshold: 500,
  percentage: 50,
};

const finiteNonNegative = (value: number, fallback: number) =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

const finitePercentage = (value: number, fallback: number) => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
};

/**
 * Deposit policy for estimates.
 *
 * A deposit is required when the final customer total is over the configured
 * threshold OR the work needs more than one visit. Money is converted to cents
 * before the percentage is applied so the result is stable to the cent.
 */
export const calculateDeposit = (
  total: number,
  requiresMultipleVisits: boolean,
  policy: DepositPolicy = DEFAULT_DEPOSIT_POLICY
): DepositResult => {
  const threshold = finiteNonNegative(policy.threshold, DEFAULT_DEPOSIT_POLICY.threshold);
  const percentage = finitePercentage(policy.percentage, DEFAULT_DEPOSIT_POLICY.percentage);
  const totalCents = Math.max(0, Math.round((Number.isFinite(total) ? total : 0) * 100));
  const thresholdCents = Math.round(threshold * 100);
  const required = totalCents > thresholdCents || requiresMultipleVisits;
  const amountCents = required ? Math.round(totalCents * (percentage / 100)) : 0;

  return {
    required,
    amount: amountCents / 100,
    threshold,
    percentage,
  };
};
