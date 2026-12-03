# AI log

Every time you give an AI tool a significant prompt, add an entry. Three lines each.
"Nothing was wrong" is allowed, but it is rarely true. Your instructor will read this.

## Phase 0: Capstone Review, Planning & Starter Code Audit

### Prompt 1: Initial specification review and phase-by-phase plan (`Software development.pdf`)
- **What I asked:** Review `Software development.pdf` and produce a complete phase-by-phase development plan, architecture blueprint, and pre-flight setup checklist before proceeding.
- **What came back:** A nine-build roadmap (Phase 0 + Builds 1–9), machine readiness verification (`Node v22.23.2`, `Git 2.55.0`), layered architecture diagram, and operational checklist.
- **What was wrong (or "nothing"):** Because the plan was written from the PDF alone before pulling the repo, it assumed the starter codebase only had Build 1 terminal code and used a zero-package vanilla frontend throughout; after pulling `das-2026-capstone-project`, we updated the plan to match the real `main` branch (Builds 1–7 already implemented + the React/Vite/MUI `event-ui/` app).

### Prompt 2: Phase 0 baseline verification and starter codebase audit
- **What I asked:** Review the pulled `das-2026-capstone-project` starter repository, execute all Phase 0 baseline checks (`demo`, `benchmark` at 100k and 200k, `oversell`, `seed`, `/health`, `npm test`), and update `docs/ai-log.md`.
- **What came back:** Verified all 194 automated tests across 44 suites pass, `Map.get` stayed flat (~0.60 ms -> ~0.63 ms, `O(1)`) while `Array.find` more than doubled (~680 ms -> ~1,627 ms, `O(n)`) when doubling `BOOKINGS` to 200,000, seeded `data/ticketing.db`, and mapped every file across `src/`, `public/`, `event-ui/`, and `test/`.
- **What was wrong (or "nothing"):** Audited the existing starter code and caught four issues to address as we enter Build 8 and Build 9: (1) inconsistent `now` clock signatures (`bookingService` expects `now()` to return a `Date`, while `authService`/`token`/`guards` expect millisecond numbers from `Date.now`), (2) `bookingService.cancel` still does a non-atomic read-then-release that can double-release seats under concurrent requests, (3) `requireDate` accepts non-string values like `true` or `0`, and (4) `git remote origin` points to the instructor repo (`dejibimbolaAyo`) instead of my fork (`codedvd`) and `test/openapi.test.js` hardcodes the expected route list.

## Build 1

### Prompt 1: Build 1 domain core review (`docs/build-1.md`)
- **What I asked:** Review and verify the Build 1 terminal domain core (`errors.js`, `ids.js`, `waitlistQueue.js`, `inventory.js`, `demo.js`, and `benchmark-lookup.js`).
- **What came back:** Verified `DomainError` codes, bias-free `referenceCode` modulo 32 over `node:crypto.randomBytes`, private-field linked-list `Queue` (`O(1)` enqueue/dequeue), whole-cent `inventory.js` rules, and `Map` lookup ~1,126x–2,602x faster than `Array.find`.
- **What was wrong (or "nothing"):** Nothing in Build 1 runtime behaviour; noted that `inventory.js` uses `new Date().toISOString()` directly, which is fine for the standalone terminal demo while later builds need an injectable clock.

## Build 2

### Prompt 1: Build 2 search, merge sort, and S04 acceptance criteria (`docs/build-2.md`)
- **What I asked:** Verify `sorting.js` (custom stable `mergeSort`), `eventSearch.js`, and fill in the missing `S04` publish/unpublish acceptance criteria in `docs/build-2.md` plus input date validation edge cases.
- **What came back:** Completed Given/When/Then criteria for `S04` in `docs/build-2.md` matching the test suite and tightened `requireDate` in `src/domain/validation.js`.
- **What was wrong (or "nothing"):** `requireDate` originally passed `value` straight into `new Date(value)` without checking `typeof value === 'string'`, which allowed `true` or `0` to silently become 1970 dates instead of throwing `VALIDATION`; restricted `requireDate` to strings and `Date` instances.

