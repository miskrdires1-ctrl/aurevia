import { decryptSecret, encryptSecret, randomToken, safeEqual, sha256Hex } from './crypto';

const KEY = Buffer.alloc(32, 7).toString('base64');

describe('crypto helpers', () => {
  it('generates unique url-safe random tokens', () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{64}$/);
  });

  it('hashes deterministically and compares safely', () => {
    expect(sha256Hex('abc')).toBe(sha256Hex('abc'));
    expect(sha256Hex('abc')).not.toBe(sha256Hex('abd'));
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('encrypts and decrypts secrets with AES-256-GCM', () => {
    const payload = encryptSecret('telebirr-app-key-super-secret', KEY);
    expect(payload).toMatch(/^v1\./);
    expect(payload).not.toContain('telebirr');
    expect(decryptSecret(payload, KEY)).toBe('telebirr-app-key-super-secret');
  });

  it('uses a fresh IV so identical plaintexts produce different ciphertexts', () => {
    expect(encryptSecret('same', KEY)).not.toBe(encryptSecret('same', KEY));
  });

  it('rejects tampered ciphertexts and wrong keys', () => {
    const payload = encryptSecret('secret', KEY);
    const parts = payload.split('.');
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(() => decryptSecret(parts.join('.'), KEY)).toThrow();
    const otherKey = Buffer.alloc(32, 9).toString('base64');
    expect(() => decryptSecret(payload, otherKey)).toThrow();
    expect(() => encryptSecret('x', Buffer.alloc(16, 1).toString('base64'))).toThrow();
  });
});
