// Build 8: a controllable clock so time-sensitive rules (refund windows, unpaid
// booking holds, waitlist offer deadlines, and token expiry) can be tested
// deterministically without sleeping in tests.

import { DomainError } from '../domain/errors.js';

function toEpochMs(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DomainError('VALIDATION', 'Clock time must be finite');
    return Math.trunc(value);
  }
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (Number.isNaN(ms)) throw new DomainError('VALIDATION', 'Clock time must be a valid date');
  return ms;
}

// Wraps either a clock object, a Date.now-style () => number function, or a
// () => Date function into a uniform clock interface.
export function normalizeClock(clockOrNow = Date.now) {
  if (clockOrNow && typeof clockOrNow === 'object' && typeof clockOrNow.nowMs === 'function') {
    return clockOrNow;
  }
  const readFn = typeof clockOrNow === 'function' ? clockOrNow : Date.now;
  return {
    nowMs() {
      return toEpochMs(readFn());
    },
    nowDate() {
      return new Date(this.nowMs());
    },
    nowIso() {
      return new Date(this.nowMs()).toISOString();
    },
  };
}

export const systemClock = normalizeClock(Date.now);

export function createTestClock(initialTime = '2026-12-01T12:00:00.000Z') {
  let currentMs = toEpochMs(initialTime);

  return {
    nowMs() {
      return currentMs;
    },
    nowDate() {
      return new Date(currentMs);
    },
    nowIso() {
      return new Date(currentMs).toISOString();
    },
    set(nextTime) {
      currentMs = toEpochMs(nextTime);
      return currentMs;
    },
    advanceMs(deltaMs) {
      if (!Number.isFinite(deltaMs)) throw new DomainError('VALIDATION', 'deltaMs must be finite');
      currentMs += Math.trunc(deltaMs);
      return currentMs;
    },
    advanceSeconds(seconds) {
      return this.advanceMs(seconds * 1000);
    },
    advanceMinutes(minutes) {
      return this.advanceMs(minutes * 60 * 1000);
    },
    advanceHours(hours) {
      return this.advanceMs(hours * 60 * 60 * 1000);
    },
    advanceDays(days) {
      return this.advanceMs(days * 24 * 60 * 60 * 1000);
    },
  };
}
