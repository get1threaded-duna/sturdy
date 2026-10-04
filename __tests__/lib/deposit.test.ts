import { describe, expect, it } from 'vitest';
import {
  calculateDeposit,
  calculateDepositCents,
  DEFAULT_DEPOSIT_POLICY,
} from '@/lib/deposit';

describe('calculateDeposit', () => {
  it('requires a deposit when the estimate is over the threshold', () => {
    expect(calculateDeposit(910, false)).toEqual({
      required: true,
      amount: 455,
      threshold: 500,
      percentage: 50,
    });
  });

  it('requires a deposit for a multi-visit job below the threshold', () => {
    expect(calculateDeposit(475, true).amount).toBe(237.5);
    expect(calculateDeposit(260, true).required).toBe(true);
  });

  it('does not require a deposit for a single-visit job at or below the threshold', () => {
    expect(calculateDeposit(325, false).required).toBe(false);
    expect(calculateDeposit(500, false).required).toBe(false);
  });

  it('uses configured policy values', () => {
    const result = calculateDeposit(700, false, { threshold: 750, percentage: 40 });
    expect(result.required).toBe(false);

    const triggered = calculateDeposit(800, false, { threshold: 750, percentage: 40 });
    expect(triggered.amount).toBe(320);
  });

  it('rounds to cents deterministically', () => {
    expect(calculateDeposit(333.33, true).amount).toBe(166.67);
  });

  it('uses the exact same rule in integer cents for persisted quotes', () => {
    expect(calculateDepositCents(91_000, false)).toMatchObject({
      required: true,
      amountCents: 45_500,
      thresholdCents: 50_000,
      percentage: 50,
    });
    expect(calculateDepositCents(50_000, false).required).toBe(false);
    expect(calculateDepositCents(47_500, true).amountCents).toBe(23_750);
  });

  it('falls back safely for invalid policy values', () => {
    expect(calculateDeposit(600, false, { threshold: Number.NaN, percentage: Number.NaN }))
      .toEqual({
        required: true,
        amount: 300,
        ...DEFAULT_DEPOSIT_POLICY,
      });
  });
});
