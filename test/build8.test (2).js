// Build 8 tests: controllable clock, refund policy boundaries (S09), concurrent
// double-cancel race safety, unpaid booking hold expiry (S10), and strict FIFO
// waitlist with timed seat offers that pass to the next person (S11, S12).

import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '../src/domain/errors.js';
import { DAY_MS, calculateRefund, describeRefund } from '../src/domain/refundPolicy.js';
import { createTestClock } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { signToken } from '../src/lib/token.js';
import { createTicketingServer } from '../src/server.js';

const SECRET = 'test-secret-test-secret';
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const tokenFor = (user, role = 'attendee') => signToken({ sub: user, role }, SECRET, { now: () => Date.parse('2026-12-01T00:00:00Z'), expiresInSeconds: 30 * 24 * 3600 });

describe('refundPolicy (pure domain rules)', () => {
  const startsAt = '2026-12-20T18:00:00.000Z';
  const startMs = Date.parse(startsAt);

  it('refunds 100% at 10 days and at the exact 7-day boundary', () => {
    assert.equal(calculateRefund({ amountCents: 500_000, startsAt, now: startMs - 10 * DAY_MS }), 500_000);
    assert.equal(calculateRefund({ amountCents: 500_000, startsAt, now: startMs - 7 * DAY_MS }), 500_000);
    assert.deepEqual(describeRefund({ amountCents: 500_000, startsAt, now: startMs - 7 * DAY_MS }), {
      amountCents: 500_000,
      refundCents: 500_000,
      refundPercent: 100,
    });
  });

  it('refunds 50% (floored to whole cents) from just under 7 days down to exact 2 days', () => {
    assert.equal(
      calculateRefund({ amountCents: 500_001, startsAt, now: startMs - (7 * DAY_MS - HOUR_MS) }),
      250_000,
    );
    assert.equal(calculateRefund({ amountCents: 500_000, startsAt, now: startMs - 3 * DAY_MS }), 250_000);
    assert.equal(calculateRefund({ amountCents: 500_000, startsAt, now: startMs - 2 * DAY_MS }), 250_000);
  });

  it('refunds 0% under 2 days before the event', () => {
    assert.equal(
      calculateRefund({ amountCents: 500_000, startsAt, now: startMs - (2 * DAY_MS - HOUR_MS) }),
      0,
    );
    assert.equal(calculateRefund({ amountCents: 500_000, startsAt, now: startMs - DAY_MS }), 0);
  });

  it('throws EVENT_STARTED once the event start instant is reached or passed', () => {
    for (const now of [startMs, startMs + 1000]) {
      assert.throws(
        () => calculateRefund({ amountCents: 500_000, startsAt, now }),
        (err) => err instanceof DomainError && err.code === 'EVENT_STARTED',
      );
    }
  });
});

