import { describe, expect, it } from 'vitest';
import {
  RATE_CARD_DEFAULTS,
  buildRateCardPayload,
  parseRateCard,
} from '@/lib/rate-card';

describe('parseRateCard', () => {
  it('returns null when nothing is saved or JSON is corrupted', () => {
    expect(parseRateCard(null)).toBeNull();
    expect(parseRateCard('')).toBeNull();
    expect(parseRateCard('{oops')).toBeNull();
    expect(parseRateCard('"a string"')).toBeNull();
    expect(parseRateCard('null')).toBeNull();
  });

  it('merges a card saved before newer fields existed over the defaults', () => {
    const old = parseRateCard(JSON.stringify({ businessName: 'Acme Repair', standardRate: '95' }))!;
    expect(old.businessName).toBe('Acme Repair');
    expect(old.standardRate).toBe('95');
    // fields the old card never had keep their defaults
    expect(old.defaultMarkup).toBe('30');
    expect(old.roundTo).toBe('25');
    expect(old.depositThreshold).toBe('500');
    expect(old.depositPercent).toBe('50');
    expect(old.outputFormat).toBe('scope_grouped');
    expect(old.town).toBe('');
    expect(old.license).toBe('');
  });

  it('lets saved values override the defaults', () => {
    const card = parseRateCard(JSON.stringify({ defaultMarkup: '45', outputFormat: 'itemized' }))!;
    expect(card.defaultMarkup).toBe('45');
    expect(card.outputFormat).toBe('itemized');
  });
});

describe('buildRateCardPayload', () => {
  it('omits every unset field, keeping only the output format', () => {
    expect(buildRateCardPayload(RATE_CARD_DEFAULTS)).toEqual({
      businessName: undefined,
      zip: undefined,
      standardRate: undefined,
      specialtyRate: undefined,
      serviceCallMin: undefined,
      defaultMarkup: 30, // default markup is real pricing policy and must reach the API
      depositThreshold: 500,
      depositPercent: 50,
      roundTo: 25, // default '25' is a real value the API should see
      outputFormat: 'scope_grouped',
    });
  });

  it('converts numeric strings to numbers and passes names/zip through', () => {
    const payload = buildRateCardPayload({
      ...RATE_CARD_DEFAULTS,
      businessName: 'Acme Repair',
      zip: '22405',
      standardRate: '95',
      specialtyRate: '140.5',
      serviceCallMin: '150',
      defaultMarkup: '35',
      depositThreshold: '750',
      depositPercent: '40',
      roundTo: '10',
      outputFormat: 'itemized',
    });
    expect(payload).toEqual({
      businessName: 'Acme Repair',
      zip: '22405',
      standardRate: 95,
      specialtyRate: 140.5,
      serviceCallMin: 150,
      defaultMarkup: 35,
      depositThreshold: 750,
      depositPercent: 40,
      roundTo: 10,
      outputFormat: 'itemized',
    });
  });

  it('treats empty strings as unset', () => {
    const payload = buildRateCardPayload({ ...RATE_CARD_DEFAULTS, roundTo: '' });
    expect(payload.roundTo).toBeUndefined();
  });
});
