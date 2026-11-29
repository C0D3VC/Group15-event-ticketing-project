// Build 8: scheduled maintenance job that:
//   1. Cancels unpaid `pending` bookings older than their hold time and releases
//      their seats (offering them to the FIFO waitlist).
//   2. Expires `offered` waitlist entries past their deadline and passes their
//      held seats to the next person in line.
//
// Tests call `runOnce()` directly with a controllable clock; the HTTP server
// schedules it periodically with `setInterval`.

import { normalizeClock } from '../lib/clock.js';
import { DEFAULT_HOLD_DURATION_MS } from '../services/bookingService.js';
import { createSeatService } from '../services/seatService.js';

export const DEFAULT_MAINTENANCE_INTERVAL_MS = 30 * 1000;

export function createMaintenanceJob({
  repository,
  seatService,
  clock = normalizeClock(),
  holdDurationMs = DEFAULT_HOLD_DURATION_MS,
}) {
  const time = normalizeClock(clock);
  const seats = seatService ?? createSeatService({ repository, clock: time });

  async function runOnce() {
    const nowIso = time.nowIso();
    const holdCutoffIso = new Date(time.nowMs() - holdDurationMs).toISOString();
    let expiredBookings = 0;
    let expiredOffers = 0;

    const staleBookings = await repository.listExpiredPendingBookings(holdCutoffIso);
    for (const booking of staleBookings) {
      const won = await repository.transitionBookingStatus(booking.reference, 'pending', {
        status: 'cancelled',
        cancelledAt: nowIso,
        expiredAt: nowIso,
      });
      if (won) {
        expiredBookings += 1;
        await seats.releaseAndOffer(booking.tierId, booking.quantity);
      }
    }

    // Loop so that if an offer expires cleanly, its seats are handed to the next
    // waiting person immediately.
    const staleOffers = await repository.listExpiredWaitlistOffers(nowIso);
    for (const offer of staleOffers) {
      const won = await repository.transitionWaitlistStatus(offer.id, 'offered', {
        status: 'expired',
      });
      if (won) {
        expiredOffers += 1;
        await seats.releaseAndOffer(offer.tierId, offer.quantity);
      }
    }

    return { expiredBookings, expiredOffers };
  }

  function start(intervalMs = DEFAULT_MAINTENANCE_INTERVAL_MS) {
    const timer = setInterval(() => {
      runOnce().catch(() => {});
    }, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  return {
    runOnce,
    start,
  };
}
