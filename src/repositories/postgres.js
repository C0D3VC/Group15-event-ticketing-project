import { openPostgresDatabase } from '../db/postgres-connection.js';

function withoutNulls(record) {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  );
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

export function createPostgresRepository({
  path,
  db = openPostgresDatabase(path),
} = {}) {
  const runQuery = async (text, params = []) => {
    if (typeof db.query === 'function') {
      return db.query(text, params);
    }
    if (db.pool && typeof db.pool.query === 'function') {
      return db.pool.query(text, params);
    }
    throw new Error(
      'Database adapter does not expose a PostgreSQL query() method',
    );
  };

  const findEvent = async (id) => {
    const { rows } = await runQuery('SELECT * FROM events WHERE id = $1', [id]);
    return toEvent(rows[0]);
  };

  const findTier = async (id) => {
    const { rows } = await runQuery(
      'SELECT * FROM ticket_tiers WHERE id = $1',
      [id],
    );
    return toTier(rows[0]);
  };

  const findBooking = async (reference) => {
    const { rows } = await runQuery(
      'SELECT * FROM bookings WHERE reference = $1',
      [reference],
    );
    return toBooking(rows[0]);
  };

  const findWaitlist = async (id) => {
    const { rows } = await runQuery(
      'SELECT * FROM waitlist_entries WHERE id = $1',
      [id],
    );
    return toWaitlistEntry(rows[0]);
  };

  const ensureUser = async (userId) => {
    if (!userId) return;
    await runQuery(
      'INSERT INTO users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING',
      [userId],
    );
  };

  return {
    ready: db.ready,
    async insertUser(user) {
      const { rows } = await runQuery(
        `INSERT INTO users (id, name, email, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [user.id, user.name, user.email, user.role, user.passwordHash],
      );
      return toUser(rows[0]);
    },
    async findUserByEmail(email) {
      const { rows } = await runQuery('SELECT * FROM users WHERE email = $1', [
        email,
      ]);
      return toUser(rows[0]);
    },
    async findUserById(id) {
      const { rows } = await runQuery('SELECT * FROM users WHERE id = $1', [
        id,
      ]);
      return toUser(rows[0]);
    },

    async insertEvent(event) {
      await ensureUser(event.organizerId);
      const { rows } = await runQuery(
        `INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          event.id,
          event.organizerId,
          event.title,
          event.city,
          event.venue,
          event.startsAt,
          event.status,
        ],
      );
      return toEvent(rows[0]);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      const { rows } = await runQuery(
        `UPDATE events
         SET title = $1, city = $2, venue = $3, starts_at = $4, status = $5
         WHERE id = $6
         RETURNING *`,
        [
          event.title,
          event.city,
          event.venue,
          event.startsAt,
          event.status,
          event.id,
        ],
      );
      return toEvent(rows[0]);
    },
    async listEvents() {
      const { rows } = await runQuery('SELECT * FROM events ORDER BY id ASC');
      return rows.map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      const { rows } = await runQuery(
        'SELECT * FROM events WHERE organizer_id = $1 ORDER BY id ASC',
        [organizerId],
      );
      return rows.map(toEvent);
    },

    async insertTier(tier) {
      const { rows } = await runQuery(
        `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          tier.id,
          tier.eventId,
          tier.name,
          tier.priceCents,
          tier.capacity,
          tier.sold,
        ],
      );
      return toTier(rows[0]);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      const { rows } = await runQuery(
        `UPDATE ticket_tiers
         SET name = $1, price_cents = $2, capacity = $3, sold = $4
         WHERE id = $5
         RETURNING *`,
        [tier.name, tier.priceCents, tier.capacity, tier.sold, tier.id],
      );
      return toTier(rows[0]);
    },
    async listTiersForEvent(eventId) {
      const { rows } = await runQuery(
        'SELECT * FROM ticket_tiers WHERE event_id = $1 ORDER BY id ASC',
        [eventId],
      );
      return rows.map(toTier);
    },

    async reserveSeats(tierId, quantity) {
      const result = await runQuery(
        'UPDATE ticket_tiers SET sold = sold + $1 WHERE id = $2 AND sold + $1 <= capacity',
        [quantity, tierId],
      );
      return result.rowCount === 1;
    },
    async releaseSeats(tierId, quantity) {
      const result = await runQuery(
        'UPDATE ticket_tiers SET sold = sold - $1 WHERE id = $2 AND sold >= $1',
        [quantity, tierId],
      );
      return result.rowCount === 1;
    },

    async insertBooking(booking) {
      await ensureUser(booking.userId);
      const { rows } = await runQuery(
        `INSERT INTO bookings (
           id, reference, user_id, event_id, tier_id, quantity, amount_cents,
           status, charge_id, refund_id, refund_cents,
           created_at, paid_at, cancelled_at, expired_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING *`,
        [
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
        ],
      );
      return toBooking(rows[0]);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsForUser(userId) {
      const { rows } = await runQuery(
        'SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC, id DESC',
        [userId],
      );
      return rows.map(toBooking);
    },
    async listExpiredPendingBookings(cutoffIso) {
      const { rows } = await runQuery(
        `SELECT * FROM bookings
         WHERE status = 'pending' AND created_at <= $1
         ORDER BY created_at ASC, id ASC`,
        [cutoffIso],
      );
      return rows.map(toBooking);
    },
    async updateBooking(booking) {
      const { rows } = await runQuery(
        `UPDATE bookings
         SET status = $1, charge_id = $2, refund_id = $3, refund_cents = $4,
             paid_at = $5, cancelled_at = $6, expired_at = $7
         WHERE reference = $8
         RETURNING *`,
        [
          booking.status,
          booking.chargeId ?? null,
          booking.refundId ?? null,
          booking.refundCents ?? null,
          booking.paidAt ?? null,
          booking.cancelledAt ?? null,
          booking.expiredAt ?? null,
          booking.reference,
        ],
      );
      return toBooking(rows[0]);
    },
    async transitionBookingStatus(reference, expectedStatus, updates = {}) {
      const result = await runQuery(
        `UPDATE bookings
         SET status = $1,
             charge_id = COALESCE($2, charge_id),
             refund_id = COALESCE($3, refund_id),
             refund_cents = COALESCE($4, refund_cents),
             paid_at = COALESCE($5, paid_at),
             cancelled_at = COALESCE($6, cancelled_at),
             expired_at = COALESCE($7, expired_at)
         WHERE reference = $8 AND status = $9`,
        [
          updates.status,
          updates.chargeId ?? null,
          updates.refundId ?? null,
          updates.refundCents ?? null,
          updates.paidAt ?? null,
          updates.cancelledAt ?? null,
          updates.expiredAt ?? null,
          reference,
          expectedStatus,
        ],
      );
      if (result.rowCount !== 1) return null;
      return findBooking(reference);
    },
    async checkInBooking(reference, checkedInAt, eventId) {
      const targetEvent = eventId ?? null;
      const result = await runQuery(
        `UPDATE bookings
         SET status = 'checked_in', checked_in_at = $1
         WHERE reference = $2 AND status = 'paid' AND ($3::text IS NULL OR event_id = $3)`,
        [checkedInAt, reference, targetEvent],
      );
      if (result.rowCount !== 1) return null;
      return findBooking(reference);
    },

    async insertWaitlistEntry(entry) {
      await ensureUser(entry.userId);
      const { rows } = await runQuery(
        `INSERT INTO waitlist_entries (
           id, user_id, event_id, tier_id, quantity, status,
           created_at, offered_at, offer_expires_at, booking_reference
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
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
        ],
      );
      return toWaitlistEntry(rows[0]);
    },
    async findWaitlistById(id) {
      return findWaitlist(id);
    },
    async findActiveWaitlistForUserTier(tierId, userId) {
      const { rows } = await runQuery(
        `SELECT * FROM waitlist_entries
         WHERE tier_id = $1 AND user_id = $2 AND status IN ('waiting', 'offered')
         LIMIT 1`,
        [tierId, userId],
      );
      return toWaitlistEntry(rows[0]);
    },
    async listWaitingForTier(tierId) {
      const { rows } = await runQuery(
        `SELECT * FROM waitlist_entries
         WHERE tier_id = $1 AND status = 'waiting'
         ORDER BY created_at ASC, id ASC`,
        [tierId],
      );
      return rows.map(toWaitlistEntry);
    },
    async listExpiredWaitlistOffers(nowIso) {
      const { rows } = await runQuery(
        `SELECT * FROM waitlist_entries
         WHERE status = 'offered' AND offer_expires_at IS NOT NULL AND offer_expires_at <= $1
         ORDER BY created_at ASC, id ASC`,
        [nowIso],
      );
      return rows.map(toWaitlistEntry);
    },
    async listWaitlistForUser(userId) {
      const { rows } = await runQuery(
        `SELECT * FROM waitlist_entries
         WHERE user_id = $1
         ORDER BY created_at DESC, id DESC`,
        [userId],
      );
      return rows.map(toWaitlistEntry);
    },
    async transitionWaitlistStatus(id, expectedStatus, updates = {}) {
      const result = await runQuery(
        `UPDATE waitlist_entries
         SET status = $1,
             offered_at = COALESCE($2, offered_at),
             offer_expires_at = COALESCE($3, offer_expires_at),
             booking_reference = COALESCE($4, booking_reference)
         WHERE id = $5 AND status = $6`,
        [
          updates.status,
          updates.offeredAt ?? null,
          updates.offerExpiresAt ?? null,
          updates.bookingReference ?? null,
          id,
          expectedStatus,
        ],
      );
      if (result.rowCount !== 1) return null;
      return findWaitlist(id);
    },

    async close() {
      if (typeof db.close === 'function') {
        await db.close();
      } else if (db.pool && typeof db.pool.end === 'function') {
        await db.pool.end();
      }
    },
  };
}