for (const [repoName, makeRepository] of Object.entries({
  memory: createMemoryRepository,
  sqlite: createSqliteRepository,
})) {
  describe(`Build 8: refunds, expiry and waitlist (${repoName} repository)`, () => {
    let server;
    let baseUrl;
    let clock;
    let gateway;
    let repository;

    beforeEach(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
      clock = createTestClock('2026-12-01T12:00:00.000Z');
      gateway = createMockPaymentGateway({ delayMs: 5 });
      repository = makeRepository();
      server = createTicketingServer({
        repository,
        paymentGateway: gateway,
        authSecret: SECRET,
        clock,
        holdDurationMs: 10 * MINUTE_MS,
        offerDurationMs: 15 * MINUTE_MS,
      });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
      repository?.close?.();
    });

    async function call(method, path, { user, role = 'attendee', body } = {}) {
      const headers = {};
      if (user) headers.authorization = `Bearer ${tokenFor(user, role)}`;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }

    async function createPublishedTier({ startsAt = '2026-12-11T12:00:00.000Z', priceCents = 400_000, capacity = 2 } = {}) {
      const ev = await call('POST', '/api/events', {
        user: 'org-1',
        role: 'organizer',
        body: { title: 'Summit', city: 'Lagos', venue: 'Civic Centre', startsAt },
      });
      assert.equal(ev.status, 201);
      const tier = await call('POST', `/api/events/${ev.body.id}/tiers`, {
        user: 'org-1',
        role: 'organizer',
        body: { name: 'Standard', priceCents, capacity },
      });
      assert.equal(tier.status, 201);
      await call('POST', `/api/events/${ev.body.id}/publish`, { user: 'org-1', role: 'organizer' });
      return { event: ev.body, tier: tier.body };
    }

    describe('S09: cancel a paid booking and get a refund by policy', () => {
      it('refunds 100% when 10 days away, previews accurately, and releases seats once', async () => {
        const { event, tier } = await createPublishedTier({ startsAt: '2026-12-11T12:00:00.000Z', priceCents: 400_000, capacity: 2 });
        const booked = await call('POST', '/api/bookings', { user: 'ada', body: { tierId: tier.id, quantity: 2 } });
        await call('POST', `/api/bookings/${booked.body.reference}/pay`, { user: 'ada', body: { paymentToken: 'tok_success' } });

        const preview = await call('GET', `/api/bookings/${booked.body.reference}/refund`, { user: 'ada' });
        assert.equal(preview.status, 200);
        assert.equal(preview.body.refundCents, 800_000);
        assert.equal(preview.body.refundPercent, 100);

        const cancelled = await call('POST', `/api/bookings/${booked.body.reference}/cancel`, { user: 'ada' });
        assert.equal(cancelled.status, 200);
        assert.equal(cancelled.body.status, 'refunded');
        assert.equal(cancelled.body.refundCents, 800_000);
        assert.equal(gateway.refundCount, 1);

        const refreshed = await call('GET', `/api/events/${event.id}`);
        assert.equal(refreshed.body.tiers[0].seatsLeft, 2);
      });

      it('refunds 50% at 3 days away, and 0% (while still releasing seats) at 1 day away', async () => {
        const { event, tier } = await createPublishedTier({ startsAt: '2026-12-04T12:00:00.000Z', priceCents: 400_000, capacity: 2 });
        const b1 = await call('POST', '/api/bookings', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        await call('POST', `/api/bookings/${b1.body.reference}/pay`, { user: 'ada', body: { paymentToken: 'tok_success' } });

        const b2 = await call('POST', '/api/bookings', { user: 'bayo', body: { tierId: tier.id, quantity: 1 } });
        await call('POST', `/api/bookings/${b2.body.reference}/pay`, { user: 'bayo', body: { paymentToken: 'tok_success' } });

        // 3 days away -> 50%
        const c1 = await call('POST', `/api/bookings/${b1.body.reference}/cancel`, { user: 'ada' });
        assert.equal(c1.body.status, 'refunded');
        assert.equal(c1.body.refundCents, 200_000);

        // Advance 2 days -> now 1 day away -> 0%
        clock.advanceDays(2);
        const c2 = await call('POST', `/api/bookings/${b2.body.reference}/cancel`, { user: 'bayo' });
        assert.equal(c2.body.status, 'cancelled');
        assert.equal(c2.body.refundCents, 0);
        assert.equal(gateway.refundCount, 1); // no gateway refund issued for 0 cents

        const refreshed = await call('GET', `/api/events/${event.id}`);
        assert.equal(refreshed.body.tiers[0].seatsLeft, 2);
      });

      it('releases seats and refunds AT MOST ONCE even when 20 cancel requests race concurrently', async () => {
        const { event, tier } = await createPublishedTier({ capacity: 3, priceCents: 300_000 });
        // Book 1 seat by bayo so tier.sold = 2 (1 by bayo, 1 by ada). If ada's cancel double-released, sold would drop to 0!
        await call('POST', '/api/bookings', { user: 'bayo', body: { tierId: tier.id, quantity: 1 } });
        const adaBooking = await call('POST', '/api/bookings', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        await call('POST', `/api/bookings/${adaBooking.body.reference}/pay`, {
          user: 'ada',
          body: { paymentToken: 'tok_success' },
        });

        const attempts = await Promise.all(
          Array.from({ length: 20 }, () =>
            call('POST', `/api/bookings/${adaBooking.body.reference}/cancel`, { user: 'ada' }),
          ),
        );

        const successes = attempts.filter((r) => r.status === 200);
        const conflicts = attempts.filter((r) => r.status === 409 && r.body.error.code === 'INVALID_TRANSITION');
        assert.equal(successes.length, 1);
        assert.equal(conflicts.length, 19);
        assert.equal(gateway.refundCount, 1);

        const refreshed = await call('GET', `/api/events/${event.id}`);
        assert.equal(refreshed.body.tiers[0].seatsLeft, 2); // 3 capacity - 1 held by bayo = 2
      });
    });

    describe('S10: unpaid bookings expire and release seats', () => {
      it('expires a pending booking past hold time, frees seats, rejects late pay with BOOKING_EXPIRED, and leaves paid bookings intact', async () => {
        const { event, tier } = await createPublishedTier({ capacity: 2 });
        const unpaid = await call('POST', '/api/bookings', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        const paid = await call('POST', '/api/bookings', { user: 'bayo', body: { tierId: tier.id, quantity: 1 } });
        await call('POST', `/api/bookings/${paid.body.reference}/pay`, { user: 'bayo', body: { paymentToken: 'tok_success' } });

        assert.equal((await call('GET', `/api/events/${event.id}`)).body.tiers[0].seatsLeft, 0);

        // Advance past 10-minute hold
        clock.advanceMinutes(11);
        const sweep = await server.maintenance.runOnce();
        assert.equal(sweep.expiredBookings, 1);

        // Unpaid booking is cancelled and its 1 seat is back; paid booking is still paid.
        assert.equal((await call('GET', `/api/events/${event.id}`)).body.tiers[0].seatsLeft, 1);
        assert.equal((await call('GET', `/api/bookings/${paid.body.reference}`, { user: 'bayo' })).body.status, 'paid');
        assert.equal((await call('GET', `/api/bookings/${unpaid.body.reference}`, { user: 'ada' })).body.status, 'cancelled');

        const latePay = await call('POST', `/api/bookings/${unpaid.body.reference}/pay`, {
          user: 'ada',
          body: { paymentToken: 'tok_success' },
        });
        assert.equal(latePay.status, 409);
        assert.equal(latePay.body.error.code, 'BOOKING_EXPIRED');
      });
    });

    describe('S11 & S12: FIFO waitlist with timed offers that hold seats and cascade on expiry', () => {
      it('enforces NOT_SOLD_OUT and ALREADY_ON_WAITLIST', async () => {
        const { tier } = await createPublishedTier({ capacity: 1 });
        const earlyJoin = await call('POST', '/api/waitlist', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        assert.equal(earlyJoin.status, 409);
        assert.equal(earlyJoin.body.error.code, 'NOT_SOLD_OUT');

        await call('POST', '/api/bookings', { user: 'holder', body: { tierId: tier.id, quantity: 1 } });

        const firstJoin = await call('POST', '/api/waitlist', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        assert.equal(firstJoin.status, 201);
        assert.equal(firstJoin.body.position, 1);

        const repeatJoin = await call('POST', '/api/waitlist', { user: 'ada', body: { tierId: tier.id, quantity: 1 } });
        assert.equal(repeatJoin.status, 409);
        assert.equal(repeatJoin.body.error.code, 'ALREADY_ON_WAITLIST');
      });

      it('offers freed seats strictly A -> B -> C, holds the seat during the offer, rejects expired accept, and lets B claim & pay', async () => {
        const { event, tier } = await createPublishedTier({ capacity: 1, priceCents: 250_000 });
        const holder = await call('POST', '/api/bookings', { user: 'holder', body: { tierId: tier.id, quantity: 1 } });
        await call('POST', `/api/bookings/${holder.body.reference}/pay`, { user: 'holder', body: { paymentToken: 'tok_success' } });

        // Three people join in order A, B, C
        const entryA = (await call('POST', '/api/waitlist', { user: 'user-a', body: { tierId: tier.id, quantity: 1 } })).body;
        const entryB = (await call('POST', '/api/waitlist', { user: 'user-b', body: { tierId: tier.id, quantity: 1 } })).body;
        const entryC = (await call('POST', '/api/waitlist', { user: 'user-c', body: { tierId: tier.id, quantity: 1 } })).body;
        assert.deepEqual([entryA.position, entryB.position, entryC.position], [1, 2, 3]);

        // Holder cancels -> seat goes to A (not B or C), and is HELD so a passer-by cannot snipe it!
        await call('POST', `/api/bookings/${holder.body.reference}/cancel`, { user: 'holder' });

        const listA = (await call('GET', '/api/waitlist', { user: 'user-a' })).body.entries;
        const listB = (await call('GET', '/api/waitlist', { user: 'user-b' })).body.entries;
        const listC = (await call('GET', '/api/waitlist', { user: 'user-c' })).body.entries;
        assert.equal(listA[0].status, 'offered');
        assert.equal(listB[0].status, 'waiting');
        assert.equal(listC[0].status, 'waiting');

        // Seat is truly held: seatsLeft is 0 and a direct booking fails with SOLD_OUT
        assert.equal((await call('GET', `/api/events/${event.id}`)).body.tiers[0].seatsLeft, 0);
        const snipe = await call('POST', '/api/bookings', { user: 'sniper', body: { tierId: tier.id, quantity: 1 } });
        assert.equal(snipe.status, 409);
        assert.equal(snipe.body.error.code, 'SOLD_OUT');

        // A lets the 15-minute offer expire -> maintenance passes the seat to B!
        clock.advanceMinutes(16);
        const sweep = await server.maintenance.runOnce();
        assert.equal(sweep.expiredOffers, 1);

        // A tries to accept after expiry -> OFFER_EXPIRED
        const lateAcceptA = await call('POST', `/api/waitlist/${entryA.id}/accept`, { user: 'user-a' });
        assert.equal(lateAcceptA.status, 409);
        assert.equal(lateAcceptA.body.error.code, 'OFFER_EXPIRED');

        // B now holds the active offer while C is still waiting
        assert.equal((await call('GET', '/api/waitlist', { user: 'user-b' })).body.entries[0].status, 'offered');
        assert.equal((await call('GET', '/api/waitlist', { user: 'user-c' })).body.entries[0].status, 'waiting');

        // B accepts in time and pays!
        const acceptedB = await call('POST', `/api/waitlist/${entryB.id}/accept`, { user: 'user-b' });
        assert.equal(acceptedB.status, 200);
        assert.equal(acceptedB.body.entry.status, 'accepted');
        assert.equal(acceptedB.body.booking.status, 'pending');

        const paidB = await call('POST', `/api/bookings/${acceptedB.body.booking.reference}/pay`, {
          user: 'user-b',
          body: { paymentToken: 'tok_success' },
        });
        assert.equal(paidB.status, 200);
        assert.equal(paidB.body.status, 'paid');
      });
    });
  });
}
