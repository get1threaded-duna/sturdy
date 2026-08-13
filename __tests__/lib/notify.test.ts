import { describe, expect, it } from 'vitest';
import { buildLeadEmail } from '@/lib/notify';

// The copy IS the feature here — this email is the entire reason a Builder finds
// out work arrived. Test the wording, not just that a string came back.

const base = {
  category: 'Leaking kitchen faucet',
  note: 'Drips constantly, worse in the morning.',
  clientName: 'Dana Whitfield',
  clientContact: 'dana@example.com',
  photoCount: 3,
  leadUrl: 'https://getsturdy.app/leads/abc-123',
};

describe('buildLeadEmail', () => {
  it('puts the job and the person in the subject, where a phone shows it', () => {
    expect(buildLeadEmail(base).subject).toBe('New lead: Leaking kitchen faucet — Dana Whitfield');
  });

  it('includes the note, contact, photo count, and a link to the lead', () => {
    const { text } = buildLeadEmail(base);
    expect(text).toContain('3 photos');
    expect(text).toContain('dana@example.com');
    expect(text).toContain('Drips constantly');
    expect(text).toContain('https://getsturdy.app/leads/abc-123');
  });

  it('singularizes one photo', () => {
    expect(buildLeadEmail({ ...base, photoCount: 1 }).text).toContain('1 photo.');
  });

  it('falls back to the contact when no name was given', () => {
    const { subject } = buildLeadEmail({ ...base, clientName: null });
    expect(subject).toBe('New lead: Leaking kitchen faucet — dana@example.com');
  });

  it('still reads sensibly when name, contact, category and note are all absent', () => {
    const { subject, text } = buildLeadEmail({
      category: null, note: null, clientName: null, clientContact: null,
      photoCount: 2, leadUrl: 'https://getsturdy.app/leads/x',
    });
    expect(subject).toBe('New lead: New job request — A homeowner');
    expect(text).toContain('A homeowner sent you 2 photos.');
  });

  it('escapes HTML so a note cannot inject markup into the Builder inbox', () => {
    const { html } = buildLeadEmail({ ...base, note: '<script>alert(1)</script>' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
