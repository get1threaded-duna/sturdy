import { describe, expect, it } from 'vitest';
import { pdfFilename } from '@/lib/deliver-pdf';

// The filename is what a Builder scrolls past in their phone's files a week
// later, and what a customer sees attached to a text.

describe('pdfFilename', () => {
  it('names the document, the date, and the customer', () => {
    expect(pdfFilename('estimate', 'Dana Whitfield')).toMatch(
      /^Estimate-\d{4}-\d{2}-\d{2}-Dana-Whitfield\.pdf$/
    );
  });

  it('distinguishes an invoice from an estimate', () => {
    expect(pdfFilename('invoice', 'Dana')).toMatch(/^Invoice-/);
  });

  it('still produces a usable name with no customer', () => {
    expect(pdfFilename('estimate', '')).toMatch(/^Estimate-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(pdfFilename('estimate', '   ')).toMatch(/^Estimate-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  it('strips characters that break filenames across platforms', () => {
    const name = pdfFilename('estimate', 'O\'Brien & Sons / "The Best" #1');
    expect(name).not.toMatch(/["'&/#]/);
    expect(name).toMatch(/^[A-Za-z0-9.-]+$/);
  });

  it('cannot be used to escape a directory', () => {
    expect(pdfFilename('estimate', '../../etc/passwd')).not.toContain('..');
    expect(pdfFilename('estimate', '../../etc/passwd')).not.toContain('/');
  });

  it('never leaves a trailing separator when the name is all punctuation', () => {
    expect(pdfFilename('estimate', '!!!')).toMatch(/^Estimate-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  it('caps a very long customer name', () => {
    const name = pdfFilename('estimate', 'A'.repeat(200));
    expect(name.length).toBeLessThan(80);
  });
});
