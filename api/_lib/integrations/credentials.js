import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { notConfigured } from '../http.js';

// Credential security (TASK 05.17):
// - Recoverable secrets (webhook signing secrets, connector tokens) are
//   AES-256-GCM encrypted at rest. The key comes from
//   INTEGRATION_ENCRYPTION_KEY (base64 or hex, 32 bytes) — operator-managed
//   server env only, never committed, never sent to the frontend.
// - Non-recoverable credentials (REST API keys) are SHA-256 hashed only.
// - Legacy plaintext webhook secrets (pre-Phase-05 rows) are still readable
//   via decryptSecretOrLegacy so existing endpoints keep working until an
//   operator rotates them (rotation re-encrypts); new writes are always
//   encrypted, and registration fails closed when no key is configured.

const PREFIX = 'v1';

export function encryptionKey(env = process.env) {
  const raw = env.INTEGRATION_ENCRYPTION_KEY || '';
  if (!raw) return null;
  let buf = null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) buf = Buffer.from(raw, 'hex');
  else { try { buf = Buffer.from(raw, 'base64'); } catch { return null; } }
  return buf && buf.length === 32 ? buf : null;
}

export function isEncryptionConfigured(env = process.env) {
  return Boolean(encryptionKey(env));
}

export function encryptSecret(plaintext, env = process.env) {
  const key = encryptionKey(env);
  if (!key) throw notConfigured('integration encryption (set INTEGRATION_ENCRYPTION_KEY to 32 random bytes, base64 or hex)');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptSecret(blob, env = process.env) {
  const key = encryptionKey(env);
  if (!key) throw notConfigured('integration encryption (set INTEGRATION_ENCRYPTION_KEY)');
  const parts = String(blob || '').split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) throw new Error('unrecognized encrypted secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
}

/** Decrypts a v1 blob, or returns the stored value unchanged when it is a
 * legacy plaintext secret (pre-Phase-05 webhook rows). New code paths must
 * never write plaintext; this exists only for the rotation migration. */
export function decryptSecretOrLegacy(stored, env = process.env) {
  if (!stored) return null;
  if (String(stored).startsWith(`${PREFIX}:`)) return decryptSecret(stored, env);
  return String(stored);
}

export const isEncryptedSecret = (stored) => String(stored || '').startsWith(`${PREFIX}:`);

/** Hash a non-recoverable credential (API keys) at rest. */
export function hashCredential(raw) {
  return createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

export function generateApiKey() {
  return `rw_live_${randomBytes(24).toString('hex')}`;
}

export function generateWebhookSecret() {
  return randomBytes(32).toString('hex');
}

/** Constant-time string equality (length-safe). */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function sha256Hex(input) {
  return createHash('sha256').update(typeof input === 'string' ? input : JSON.stringify(input)).digest('hex');
}
