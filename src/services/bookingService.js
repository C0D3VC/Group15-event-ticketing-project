// Booking rules for the API: book, pay (mock), refund preview, and cancel.
//
// Build 5 solved overselling with atomic `reserveSeats`.
// Build 8 adds:
//   1. Unpaid booking holds (`holdUntil`) that expire (`BOOKING_EXPIRED`).
//   2. Policy-based refunds (`calculateRefund` / `describeRefund`) on paid bookings.
//   3. Compare-and-set status transitions (`transitionBookingStatus`) so cancelling
//      twice or racing with expiry releases seats and refunds money AT MOST ONCE.
//   4. Freed seats immediately pass to the waitlist via `seatService`.

import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { describeRefund } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { normalizeClock } from '../lib/clock.js';
import { signTicketToken } from '../lib/ticketToken.js';
import { requireActor } from './eventService.js';
import { createSeatService } from './seatService.js';

export const DEFAULT_HOLD_DURATION_MS = 10 * 60 * 1000; // 10 minutes

export function toPublicBooking(booking, holdDurationMs = DEFAULT_HOLD_DURATION_MS) {
  const { id, userId, chargeId, refundId, expiredAt, ...visible } = booking;
  if (visible.status === 'pending' && visible.createdAt) {
    visible.holdUntil = new Date(Date.parse(visible.createdAt) + holdDurationMs).toISOString();
  }
  return visible;
}

