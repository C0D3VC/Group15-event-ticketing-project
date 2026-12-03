// Build 9: sign and verify QR ticket tokens with HMAC-SHA256 from node:crypto.
//
// Security rules:
//   - Payload holds ONLY the booking reference and issued-at timestamp (`iat`),
//     never personal data (no name, email, or user id).
//   - Signature is verified in constant time with `timingSafeEqual`.
//   - Uses a dedicated secret (`TICKET_SECRET`) with no hardcoded default, and
//     refuses to share the same secret as `AUTH_SECRET`.

import { createHmac, timingSafeEqual } from 'node:crypto';

const VERSION_PREFIX = 'tkt1';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const computeHmac = (input, secret) => createHmac('sha256', secret).update(input).digest();

export function assertTicketSecret(secret, authSecret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new TypeError('The ticket signing secret must be a string of at least 16 characters');
  }
  if (typeof authSecret === 'string' && secret === authSecret) {
    throw new TypeError('TICKET_SECRET must be different from AUTH_SECRET');
  }
}

export function signTicketToken(reference, secret, { now = Date.now, authSecret } = {}) {
  assertTicketSecret(secret, authSecret);
  if (typeof reference !== 'string' || reference.trim() === '') {
    throw new TypeError('Booking reference is required to sign a ticket token');
  }

  const nowMs = typeof now === 'function' ? now() : now;
  const iat = Math.floor((nowMs instanceof Date ? nowMs.getTime() : Number(nowMs)) / 1000);
  const payload = encode({ ref: reference.trim().toUpperCase(), iat });
  const signingInput = `${VERSION_PREFIX}.${payload}`;
  const signature = computeHmac(signingInput, secret).toString('base64url');
  return `${signingInput}.${signature}`;
}

// Returns `{ reference, issuedAt }` when valid, or `null` for any forged,
// edited, malformed, or wrong-secret token.
export function verifyTicketToken(token, secret, { authSecret } = {}) {
  assertTicketSecret(secret, authSecret);
  if (typeof token !== 'string') return null;

  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [prefix, payloadPart, signaturePart] = parts;
  if (prefix !== VERSION_PREFIX || !payloadPart || !signaturePart) return null;

  try {
    const expected = computeHmac(`${prefix}.${payloadPart}`, secret);
    const actual = Buffer.from(signaturePart, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const keys = Object.keys(parsed).sort();
    if (keys.length !== 2 || keys[0] !== 'iat' || keys[1] !== 'ref') return null;
    if (typeof parsed.ref !== 'string' || !/^[A-Z2-9]{4,32}$/.test(parsed.ref)) return null;
    if (!Number.isInteger(parsed.iat) || parsed.iat < 0) return null;

    return { reference: parsed.ref, issuedAt: parsed.iat };
  } catch {
    return null;
  }
}
