// Build 9: door check-in for staff.
//
// Verifies the HMAC-SHA256 ticket signature in constant time, checks optional
// event scope, and marks the booking `checked_in` in ONE atomic database UPDATE
// so simultaneous scans never admit two people on one ticket.

import { DomainError } from '../domain/errors.js';
import { requireText } from '../domain/validation.js';
import { normalizeClock } from '../lib/clock.js';
import { verifyTicketToken } from '../lib/ticketToken.js';
import { requireActor } from './eventService.js';

export function createCheckinService({
  repository,
  ticketSecret,
  authSecret,
  clock = normalizeClock(),
}) {
  const time = normalizeClock(clock);

  return {
    async checkIn(actorId, input) {
      requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const token = requireText(input.token, 'token');
      const eventId = input.eventId !== undefined && input.eventId !== '' ? requireText(input.eventId, 'eventId') : undefined;

      const verified = verifyTicketToken(token, ticketSecret, { authSecret });
      if (!verified) {
        throw new DomainError('INVALID_TICKET', 'Ticket QR code is invalid or forged');
      }

      const checkedInAt = time.nowIso();
      const admitted = await repository.checkInBooking(verified.reference, checkedInAt, eventId);

      if (admitted) {
        const [event, tier] = await Promise.all([
          repository.findEvent(admitted.eventId),
          repository.findTier(admitted.tierId),
        ]);
        return {
          status: 'checked_in',
          reference: admitted.reference,
          eventId: admitted.eventId,
          tierId: admitted.tierId,
          quantity: admitted.quantity,
          checkedInAt: admitted.checkedInAt,
          tierName: tier?.name,
          event: event && {
            title: event.title,
            city: event.city,
            venue: event.venue,
            startsAt: event.startsAt,
          },
        };
      }

      const existing = await repository.findBookingByReference(verified.reference);
      if (!existing) {
        throw new DomainError('INVALID_TICKET', 'Ticket does not match any booking');
      }
      if (eventId && existing.eventId !== eventId) {
        throw new DomainError('WRONG_EVENT', 'This ticket belongs to a different event');
      }
      if (existing.status === 'checked_in') {
        throw new DomainError(
          'DUPLICATE_SCAN',
          `Ticket was already checked in at ${existing.checkedInAt}`,
          { checkedInAt: existing.checkedInAt },
        );
      }
      throw new DomainError(
        'INVALID_STATE',
        `Cannot check in a ${existing.status} booking`,
      );
    },
  };
}
