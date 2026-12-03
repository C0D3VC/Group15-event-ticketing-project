// Build 4 + Build 8: a repository that keeps everything in memory.
// It only reads and writes. Every rule lives in the services.
// Build 5 adds src/repositories/sqlite.js with the same async methods. The
// server uses SQLite; this one stays for fast tests and comparison.
//
// Records are copied in and out, so a caller can never change stored data by
// editing an object it was handed.

const copy = (record) => {
  if (record === undefined || record === null) return record;
  const cleaned = Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== null && value !== undefined),
  );
  return structuredClone(cleaned);
};

export function createMemoryRepository() {
  const users = new Map(); // userId -> user
  const events = new Map(); // eventId -> event
  const tiers = new Map(); // tierId -> tier
  const bookings = new Map(); // reference -> booking (insertion order preserved)
  const waitlistEntries = new Map(); // entryId -> entry (insertion order = FIFO)

  return {
    async insertUser(user) {
      if ([...users.values()].some((existing) => existing.email === user.email)) {
        throw new Error('UNIQUE constraint failed: users.email');
      }
      users.set(user.id, copy(user));
      return copy(user);
    },
    async findUserByEmail(email) {
      return copy([...users.values()].find((user) => user.email === email));
    },
    async findUserById(id) {
      return copy(users.get(id));
    },

    async insertEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async findEvent(id) {
      return copy(events.get(id));
    },
    async updateEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async listEvents() {
      return [...events.values()].map(copy);
    },
    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId).map(copy);
    },

    async insertTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async findTier(id) {
      return copy(tiers.get(id));
    },
    async updateTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async listTiersForEvent(eventId) {
      return [...tiers.values()].filter((tier) => tier.eventId === eventId).map(copy);
    },

    // Check and take seats in one synchronous step (no await between check & write).
    async reserveSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold + quantity > tier.capacity) return false;
      tier.sold += quantity;
      return true;
    },
    async releaseSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return false;
      tier.sold -= quantity;
      return true;
    },

    async insertBooking(booking) {
      if (bookings.has(booking.reference)) {
        throw new Error('UNIQUE constraint failed: bookings.reference');
      }
      bookings.set(booking.reference, copy(booking));
      return copy(bookings.get(booking.reference));
    },
    async findBookingByReference(reference) {
      return copy(bookings.get(reference));
    },
    async listBookingsForUser(userId) {
      return [...bookings.values()].filter((booking) => booking.userId === userId).reverse().map(copy);
    },
    async listExpiredPendingBookings(cutoffIso) {
      return [...bookings.values()]
        .filter((b) => b.status === 'pending' && b.createdAt <= cutoffIso)
        .map(copy);
    },
    async updateBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(bookings.get(booking.reference));
    },
    async transitionBookingStatus(reference, expectedStatus, updates = {}) {
      const current = bookings.get(reference);
      if (!current || current.status !== expectedStatus) return null;
      const merged = copy({
        ...current,
        status: updates.status,
        chargeId: updates.chargeId ?? current.chargeId,
        refundId: updates.refundId ?? current.refundId,
        refundCents: updates.refundCents ?? current.refundCents,
        paidAt: updates.paidAt ?? current.paidAt,
        cancelledAt: updates.cancelledAt ?? current.cancelledAt,
        expiredAt: updates.expiredAt ?? current.expiredAt,
      });
      bookings.set(reference, merged);
      return copy(merged);
    },
    async checkInBooking(reference, checkedInAt, eventId) {
      const current = bookings.get(reference);
      if (!current || current.status !== 'paid') return null;
      if (eventId && current.eventId !== eventId) return null;
      const merged = copy({ ...current, status: 'checked_in', checkedInAt });
      bookings.set(reference, merged);
      return copy(merged);
    },

    async insertWaitlistEntry(entry) {
      const duplicate = [...waitlistEntries.values()].some(
        (existing) =>
          existing.tierId === entry.tierId &&
          existing.userId === entry.userId &&
          (existing.status === 'waiting' || existing.status === 'offered'),
      );
      if (duplicate) {
        throw new Error('UNIQUE constraint failed: waitlist_entries.tier_id, waitlist_entries.user_id');
      }
      const saved = copy(entry);
      waitlistEntries.set(entry.id, saved);
      return copy(saved);
    },
    async findWaitlistById(id) {
      return copy(waitlistEntries.get(id));
    },
    async findActiveWaitlistForUserTier(tierId, userId) {
      const found = [...waitlistEntries.values()].find(
        (entry) =>
          entry.tierId === tierId &&
          entry.userId === userId &&
          (entry.status === 'waiting' || entry.status === 'offered'),
      );
      return copy(found);
    },
    async listWaitingForTier(tierId) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.tierId === tierId && entry.status === 'waiting')
        .map(copy);
    },
    async listExpiredWaitlistOffers(nowIso) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.status === 'offered' && entry.offerExpiresAt && entry.offerExpiresAt <= nowIso)
        .map(copy);
    },
    async listWaitlistForUser(userId) {
      return [...waitlistEntries.values()].filter((entry) => entry.userId === userId).reverse().map(copy);
    },
    async transitionWaitlistStatus(id, expectedStatus, updates = {}) {
      const current = waitlistEntries.get(id);
      if (!current || current.status !== expectedStatus) return null;
      const merged = copy({
        ...current,
        status: updates.status,
        offeredAt: updates.offeredAt ?? current.offeredAt,
        offerExpiresAt: updates.offerExpiresAt ?? current.offerExpiresAt,
        bookingReference: updates.bookingReference ?? current.bookingReference,
      });
      waitlistEntries.set(id, merged);
      return copy(merged);
    },

    close() {},
  };
}
