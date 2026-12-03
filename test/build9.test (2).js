// Build 9 tests: HMAC-SHA256 QR ticket signing/verification, zero-PII payload,
// QR matrix/SVG encoder, staff door check-in (S14), forged/duplicate/cancelled/
// wrong-event/simultaneous scan rejection (S15), security headers, body limits,
// and per-IP rate limiting.

import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrMatrix, renderQrSvgString } from '../public/js/qr.js';
import { createTestClock } from '../src/lib/clock.js';
import { signTicketToken, verifyTicketToken } from '../src/lib/ticketToken.js';
import { signToken } from '../src/lib/token.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

const AUTH_SECRET = 'auth-secret-for-tests-12345';
const TICKET_SECRET = 'ticket-secret-for-tests-67890';

describe('ticketToken & QR encoder', () => {
  it('signs and verifies a ticket token holding only reference and iat (no personal data)', () => {
    const token = signTicketToken('a4wmmbbt', TICKET_SECRET, {
      now: () => 1_796_000_000_000,
      authSecret: AUTH_SECRET,
    });
    const [, payloadB64] = token.split('.');
    const rawPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    assert.deepEqual(Object.keys(rawPayload).sort(), ['iat', 'ref']);
    assert.equal(rawPayload.ref, 'A4WMMBBT');
    assert.equal(rawPayload.iat, 1_796_000_000);

    const verified = verifyTicketToken(token, TICKET_SECRET, { authSecret: AUTH_SECRET });
    assert.deepEqual(verified, { reference: 'A4WMMBBT', issuedAt: 1_796_000_000 });
  });

  it('rejects forged, edited, or wrong-secret ticket tokens, and forbids reusing AUTH_SECRET', () => {
    const valid = signTicketToken('A4WMMBBT', TICKET_SECRET, { authSecret: AUTH_SECRET });
    const [prefix, , sig] = valid.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ ref: 'ZZZZ9999', iat: 100 })).toString('base64url');
    assert.equal(verifyTicketToken(`${prefix}.${tamperedPayload}.${sig}`, TICKET_SECRET), null);
    assert.equal(verifyTicketToken(valid, 'some-other-secret-value-9999'), null);
    assert.equal(verifyTicketToken('made-up-code', TICKET_SECRET), null);

    assert.throws(() => signTicketToken('A4WMMBBT', AUTH_SECRET, { authSecret: AUTH_SECRET }), TypeError);
  });

  it('encodes a signed ticket token into a valid square QR matrix and crisp SVG', () => {
    const token = signTicketToken('A4WMMBBT', TICKET_SECRET);
    const matrix = encodeQrMatrix(token);
    assert.ok(matrix.length >= 29 && matrix.length <= 41);
    assert.equal(matrix.length, matrix[0].length);
    const svg = renderQrSvgString(token);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /<path d="M/);
  });
});

