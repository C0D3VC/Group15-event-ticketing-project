// Build 5 + Build 8: the same repository as memory.js, stored in SQLite.
// It only reads and writes. Every rule lives in the services (and the
// constraints in src/db/schema.sql).
//
// Every query uses ? placeholders, so a value can never be read as SQL.
// The statements are prepared once, when the repository is created.

import { openDatabase } from '../db/connection.js';

// Rows use snake_case columns; the rest of the app uses camelCase objects.
// Empty optional columns (NULL) are left out, the same as in memory.js.
function withoutNulls(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null && value !== undefined));
}

const toUser = (row) =>
  row && {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
  };

const toEvent = (row) =>
  row && {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    city: row.city,
    venue: row.venue,
    startsAt: row.starts_at,
    status: row.status,
  };

const toTier = (row) =>
  row && {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    sold: row.sold,
  };

const toBooking = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    amountCents: row.amount_cents,
    status: row.status,
    chargeId: row.charge_id,
    refundId: row.refund_id,
    refundCents: row.refund_cents,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    expiredAt: row.expired_at,
    checkedInAt: row.checked_in_at,
  });

const toWaitlistEntry = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    userId: row.user_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offeredAt: row.offered_at,
    offerExpiresAt: row.offer_expires_at,
    bookingReference: row.booking_reference,
  });

