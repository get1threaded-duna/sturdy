import { describe, expect, it } from 'vitest';
import { definedFields, isAirtableConfigured } from '@/lib/airtable/client';

// The sync is optional and must be invisible when off. It is also one-way into
// a base the Builder edits by hand, which makes "what we DON'T write" the part
// worth testing.

describe('isAirtableConfigured — unset means off, never broken', () => {
  const key = process.env.AIRTABLE_API_KEY;
  const base = process.env.AIRTABLE_BASE_ID;
  const restore = () => {
    if (key === undefined) delete process.env.AIRTABLE_API_KEY;
    else process.env.AIRTABLE_API_KEY = key;
    if (base === undefined) delete process.env.AIRTABLE_BASE_ID;
    else process.env.AIRTABLE_BASE_ID = base;
  };

  it('is false with neither set', () => {
    delete process.env.AIRTABLE_API_KEY;
    delete process.env.AIRTABLE_BASE_ID;
    expect(isAirtableConfigured()).toBe(false);
    restore();
  });

  it('is false with only a key — a token without a base writes nowhere', () => {
    process.env.AIRTABLE_API_KEY = 'pat123';
    delete process.env.AIRTABLE_BASE_ID;
    expect(isAirtableConfigured()).toBe(false);
    restore();
  });

  it('is true with both', () => {
    process.env.AIRTABLE_API_KEY = 'pat123';
    process.env.AIRTABLE_BASE_ID = 'app123';
    expect(isAirtableConfigured()).toBe(true);
    restore();
  });
});

describe('definedFields — an empty value must never clear a cell', () => {
  // Airtable reads an explicit null as "erase this". The Builder adds what he
  // learns on the phone directly in Airtable; a lead with no phone number must
  // not wipe a number he typed there himself.
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty string', ''],
  ])('drops %s', (_label, value) => {
    expect(definedFields({ Phone: value })).toEqual({});
  });

  it('keeps a real value', () => {
    expect(definedFields({ Phone: '555-0100' })).toEqual({ Phone: '555-0100' });
  });

  it('keeps zero — a $0 estimate is a fact, not a blank', () => {
    expect(definedFields({ 'Est. Job Value': 0 })).toEqual({ 'Est. Job Value': 0 });
  });

  it('keeps false', () => {
    expect(definedFields({ 'Deposit Agreed?': false })).toEqual({ 'Deposit Agreed?': false });
  });

  it('drops only the empty keys, keeping the rest', () => {
    expect(definedFields({ Name: 'Colleen', Phone: null, Email: '' })).toEqual({ Name: 'Colleen' });
  });
});
