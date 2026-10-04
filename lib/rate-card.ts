// The rate card as it lives in the settings form and localStorage — all
// strings, parsed to numbers only when sent to the estimate API.
export type RateCardForm = {
  businessName: string;
  phone: string;
  email: string;
  zip: string;
  standardRate: string;
  specialtyRate: string;
  serviceCallMin: string;
  defaultMarkup: string;
  depositThreshold: string;
  depositPercent: string;
  roundTo: string;
  outputFormat: string;
  logo: string;
  logoRatio: string;
  town: string;
  license: string;
};

export const RATE_CARD_DEFAULTS: RateCardForm = {
  businessName: '', phone: '', email: '', zip: '', standardRate: '', specialtyRate: '',
  serviceCallMin: '', defaultMarkup: '30', depositThreshold: '500', depositPercent: '50',
  roundTo: '25', outputFormat: 'scope_grouped',
  logo: '', logoRatio: '', town: '', license: '',
};

// Merge over defaults so cards saved before a field existed don't drop it
export const parseRateCard = (raw: string | null): RateCardForm | null => {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (!r || typeof r !== 'object') return null;
    return { ...RATE_CARD_DEFAULTS, ...r };
  } catch {
    return null;
  }
};

// What the Quick Estimate bridge receives — empty form fields become
// undefined so the prompt only mentions rates the contractor actually set.
export type RateCardPayload = {
  businessName?: string;
  zip?: string;
  standardRate?: number;
  specialtyRate?: number;
  serviceCallMin?: number;
  defaultMarkup?: number;
  depositThreshold?: number;
  depositPercent?: number;
  roundTo?: number;
  outputFormat: string;
};

export const buildRateCardPayload = (rc: RateCardForm): RateCardPayload => ({
  businessName: rc.businessName || undefined,
  zip: rc.zip || undefined,
  standardRate: rc.standardRate ? Number(rc.standardRate) : undefined,
  specialtyRate: rc.specialtyRate ? Number(rc.specialtyRate) : undefined,
  serviceCallMin: rc.serviceCallMin ? Number(rc.serviceCallMin) : undefined,
  defaultMarkup: rc.defaultMarkup ? Number(rc.defaultMarkup) : undefined,
  depositThreshold: rc.depositThreshold ? Number(rc.depositThreshold) : undefined,
  depositPercent: rc.depositPercent ? Number(rc.depositPercent) : undefined,
  roundTo: rc.roundTo ? Number(rc.roundTo) : undefined,
  outputFormat: rc.outputFormat,
});
