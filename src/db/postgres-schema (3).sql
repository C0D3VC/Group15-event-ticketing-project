-- Build 5: the database schema. Run by src/db/connection.js every time it
-- opens a database. Every statement is IF NOT EXISTS, so running it again on a
-- database that already has data changes nothing.
--
-- The rules that must never be broken live here as constraints, so even a bug
-- in the JavaScript cannot store a booking for a tier that does not exist, or
-- sell more seats than a tier has.

-- Build 7/9: people sign up with an email and password. The password is stored
-- only as a scrypt hash, never as text. connection.js adds columns to databases
-- created in earlier builds.
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  name           TEXT,
  email          TEXT UNIQUE,
  role           TEXT CHECK (role IN ('organizer', 'attendee', 'staff')),
  password_hash  TEXT,
  created_at     TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);

CREATE TABLE IF NOT EXISTS events (
  id            TEXT PRIMARY KEY,
  organizer_id  TEXT NOT NULL REFERENCES users (id),
  title         TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  city          TEXT NOT NULL CHECK (char_length(btrim(city)) > 0),
  venue         TEXT NOT NULL DEFAULT '',
  starts_at     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published'))
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id           TEXT PRIMARY KEY,
  event_id     TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  -- Money is always whole cents.
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  capacity     INTEGER NOT NULL CHECK (capacity >= 1),
  sold         INTEGER NOT NULL DEFAULT 0,
  -- The last line of defence against overselling.
  CHECK (sold >= 0 AND sold <= capacity)
);

CREATE TABLE IF NOT EXISTS bookings (
  id            TEXT PRIMARY KEY,
  reference     TEXT NOT NULL UNIQUE,
  user_id       TEXT NOT NULL REFERENCES users (id),
  event_id      TEXT NOT NULL REFERENCES events (id),
  tier_id       TEXT NOT NULL REFERENCES ticket_tiers (id),
  quantity      INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
  status        TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded', 'checked_in')),
  charge_id     TEXT,
  refund_id     TEXT,
  refund_cents  INTEGER CHECK (refund_cents IS NULL OR refund_cents >= 0),
  created_at    TEXT NOT NULL,
  paid_at       TEXT,
  cancelled_at  TEXT,
  expired_at    TEXT,
  checked_in_at TEXT
);

-- Build 8: first-in-first-out waitlist with timed seat offers.
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users (id),
  event_id           TEXT NOT NULL REFERENCES events (id),
  tier_id            TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  quantity           INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  status             TEXT NOT NULL CHECK (status IN ('waiting', 'offered', 'accepted', 'expired', 'cancelled')),
  created_at         TEXT NOT NULL,
  offered_at         TEXT,
  offer_expires_at   TEXT,
  booking_reference  TEXT
);

CREATE INDEX IF NOT EXISTS ticket_tiers_event_id ON ticket_tiers (event_id);
CREATE INDEX IF NOT EXISTS bookings_tier_id ON bookings (tier_id);
CREATE INDEX IF NOT EXISTS bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS bookings_status_created ON bookings (status, created_at);
CREATE INDEX IF NOT EXISTS waitlist_entries_tier_status ON waitlist_entries (tier_id, status);
CREATE INDEX IF NOT EXISTS waitlist_entries_user_id ON waitlist_entries (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_active_user_tier
  ON waitlist_entries (tier_id, user_id)
  WHERE status IN ('waiting', 'offered');

-- Idempotent upgrades for databases created by earlier application versions.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_cents INTEGER;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS expired_at TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checked_in_at TEXT;