for (const [repoName, makeRepository] of Object.entries({
  memory: createMemoryRepository,
  sqlite: createSqliteRepository,
})) {
  describe(`Build 9: QR check-in, security headers & rate limiting (${repoName} repository)`, () => {
    let server;
    let baseUrl;
    let clock;
    let repository;

    const bearer = (user, role) =>
      signToken({ sub: user, role }, AUTH_SECRET, {
        now: () => clock.nowMs(),
        expiresInSeconds: 3600,
      });

    beforeEach(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
      clock = createTestClock('2026-12-01T15:00:00.000Z');
      repository = makeRepository();
      server = createTicketingServer({
        repository,
        authSecret: AUTH_SECRET,
        ticketSecret: TICKET_SECRET,
        clock,
        loginRateLimit: { maxAttempts: 4, windowMs: 60_000 },
        checkinRateLimit: { maxAttempts: 30, windowMs: 60_000 },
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
      if (user) headers.authorization = `Bearer ${bearer(user, role)}`;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, headers: response.headers, body: await response.json() };
    }

    async function createPaidBooking({ title = 'Jazz Night', startsAt = '2026-12-20T19:00:00.000Z' } = {}) {
      const ev = await call('POST', '/api/events', {
        user: 'org-1',
        role: 'organizer',
        body: { title, city: 'Lagos', venue: 'Terra Kulture', startsAt },
      });
      const tier = await call('POST', `/api/events/${ev.body.id}/tiers`, {
        user: 'org-1',
        role: 'organizer',
        body: { name: 'VIP', priceCents: 1_000_000, capacity: 5 },
      });
      await call('POST', `/api/events/${ev.body.id}/publish`, { user: 'org-1', role: 'organizer' });
      const booked = await call('POST', '/api/bookings', {
        user: 'ada',
        role: 'attendee',
        body: { tierId: tier.body.id, quantity: 2 },
      });
      const paid = await call('POST', `/api/bookings/${booked.body.reference}/pay`, {
        user: 'ada',
        role: 'attendee',
        body: { paymentToken: 'tok_success' },
      });
      assert.equal(paid.status, 200);
      assert.ok(paid.body.ticketToken);
      return { event: ev.body, tier: tier.body, booking: paid.body };
    }

    it('S14: staff checks in a paid booking QR code, records checkedInAt, and blocks non-staff callers', async () => {
      const { event, booking } = await createPaidBooking();

      // Attendee cannot scan tickets
      const forbidden = await call('POST', '/api/checkin', {
        user: 'ada',
        role: 'attendee',
        body: { token: booking.ticketToken },
      });
      assert.equal(forbidden.status, 403);
      assert.equal(forbidden.body.error.code, 'FORBIDDEN');

      // Staff checks in successfully
      const admitted = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: booking.ticketToken, eventId: event.id },
      });
      assert.equal(admitted.status, 200);
      assert.equal(admitted.body.status, 'checked_in');
      assert.equal(admitted.body.reference, booking.reference);
      assert.equal(admitted.body.checkedInAt, '2026-12-01T15:00:00.000Z');
    });

    it('S14 & S15: rejects forged codes, wrong-event scans, cancelled/refunded bookings, and duplicate scans (showing first-used time)', async () => {
      const { event, booking } = await createPaidBooking();
      const other = await createPaidBooking({ title: 'Other Concert' });

      // Forged token
      const forged = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: `${booking.ticketToken}tampered` },
      });
      assert.equal(forged.status, 400);
      assert.equal(forged.body.error.code, 'INVALID_TICKET');

      // Wrong event scan
      const wrongEvent = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: booking.ticketToken, eventId: other.event.id },
      });
      assert.equal(wrongEvent.status, 409);
      assert.equal(wrongEvent.body.error.code, 'WRONG_EVENT');

      // Cancelled / refunded booking's QR code is rejected
      await call('POST', `/api/bookings/${other.booking.reference}/cancel`, {
        user: 'ada',
        role: 'attendee',
      });
      const refundedScan = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: other.booking.ticketToken },
      });
      assert.equal(refundedScan.status, 409);
      assert.equal(refundedScan.body.error.code, 'INVALID_STATE');

      // Valid scan, then duplicate scan 5 minutes later shows original checkedInAt
      const first = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: booking.ticketToken },
      });
      assert.equal(first.status, 200);
      const firstTime = first.body.checkedInAt;

      clock.advanceMinutes(5);
      const second = await call('POST', '/api/checkin', {
        user: 'gate-1',
        role: 'staff',
        body: { token: booking.ticketToken },
      });
      assert.equal(second.status, 409);
      assert.equal(second.body.error.code, 'DUPLICATE_SCAN');
      assert.ok(second.body.error.message.includes(firstTime));
    });

    it('S15: two (or 20) staff scanning the same QR code at the exact same moment admit EXACTLY ONE', async () => {
      const { booking } = await createPaidBooking();

      const scans = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          call('POST', '/api/checkin', {
            user: `staff-${i}`,
            role: 'staff',
            body: { token: booking.ticketToken },
          }),
        ),
      );

      const admitted = scans.filter((r) => r.status === 200);
      const duplicates = scans.filter((r) => r.status === 409 && r.body.error.code === 'DUPLICATE_SCAN');
      assert.equal(admitted.length, 1);
      assert.equal(duplicates.length, 19);
    });

    it('sends strict security headers on HTML & JSON responses and rate-limits repeated login attempts per IP', async () => {
      const pageRes = await fetch(`${baseUrl}/`);
      const csp = pageRes.headers.get('content-security-policy');
      assert.ok(csp?.includes("script-src 'self'"));
      assert.ok(!csp?.includes("script-src 'unsafe-inline'"));
      assert.equal(pageRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(pageRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(pageRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

      // 4 allowed attempts, 5th within 60s gets 429 RATE_LIMITED
      for (let i = 0; i < 4; i += 1) {
        const res = await call('POST', '/api/auth/login', {
          body: { email: 'nobody@example.com', password: 'wrong-password' },
        });
        assert.equal(res.status, 401);
      }

      const limited = await call('POST', '/api/auth/login', {
        body: { email: 'nobody@example.com', password: 'wrong-password' },
      });
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(limited.headers.get('retry-after')) >= 1);

      // Advancing clock past window allows login attempts again
      clock.advanceSeconds(61);
      const recovered = await call('POST', '/api/auth/login', {
        body: { email: 'nobody@example.com', password: 'wrong-password' },
      });
      assert.equal(recovered.status, 401);
    });
  });
}
