import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Time-based one-time passwords (RFC 6238) for admin MFA. Standard 6 digits, 30-second step,
 * SHA-1 — what every authenticator app (Google Authenticator, 1Password, Authy, …) expects.
 * No dependency: base32 and the HMAC are a few lines of Node crypto.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // RFC 4648 base32
const STEP_SECONDS = 30;
const DIGITS = 6;

/** A new random base32 secret (default 20 bytes = 160 bits, the RFC 4226 recommendation). */
export function newTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET.charAt((value << (5 - bits)) & 31);
  return out;
}

export function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/=+$/, '').replace(/\s/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The 6-digit code for a Unix time in seconds (the current 30-second step). */
export function totpCodeAt(secret: string, unixSeconds: number): string {
  const counter = Math.floor(unixSeconds / STEP_SECONDS);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  // RFC 4226 dynamic truncation: the low nibble of the last byte picks a 4-byte window.
  const offset = hmac.readUInt8(hmac.length - 1) & 0x0f;
  const bin = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * True when `code` matches `secret` within ±`window` steps of `now` (default ±1, so a code is
 * accepted for roughly 90 seconds to tolerate clock drift). Constant-time compare.
 */
export function verifyTotp(secret: string, code: string, now: Date, window = 1): boolean {
  const cleaned = (code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;
  const unix = Math.floor(now.getTime() / 1000);
  const given = Buffer.from(cleaned);
  for (let w = -window; w <= window; w += 1) {
    const candidate = Buffer.from(totpCodeAt(secret, unix + w * STEP_SECONDS));
    if (candidate.length === given.length && timingSafeEqual(candidate, given)) return true;
  }
  return false;
}

/** An otpauth:// URI for an authenticator app to scan as a QR code. */
export function otpauthUri(secret: string, account: string, issuer = 'OpennJob Admin'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
