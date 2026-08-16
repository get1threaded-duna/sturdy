import { describe, expect, it } from 'vitest';
import {
  MAX_BYTES_PER_PHOTO,
  MAX_PHOTOS,
  clean,
  decodeDataUrl,
  decodePhotos,
} from '@/lib/leads/create';

// These run on untrusted input from anonymous intake, where there is no session
// and the service role bypasses RLS — so this validation is the only thing
// standing between a stranger's POST body and the database.

const jpeg = (bytes = 8) =>
  `data:image/jpeg;base64,${Buffer.alloc(bytes, 1).toString('base64')}`;

describe('clean', () => {
  it('trims and truncates', () => {
    expect(clean('  hello  ', 80)).toBe('hello');
    expect(clean('abcdef', 3)).toBe('abc');
  });

  it('returns empty for non-strings rather than throwing', () => {
    for (const value of [null, undefined, 42, {}, []]) {
      expect(clean(value, 10)).toBe('');
    }
  });
});

describe('decodeDataUrl', () => {
  it.each(['jpeg', 'jpg', 'png', 'webp'])('accepts image/%s', (type) => {
    const url = `data:image/${type};base64,${Buffer.from('x').toString('base64')}`;
    expect(decodeDataUrl(url)).toBeInstanceOf(Buffer);
  });

  it('rejects a non-image data URL', () => {
    expect(decodeDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
  });

  it('rejects an svg data URL, which can carry script', () => {
    expect(decodeDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
  });

  it('rejects a bare URL', () => {
    expect(decodeDataUrl('https://example.com/photo.jpg')).toBeNull();
  });
});

describe('decodePhotos', () => {
  it('decodes a valid set', () => {
    const result = decodePhotos([{ kind: 'wide', dataUrl: jpeg() }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.photos).toHaveLength(1);
      expect(result.photos[0].kind).toBe('wide');
    }
  });

  it('defaults an unrecognized kind to context rather than trusting it', () => {
    const result = decodePhotos([{ kind: '../../etc/passwd', dataUrl: jpeg() }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.photos[0].kind).toBe('context');
  });

  it('requires at least one photo', () => {
    const result = decodePhotos([]);
    expect(result).toMatchObject({ ok: false, status: 400 });
  });

  it('treats a non-array as no photos', () => {
    expect(decodePhotos('nope')).toMatchObject({ ok: false, status: 400 });
  });

  it(`rejects more than ${MAX_PHOTOS}`, () => {
    const many = Array.from({ length: MAX_PHOTOS + 1 }, () => ({ dataUrl: jpeg() }));
    expect(decodePhotos(many)).toMatchObject({ ok: false, status: 400 });
  });

  it('rejects an oversized photo', () => {
    const big = [{ dataUrl: jpeg(MAX_BYTES_PER_PHOTO + 1) }];
    expect(decodePhotos(big)).toMatchObject({ ok: false, status: 400 });
  });

  it('rejects the whole batch when one photo is bad, rather than dropping it', () => {
    const result = decodePhotos([{ dataUrl: jpeg() }, { dataUrl: 'not-a-data-url' }]);
    expect(result.ok).toBe(false);
  });
});
