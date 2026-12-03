# Build 8 Debugging Exercise Write-Up: Double Seat Release & Double Refund Under Concurrent Cancellation

## 1. Symptom Observed

In the Build 5 implementation of `bookingService.cancel`, cancelling a booking performed three separate steps with `await` boundaries between them:

1. Read the booking (`const booking = await getOwnBooking(actorId, reference)`).
2. Check its status in JavaScript (`assertTransition(booking.status, 'cancelled')`).
3. Release the seats (`await repository.releaseSeats(booking.tierId, booking.quantity)`) and write the updated booking (`await repository.updateBooking(...)`).

When an attendee double-clicked **Cancel** (or retried on a slow connection while the mock payment gateway was processing a refund), two `POST /api/bookings/:reference/cancel` requests arrived concurrently. Both requests read `booking.status === 'paid'`, both passed `assertTransition`, both decremented `ticket_tiers.sold`, and both called `paymentGateway.refund`. As a result, cancelling a 1-seat booking freed **2** seats — silently stealing another attendee's reserved seat and enabling overselling again.

## 2. Hypothesis

The bug is a classic **Time-of-Check to Time-of-Use (TOCTOU)** race condition: checking `booking.status` in JavaScript does not prevent a second request from reading the same stale row before the first request updates `status` to `'cancelled'` or `'refunded'`.

## 3. Minimal Reproduction Test

In [test/build8.test.js](../test/build8.test.js), we reproduced the bug deterministically without `sleep` flakiness:
1. Created a tier with `capacity = 3`.
2. `bayo` booked 1 seat and `ada` booked & paid for 1 seat (`sold = 2`, `seatsLeft = 1`).
3. Configured `createMockPaymentGateway({ delayMs: 5 })` and fired **20 simultaneous** `POST /api/bookings/:reference/cancel` requests via `Promise.all`.
4. Under read-then-write, multiple requests passed `status === 'paid'`, dropping `sold` from `2` down to `0` (`seatsLeft = 3` even though `bayo` still held a ticket!).

## 4. Root Cause & Atomic Fix

Just like `reserveSeats` in Build 5, the check and state change must happen in **one atomic compare-and-set (`CAS`) statement** inside the repository (`transitionBookingStatus`):

```sql
UPDATE bookings
SET status = ?,
    refund_cents = COALESCE(?, refund_cents),
    cancelled_at = COALESCE(?, cancelled_at)
WHERE reference = ? AND status = ?
```

- SQLite executes this `UPDATE` atomically and reports `result.changes`.
- **Exactly one** racing request sees `changes === 1` and transitions the row from `'paid'` to `'refunded'` (or `'cancelled'`).
- The remaining 19 requests see `changes === 0` because `status` is no longer `'paid'`, and immediately throw `DomainError('INVALID_TRANSITION')` **before** touching `releaseSeats` or `paymentGateway.refund`.

## 5. Verification

Running `npm test` executes the 20-way concurrent cancellation test against both the in-memory and SQLite repositories:
- **1** request returns `200` (`refunded`),
- **19** requests return `409 INVALID_TRANSITION`,
- `gateway.refundCount === 1`, and
- `seatsLeft === 2` (`bayo`'s seat remains intact).