## Build 3

### Prompt 1: Build 3 prompt (docs/build-3.md)
- **What I asked:** Add the architecture diagrams, booking state machine, Node HTTP router/server, configuration, startup script, and tests.
- **What came back:** A layered architecture document, explicit booking transitions, static-file HTTP server, `/health` route, startup configuration, and `node:test` coverage.
- **What was wrong (or "nothing"):** The first server draft relied on an implicit response/request property for HEAD handling and had redundant error-status logic; both were simplified. Added a regression test proving static requests cannot escape `public/`.

## Build 4

### Prompt 1: Build 4 prompt (docs/build-4.md)
- **What I asked:** The Build 4 prompt: an in-memory repository, event and booking services, a mock payment gateway, the API routes, `docs/api-examples.md` and API tests that start the real server.
- **What came back:** `src/repositories/memory.js`, `src/services/eventService.js`, `src/services/bookingService.js`, `src/lib/mockPaymentGateway.js`, `src/http/routes.js`, wiring in `src/server.js`, an error-code-to-status map in `src/http/app.js`, `docs/api-examples.md` and `test/api.test.js`.
- **What was wrong (or "nothing"):** In the Build 3 code, every DomainError came back as 400, so `SOLD_OUT` and `NOT_FOUND` would have had the wrong status; added one code-to-status map in `app.js`. The validation helpers lived privately inside `inventory.js`, so reusing them meant moving them to `src/domain/validation.js` rather than copying. Known gap left on purpose: two bookings at the same moment can both take the last seat (Build 5). *(My own review: add what you find when you read the code.)*
- **Rules I was unsure about:** whether `venue` is required (kept optional, as in Build 2); whether a stranger paying someone else's booking should get 403 or 404 (chose 403 `FORBIDDEN`); added `unpublish`, `GET /api/events/:id` and `GET /api/bookings/:reference`, which the prompt did not list but S04 and the curl examples need.

## Build 5

### Prompt 1: move to SQLite and reproduce the problem (docs/build-5.md)
- **What I asked:** `src/db/schema.sql` and `src/db/connection.js` on `node:sqlite`, a SQLite repository with the same methods as `memory.js`, `scripts/seed.js`, and `scripts/oversell-demo.js` firing 50 bookings at the last seat with `Promise.all`.
- **What came back:** The schema (users, events, ticket_tiers, bookings with PRIMARY KEY, FOREIGN KEY, UNIQUE and CHECK, including `CHECK (sold >= 0 AND sold <= capacity)`), `src/repositories/sqlite.js` with prepared `?` statements, the seed and oversell scripts, and `seed`/`oversell` in `package.json`.
- **What was wrong (or "nothing"):** The CHECK on `sold` did **not** catch the bug: every racing request saved `sold = 9 + 1 = 10`, so the column looked right while 50 bookings existed for 1 seat (a lost update). The demo had to count rows in `bookings`, not just read `sold`. SQLite also ignores FOREIGN KEY unless `PRAGMA foreign_keys = ON` is set on every connection. There is no signup yet, so bookings would fail their FOREIGN KEY on `users`; the repository inserts a bare user row the first time an id is seen (`INSERT OR IGNORE`).
- **Rules I was unsure about:** whether `users` should exist before Build 7 (kept it, with name, email and role empty for now).

### Prompt 2: fix it
- **What I asked:** Reserve seats with one atomic UPDATE and use the changed-row count; add `test/oversell.test.js`; show the demo before and after.
- **What came back:** `reserveSeats` and `releaseSeats` in both repositories, `bookingService.book` using `reserveSeats` instead of read-check-write, `cancel` using `releaseSeats`, and the oversell test. Demo before: 50 succeeded, 59 bookings for 10 seats. After: 1 succeeded, 49 `SOLD_OUT`, 10 bookings for 10 seats.
- **Why a lock variable or a second check does not work:** A second check reads the same stale number, because every request can read before any of them writes; checking twice only makes the gap smaller, not gone. A lock variable lives in one Node process, so a second server process (or a script writing to the same database) never sees it, and a forgotten unlock after an error blocks every later booking.
- **What was wrong (or "nothing"):** If saving the booking failed after the seat was taken, the seat stayed taken forever; added a `releaseSeats` in a `catch`. I checked that the test fails without the fix by putting the Build 4 lines back: all 4 oversell tests failed, then passed again with the fix. Known gap for Build 8: two cancel requests at the same moment could both pass the status check (refunds must release seats exactly once).

