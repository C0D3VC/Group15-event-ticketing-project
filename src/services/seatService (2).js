// Build 8: coordinates releasing freed seats and offering them in strict FIFO
// order to attendees waiting on a sold-out tier.
//
// Crucially, an active waitlist offer REALLY holds the seats in `ticket_tiers.sold`
// via `reserveSeats`, so regular shoppers cannot grab seats while the person at
// the head of the waitlist has an unexpired offer countdown.

import { normalizeClock } from '../lib/clock.js';

export const DEFAULT_OFFER_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export function createSeatService({
  repository,
  clock = normalizeClock(),
  offerDurationMs = DEFAULT_OFFER_DURATION_MS,
}) {
  const time = normalizeClock(clock);

  async function offerWaitingForTier(tierId) {
    const offered = [];

    while (true) {
      const waiting = await repository.listWaitingForTier(tierId);
      const head = waiting[0];
      if (!head) break;

      // Strict FIFO: only offer if enough seats exist for the person at the
      // very front of the line. Never skip them for someone asking for fewer.
      const reserved = await repository.reserveSeats(tierId, head.quantity);
      if (!reserved) break;

      const offeredAt = time.nowIso();
      const offerExpiresAt = new Date(time.nowMs() + offerDurationMs).toISOString();
      const won = await repository.transitionWaitlistStatus(head.id, 'waiting', {
        status: 'offered',
        offeredAt,
        offerExpiresAt,
      });

      if (!won) {
        // Another worker already transitioned this waitlist entry; return the seats.
        await repository.releaseSeats(tierId, head.quantity);
        continue;
      }

      offered.push(won);
    }

    return offered;
  }

  async function releaseAndOffer(tierId, quantity) {
    const released = await repository.releaseSeats(tierId, quantity);
    if (!released) return { released: false, offered: [] };
    const offered = await offerWaitingForTier(tierId);
    return { released: true, offered };
  }

  return {
    offerWaitingForTier,
    releaseAndOffer,
  };
}
