// Build 8: waitlist rules (join when sold out, view own waitlist entries, and
// accept a timed offer before it expires).

import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText } from '../domain/validation.js';
import { normalizeClock } from '../lib/clock.js';
import { DEFAULT_HOLD_DURATION_MS, toPublicBooking } from './bookingService.js';
import { requireActor } from './eventService.js';

export function toPublicWaitlistEntry(entry) {
  const { userId, ...visible } = entry;
  return visible;
}

export function createWaitlistService({
  repository,
  seatService,
  clock = normalizeClock(),
  holdDurationMs = DEFAULT_HOLD_DURATION_MS,
}) {
  const time = normalizeClock(clock);

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  async function expireIfPastDeadline(entry) {
    if (entry.status !== 'offered' || !entry.offerExpiresAt) return entry;
    if (time.nowMs() < Date.parse(entry.offerExpiresAt)) return entry;

    const expired = await repository.transitionWaitlistStatus(entry.id, 'offered', {
      status: 'expired',
    });
    if (expired) {
      await seatService.releaseAndOffer(entry.tierId, entry.quantity);
      return expired;
    }
    return (await repository.findWaitlistById(entry.id)) ?? entry;
  }

  return {
    async join(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const tierId = requireText(input.tierId, 'tierId');
      const quantity = requireQuantity(input.quantity ?? 1);

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for waitlist');
      }

      if (await repository.findActiveWaitlistForUserTier(tierId, userId)) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
      }

      const available = tier.capacity - tier.sold;
      if (available >= quantity) {
        throw new DomainError('NOT_SOLD_OUT', 'Seats are available, so book them instead');
      }

      const entry = {
        id: newId(),
        userId,
        eventId: event.id,
        tierId,
        quantity,
        status: 'waiting',
        createdAt: time.nowIso(),
      };

      let saved;
      try {
        saved = await repository.insertWaitlistEntry(entry);
      } catch (error) {
        if (/UNIQUE/i.test(String(error.message))) {
          throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
        }
        throw error;
      }

      const waiting = await repository.listWaitingForTier(tierId);
      const position = waiting.findIndex((item) => item.id === saved.id) + 1;
      return { ...toPublicWaitlistEntry(saved), position: position > 0 ? position : waiting.length };
    },

    async listMine(actorId) {
      const userId = requireActor(actorId);
      const entries = await repository.listWaitlistForUser(userId);
      return Promise.all(
        entries.map(async (rawEntry) => {
          const entry = await expireIfPastDeadline(rawEntry);
          const [event, tier, waiting] = await Promise.all([
            repository.findEvent(entry.eventId),
            repository.findTier(entry.tierId),
            entry.status === 'waiting' ? repository.listWaitingForTier(entry.tierId) : Promise.resolve([]),
          ]);
          const position =
            entry.status === 'waiting' ? waiting.findIndex((w) => w.id === entry.id) + 1 : undefined;
          return {
            ...toPublicWaitlistEntry(entry),
            ...(position ? { position } : {}),
            tierName: tier?.name,
            priceCents: tier?.priceCents,
            event: event && {
              title: event.title,
              city: event.city,
              venue: event.venue,
              startsAt: event.startsAt,
            },
          };
        }),
      );
    },

    async accept(actorId, entryId) {
      const userId = requireActor(actorId);
      const id = requireText(entryId, 'id');
      const existing = await repository.findWaitlistById(id);
      if (!existing) throw new DomainError('NOT_FOUND', 'Waitlist entry not found');
      if (existing.userId !== userId) {
        throw new DomainError('FORBIDDEN', 'Only the person offered this waitlist spot can accept it');
      }

      const entry = await expireIfPastDeadline(existing);
      if (entry.status === 'expired') {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }
      if (entry.status !== 'offered') {
        throw new DomainError('INVALID_STATE', 'This waitlist entry does not have an active offer');
      }

      const tier = await repository.findTier(entry.tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(entry.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }

      const reference = await uniqueReference();
      const accepted = await repository.transitionWaitlistStatus(entry.id, 'offered', {
        status: 'accepted',
        bookingReference: reference,
      });

      if (!accepted) {
        const latest = await repository.findWaitlistById(entry.id);
        if (latest?.status === 'expired') {
          throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
        }
        throw new DomainError('INVALID_STATE', 'This waitlist offer is no longer available');
      }

      const booking = {
        id: newId(),
        reference,
        userId,
        eventId: event.id,
        tierId: tier.id,
        quantity: entry.quantity,
        amountCents: tier.priceCents * entry.quantity,
        status: 'pending',
        createdAt: time.nowIso(),
      };

      try {
        const savedBooking = await repository.insertBooking(booking);
        return {
          entry: toPublicWaitlistEntry(accepted),
          booking: toPublicBooking(savedBooking, holdDurationMs),
        };
      } catch (error) {
        await seatService.releaseAndOffer(tier.id, entry.quantity);
        throw error;
      }
    },
  };
}