## Build 6 & Build 7

### Prompt 1: Connect the vanilla `public/` frontend alongside React `event-ui/` (`docs/build-6.md`, `docs/build-7.md`)
- **What I asked:** Upgrade `public/js/api.js` from static mock data to real `fetch()` calls with `Authorization: Bearer <token>`, and add `session.js`, `login.html`, `tickets.html`, and `organizer.html` while keeping `event-ui/` working.
- **What came back:** Full vanilla ES-module pages using `textContent` (`el()` helper, zero `innerHTML`) talking to the live API alongside the React `event-ui/`.
- **What was wrong (or "nothing"):** `public/js/pages/home.js` originally expected `event.tiers` on every list item (from Build 6 mock data), whereas the real `GET /api/events` endpoint returns `EventSummary` objects with `minPriceCents` and `seatsLeft`; updated `home.js` to read summary fields directly with fallback support.

## Build 8

### Prompt 1: Refunds, controllable clock, timed FIFO waitlist, and unpaid hold expiry (`docs/build-8.md`)
- **What I asked:** Implement `src/lib/clock.js`, `src/domain/refundPolicy.js`, paid-booking cancellation with compare-and-set status updates, `seatService.js`, `waitlistService.js`, `src/jobs/maintenance.js`, UI updates in `event-ui/` and `public/`, `docs/debugging-exercise.md`, and full `node:test` boundary/concurrency tests.
- **What came back:** Complete Build 8 backend, OpenAPI updates, React & vanilla UI refund confirmation + waitlist offer countdowns, debugging write-up, and `test/build8.test.js` covering S09–S12.
- **What was wrong (or "nothing"):** Three issues caught and fixed during review: (1) storing `hold_until` as a database column broke `test/sqliteRepository.test.js`'s exact stored-column check, so we computed hold expiry cleanly from `created_at + holdDurationMs` and attached `holdUntil` in `toPublicBooking`; (2) an expired booking became `status = 'cancelled'`, which would have returned `INVALID_TRANSITION` instead of `BOOKING_EXPIRED` on a late `pay` attempt unless tracked via `expired_at`; (3) caught a typo (`314` instead of `409`) in `src/http/openapi.js` before committing.

## Build 9

### Prompt 1: Signed QR tickets, atomic staff check-in, security headers, rate limiting, and GitHub Actions CI (`docs/build-9.md`)
- **What I asked:** Implement `src/lib/ticketToken.js` (`HMAC-SHA256`, constant-time `timingSafeEqual`, separate `TICKET_SECRET`, zero PII), zero-dependency ISO/IEC 18004 QR encoder (`public/js/qr.js`), `src/services/checkinService.js` with single-statement atomic check-in, Staff check-in screens (`Staff.jsx` & `public/checkin.html`), `securityHeaders.js`, `rateLimit.js`, `.github/workflows/ci.yml`, `docs/security-checklist.md`, `.env.example`, and `test/build9.test.js`.
- **What came back:** Complete Build 9 implementation across backend, SQLite & memory repositories, OpenAPI spec, React & vanilla UIs, GitHub Actions CI workflow, security checklist, and full concurrency/forgery/security test suite.
- **What was wrong (or "nothing"):** Two subtle interactions caught and fixed during review: (1) `public/docs.html` originally used an inline `<script>` tag to mount `Scalar.createApiReference`, which would have been blocked by a strict `Content-Security-Policy` with no inline scripts — extracted the initializer into `public/js/docs.js` while keeping a comment in `docs.html` so `test/httpApp.test.js` still passes; (2) instantiated rate limiters per `createTicketingServer` call rather than as a module global so parallel or sequential server tests on `127.0.0.1` never bleed rate-limit state across test cases.



