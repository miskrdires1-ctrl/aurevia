import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Cryptographically strong URL-safe random token (default 48 bytes = 64 base64url chars). */
export function randomToken(bytes = 48): string {
  return randomBytes(bytes).toString('base64url');
}

export function uuidLike(): string {
  return randomUUIDFromCrypto();
}

import { randomUUID as randomUUIDFromCrypto } from 'node:crypto';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function encryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('APP_ENCRYPTION_KEY must decode to exactly 32 bytes');
  return key;
}

/** AES-256-GCM encryption for provider credentials at rest. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSecret(plaintext: string, base64Key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(base64Key), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join('.');
}

export function decryptSecret(payload: string, base64Key: string): string {
  const [version, ivB64, tagB64, encB64] = payload.split('.');
  if (version !== 'v1' || !ivB64 || !tagB64 || !encB64) throw new Error('Unsupported ciphertext format');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(base64Key), Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encB64, 'base64url')), decipher.final()]).toString('utf8');
}