export function createBookingService({
  repository,
  paymentGateway,
  seatService,
  ticketSecret,
  authSecret,
  clock,
  now,
  holdDurationMs = DEFAULT_HOLD_DURATION_MS,
}) {
  const time = normalizeClock(clock ?? now);
  const seats = seatService ?? createSeatService({ repository, clock: time });

  async function getOwnBooking(actorId, reference) {
    const booking = await repository.findBookingByReference(String(reference).toUpperCase());
    if (!booking) throw new DomainError('NOT_FOUND', 'Booking not found');
    if (booking.userId !== actorId) {
      throw new DomainError('FORBIDDEN', 'Only the person who made this booking can do that');
    }
    return booking;
  }

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  const present = (booking) => {
    const publicView = toPublicBooking(booking, holdDurationMs);
    if (ticketSecret && (publicView.status === 'paid' || publicView.status === 'checked_in')) {
      const issuedMs = Date.parse(publicView.paidAt ?? publicView.createdAt) || time.nowMs();
      publicView.ticketToken = signTicketToken(publicView.reference, ticketSecret, {
        now: () => issuedMs,
        authSecret,
      });
    }
    return publicView;
  };

  async function expireIfHoldLapsed(booking) {
    if (booking.status !== 'pending' || !booking.createdAt) return booking;
    if (time.nowMs() < Date.parse(booking.createdAt) + holdDurationMs) return booking;

    const nowIso = time.nowIso();
    const expired = await repository.transitionBookingStatus(booking.reference, 'pending', {
      status: 'cancelled',
      cancelledAt: nowIso,
      expiredAt: nowIso,
    });
    if (expired) {
      await seats.releaseAndOffer(booking.tierId, booking.quantity);
      return expired;
    }
    return (await repository.findBookingByReference(booking.reference)) ?? booking;
  }

  return {
    async book(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { tierId, quantity } = input;
      requireText(tierId, 'tierId');
      requireQuantity(quantity);

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }

      if (!(await repository.reserveSeats(tierId, quantity))) {
        throw soldOutError((await repository.findTier(tierId)) ?? tier);
      }

      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        userId,
        eventId: event.id,
        tierId,
        quantity,
        amountCents: tier.priceCents * quantity,
        status: 'pending',
        createdAt: time.nowIso(),
      };
      try {
        return present(await repository.insertBooking(booking));
      } catch (error) {
        await seats.releaseAndOffer(tierId, quantity);
        throw error;
      }
    },

    async listMine(actorId) {
      const bookings = await repository.listBookingsForUser(requireActor(actorId));
      return Promise.all(
        bookings.map(async (raw) => {
          const booking = await expireIfHoldLapsed(raw);
          const [event, tier] = await Promise.all([
            repository.findEvent(booking.eventId),
            repository.findTier(booking.tierId),
          ]);
          return {
            ...present(booking),
            event: event && { title: event.title, city: event.city, venue: event.venue, startsAt: event.startsAt },
            tierName: tier?.name,
          };
        }),
      );
    },

    async getBooking(actorId, reference) {
      const booking = await expireIfHoldLapsed(await getOwnBooking(requireActor(actorId), reference));
      return present(booking);
    },

    async pay(actorId, reference, input) {
      const raw = await getOwnBooking(requireActor(actorId), reference);
      const booking = await expireIfHoldLapsed(raw);

      if (booking.expiredAt) {
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold expired before payment');
      }
      assertTransition(booking.status, 'paid');
      const paymentToken = requireText(input?.paymentToken, 'paymentToken');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        paymentToken,
        idempotencyKey: booking.reference,
      });
      if (charge.status !== 'succeeded') {
        throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
      }

      const paid = await repository.transitionBookingStatus(booking.reference, 'pending', {
        status: 'paid',
        chargeId: charge.chargeId,
        paidAt: time.nowIso(),
      });

      if (!paid) {
        const latest = await repository.findBookingByReference(booking.reference);
        if (latest?.status === 'paid') return present(latest);
        if (latest?.expiredAt) {
          await paymentGateway.refund({
            chargeId: charge.chargeId,
            amountCents: booking.amountCents,
            idempotencyKey: `refund:${booking.reference}`,
          });
          throw new DomainError('BOOKING_EXPIRED', 'This booking hold expired before payment');
        }
        throw new DomainError('INVALID_TRANSITION', `Cannot transition booking from ${latest?.status} to paid`);
      }

      return present(paid);
    },

    async previewRefund(actorId, reference) {
      const booking = await expireIfHoldLapsed(await getOwnBooking(requireActor(actorId), reference));
      if (booking.status === 'pending') {
        return {
          reference: booking.reference,
          status: 'pending',
          amountCents: booking.amountCents,
          refundCents: 0,
          refundPercent: 0,
        };
      }
      if (booking.status !== 'paid') {
        assertTransition(booking.status, 'cancelled');
      }
      const event = await repository.findEvent(booking.eventId);
      if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
      const details = describeRefund({
        amountCents: booking.amountCents,
        startsAt: event.startsAt,
        now: time.nowMs(),
      });
      return {
        reference: booking.reference,
        status: 'paid',
        ...details,
      };
    },

    async cancel(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);

      if (booking.status === 'pending') {
        assertTransition('pending', 'cancelled');
        const cancelled = await repository.transitionBookingStatus(booking.reference, 'pending', {
          status: 'cancelled',
          cancelledAt: time.nowIso(),
          refundCents: 0,
        });
        if (!cancelled) {
          throw new DomainError('INVALID_TRANSITION', 'Booking is already cancelled or paid');
        }
        await seats.releaseAndOffer(booking.tierId, booking.quantity);
        return toPublicBooking(cancelled);
      }

      if (booking.status === 'paid') {
        const event = await repository.findEvent(booking.eventId);
        if (!event) throw new DomainError('NOT_FOUND', 'Event not found');

        const { refundCents } = describeRefund({
          amountCents: booking.amountCents,
          startsAt: event.startsAt,
          now: time.nowMs(),
        });
        const targetStatus = refundCents > 0 ? 'refunded' : 'cancelled';
        assertTransition('paid', targetStatus);

        const cancelledAt = time.nowIso();
        const transitioned = await repository.transitionBookingStatus(booking.reference, 'paid', {
          status: targetStatus,
          refundCents,
          cancelledAt,
        });
        if (!transitioned) {
          throw new DomainError('INVALID_TRANSITION', 'Booking has already been cancelled or refunded');
        }

        // Only the single winner of the compare-and-set releases seats and issues a refund.
        await seats.releaseAndOffer(booking.tierId, booking.quantity);

        if (refundCents > 0) {
          const refund = await paymentGateway.refund({
            chargeId: booking.chargeId,
            amountCents: refundCents,
            idempotencyKey: `refund:${booking.reference}`,
          });
          const withRefundId = await repository.updateBooking({
            ...transitioned,
            refundId: refund.refundId,
          });
          return toPublicBooking(withRefundId);
        }

        return toPublicBooking(transitioned);
      }

      // Already cancelled, refunded, or checked_in.
      assertTransition(booking.status, 'cancelled');
      return toPublicBooking(booking);
    },
  };
}
