// Build 8: pure refund policy calculation (no I/O, no side effects).
//
// Policy tiers based on time remaining before event start:
//   - >= 7 days before start: 100% refund
//   - >= 2 days and < 7 days: 50% refund (floored to whole cents)
//   - > 0 and < 2 days:       0% refund (seats are still released)
//   - <= 0 (event started):   throws DomainError('EVENT_STARTED')
// Exact 7-day and 2-day boundaries belong to the better refund tier.

import { DomainError } from './errors.js';
import { requireWholeNumber } from './validation.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const FULL_REFUND_LEAD_MS = 7 * DAY_MS;
export const HALF_REFUND_LEAD_MS = 2 * DAY_MS;

function parseInstantMs(value, field) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DomainError('VALIDATION', `${field} must be a valid date`);
    return value;
  }
  if (value === undefined || value === null || typeof value === 'boolean') {
    throw new DomainError('VALIDATION', `${field} must be a valid date`);
  }
  const time = (value instanceof Date ? value : new Date(value)).getTime();
  if (Number.isNaN(time)) throw new DomainError('VALIDATION', `${field} must be a valid date`);
  return time;
}

export function describeRefund({ amountCents, startsAt, now }) {
  const total = requireWholeNumber(amountCents, 'amountCents', 0);
  const startMs = parseInstantMs(startsAt, 'startsAt');
  const nowMs = parseInstantMs(now, 'now');
  const remainingMs = startMs - nowMs;

  if (remainingMs <= 0) {
    throw new DomainError('EVENT_STARTED', 'Cannot cancel a booking after the event has started');
  }

  if (remainingMs >= FULL_REFUND_LEAD_MS) {
    return { amountCents: total, refundCents: total, refundPercent: 100 };
  }
  if (remainingMs >= HALF_REFUND_LEAD_MS) {
    return { amountCents: total, refundCents: Math.floor(total / 2), refundPercent: 50 };
  }
  return { amountCents: total, refundCents: 0, refundPercent: 0 };
}

export function calculateRefund({ amountCents, startsAt, now }) {
  return describeRefund({ amountCents, startsAt, now }).refundCents;
}