export function createSqliteRepository({ path, db = openDatabase(path) } = {}) {
  const sql = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)'),
    insertUser: db.prepare(
      'INSERT INTO users (id, name, email, role, password_hash) VALUES (?, ?, ?, ?, ?)',
    ),
    findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    findUserById: db.prepare('SELECT * FROM users WHERE id = ?'),

    insertEvent: db.prepare(
      `INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    findEvent: db.prepare('SELECT * FROM events WHERE id = ?'),
    updateEvent: db.prepare(
      `UPDATE events SET title = ?, city = ?, venue = ?, starts_at = ?, status = ?
       WHERE id = ?`,
    ),
    listEvents: db.prepare('SELECT * FROM events ORDER BY rowid'),
    listEventsByOrganizer: db.prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY rowid'),

    insertTier: db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    findTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, sold = ? WHERE id = ?',
    ),
    listTiersForEvent: db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid'),

    // THE OVERSELLING FIX: check room and take seats in one atomic statement.
    reserveSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity',
    ),
    releaseSeats: db.prepare('UPDATE ticket_tiers SET sold = sold - ? WHERE id = ? AND sold >= ?'),

    insertBooking: db.prepare(
      `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents,
                             status, charge_id, refund_id, refund_cents,
                             created_at, paid_at, cancelled_at, expired_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    listBookingsForUser: db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'),
    listExpiredPendingBookings: db.prepare(
      `SELECT * FROM bookings
       WHERE status = 'pending' AND created_at <= ?
       ORDER BY rowid ASC`,
    ),
    updateBooking: db.prepare(
      `UPDATE bookings
       SET status = ?, charge_id = ?, refund_id = ?, refund_cents = ?, paid_at = ?, cancelled_at = ?, expired_at = ?
       WHERE reference = ?`,
    ),
    // Compare-and-set on booking status so two concurrent cancel/expire/pay calls
    // cannot both win and release seats twice.
    transitionBookingStatus: db.prepare(
      `UPDATE bookings
       SET status = ?,
           charge_id = COALESCE(?, charge_id),
           refund_id = COALESCE(?, refund_id),
           refund_cents = COALESCE(?, refund_cents),
           paid_at = COALESCE(?, paid_at),
           cancelled_at = COALESCE(?, cancelled_at),
           expired_at = COALESCE(?, expired_at)
       WHERE reference = ? AND status = ?`,
    ),
    // Build 9: single atomic UPDATE so two staff scanning the same QR code at the
    // exact same moment admit at most one attendee.
    checkInBooking: db.prepare(
      `UPDATE bookings
       SET status = 'checked_in', checked_in_at = ?
       WHERE reference = ? AND status = 'paid' AND (? IS NULL OR event_id = ?)`,
    ),

    insertWaitlistEntry: db.prepare(
      `INSERT INTO waitlist_entries
       (id, user_id, event_id, tier_id, quantity, status, created_at, offered_at, offer_expires_at, booking_reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findWaitlistById: db.prepare('SELECT * FROM waitlist_entries WHERE id = ?'),
    findActiveWaitlistForUserTier: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE tier_id = ? AND user_id = ? AND status IN ('waiting', 'offered')
       LIMIT 1`,
    ),
    listWaitingForTier: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE tier_id = ? AND status = 'waiting'
       ORDER BY rowid ASC`,
    ),
    listExpiredWaitlistOffers: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE status = 'offered' AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?
       ORDER BY rowid ASC`,
    ),
    listWaitlistForUser: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE user_id = ?
       ORDER BY rowid DESC`,
    ),
    transitionWaitlistStatus: db.prepare(
      `UPDATE waitlist_entries
       SET status = ?,
           offered_at = COALESCE(?, offered_at),
           offer_expires_at = COALESCE(?, offer_expires_at),
           booking_reference = COALESCE(?, booking_reference)
       WHERE id = ? AND status = ?`,
    ),
  };

  const findEvent = (id) => toEvent(sql.findEvent.get(id));
  const findTier = (id) => toTier(sql.findTier.get(id));
  const findBooking = (reference) => toBooking(sql.findBookingByReference.get(reference));
  const findWaitlist = (id) => toWaitlistEntry(sql.findWaitlistById.get(id));

  return {
    async insertUser(user) {
      sql.insertUser.run(user.id, user.name, user.email, user.role, user.passwordHash);
      return toUser(sql.findUserById.get(user.id));
    },
    async findUserByEmail(email) {
      return toUser(sql.findUserByEmail.get(email));
    },
    async findUserById(id) {
      return toUser(sql.findUserById.get(id));
    },

    async insertEvent(event) {
      sql.ensureUser.run(event.organizerId);
      sql.insertEvent.run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue,
        event.startsAt,
        event.status,
      );
      return findEvent(event.id);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      sql.updateEvent.run(event.title, event.city, event.venue, event.startsAt, event.status, event.id);
      return findEvent(event.id);
    },
    async listEvents() {
      return sql.listEvents.all().map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      return sql.listEventsByOrganizer.all(organizerId).map(toEvent);
    },

    async insertTier(tier) {
      sql.insertTier.run(tier.id, tier.eventId, tier.name, tier.priceCents, tier.capacity, tier.sold);
      return findTier(tier.id);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      sql.updateTier.run(tier.name, tier.priceCents, tier.capacity, tier.sold, tier.id);
      return findTier(tier.id);
    },
    async listTiersForEvent(eventId) {
      return sql.listTiersForEvent.all(eventId).map(toTier);
    },

    async reserveSeats(tierId, quantity) {
      return sql.reserveSeats.run(quantity, tierId, quantity).changes === 1;
    },
    async releaseSeats(tierId, quantity) {
      return sql.releaseSeats.run(quantity, tierId, quantity).changes === 1;
    },

    async insertBooking(booking) {
      sql.ensureUser.run(booking.userId);
      sql.insertBooking.run(
        booking.id,
        booking.reference,
        booking.userId,
        booking.eventId,
        booking.tierId,
        booking.quantity,
        booking.amountCents,
        booking.status,
        booking.chargeId ?? null,
        booking.refundId ?? null,
        booking.refundCents ?? null,
        booking.createdAt,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.expiredAt ?? null,
      );
      return findBooking(booking.reference);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsForUser(userId) {
      return sql.listBookingsForUser.all(userId).map(toBooking);
    },
    async listExpiredPendingBookings(cutoffIso) {
      return sql.listExpiredPendingBookings.all(cutoffIso).map(toBooking);
    },
    async updateBooking(booking) {
      sql.updateBooking.run(
        booking.status,
        booking.chargeId ?? null,
        booking.refundId ?? null,
        booking.refundCents ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.expiredAt ?? null,
        booking.reference,
      );
      return findBooking(booking.reference);
    },
    async transitionBookingStatus(reference, expectedStatus, updates = {}) {
      const result = sql.transitionBookingStatus.run(
        updates.status,
        updates.chargeId ?? null,
        updates.refundId ?? null,
        updates.refundCents ?? null,
        updates.paidAt ?? null,
        updates.cancelledAt ?? null,
        updates.expiredAt ?? null,
        reference,
        expectedStatus,
      );
      if (result.changes !== 1) return null;
      return findBooking(reference);
    },
    async checkInBooking(reference, checkedInAt, eventId) {
      const targetEvent = eventId ?? null;
      const result = sql.checkInBooking.run(checkedInAt, reference, targetEvent, targetEvent);
      if (result.changes !== 1) return null;
      return findBooking(reference);
    },

    async insertWaitlistEntry(entry) {
      sql.ensureUser.run(entry.userId);
      sql.insertWaitlistEntry.run(
        entry.id,
        entry.userId,
        entry.eventId,
        entry.tierId,
        entry.quantity,
        entry.status,
        entry.createdAt,
        entry.offeredAt ?? null,
        entry.offerExpiresAt ?? null,
        entry.bookingReference ?? null,
      );
      return findWaitlist(entry.id);
    },
    async findWaitlistById(id) {
      return findWaitlist(id);
    },
    async findActiveWaitlistForUserTier(tierId, userId) {
      return toWaitlistEntry(sql.findActiveWaitlistForUserTier.get(tierId, userId));
    },
    async listWaitingForTier(tierId) {
      return sql.listWaitingForTier.all(tierId).map(toWaitlistEntry);
    },
    async listExpiredWaitlistOffers(nowIso) {
      return sql.listExpiredWaitlistOffers.all(nowIso).map(toWaitlistEntry);
    },
    async listWaitlistForUser(userId) {
      return sql.listWaitlistForUser.all(userId).map(toWaitlistEntry);
    },
    async transitionWaitlistStatus(id, expectedStatus, updates = {}) {
      const result = sql.transitionWaitlistStatus.run(
        updates.status,
        updates.offeredAt ?? null,
        updates.offerExpiresAt ?? null,
        updates.bookingReference ?? null,
        id,
        expectedStatus,
      );
      if (result.changes !== 1) return null;
      return findWaitlist(id);
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
