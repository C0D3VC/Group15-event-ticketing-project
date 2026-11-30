// Build 9: in-memory sliding-window per-IP rate limiter for sensitive routes
// such as login and door check-in.

import { DomainError } from '../domain/errors.js';
import { normalizeClock } from './clock.js';

export function clientIp(request) {
  return request?.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({
  maxAttempts = 10,
  windowMs = 60 * 1000,
  clock = normalizeClock(),
} = {}) {
  const time = normalizeClock(clock);
  const hitsByKey = new Map(); // key -> number[] (timestamps within window)

  function check(key) {
    const now = time.nowMs();
    const cutoff = now - windowMs;
    const recent = (hitsByKey.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= maxAttempts) {
      hitsByKey.set(key, recent);
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      throw new DomainError(
        'RATE_LIMITED',
        `Too many attempts. Please try again in ${retryAfterSeconds} second(s).`,
        { retryAfterSeconds },
      );
    }

    recent.push(now);
    hitsByKey.set(key, recent);
  }

  function checkRequest(request, scope = 'default') {
    check(`${scope}:${clientIp(request)}`);
  }

  return {
    check,
    checkRequest,
  };
}
