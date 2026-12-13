import { DatabaseSync } from 'node:sqlite';

function migrateColumns(db: DatabaseSync) {
  writeTransaction(db, () => {
    const columns = db.prepare('PRAGMA table_info(events)').all() as { name: string }[];
    const existing = new Set(columns.map(({ name }) => name));
    if (!existing.has('kind')) {
      db.exec("ALTER TABLE events ADD COLUMN kind TEXT NOT NULL DEFAULT 'live' CHECK (kind IN ('live', 'movie'))");
    }
    if (!existing.has('runtime_minutes')) {
      db.exec(`ALTER TABLE events ADD COLUMN runtime_minutes INTEGER
        CHECK (runtime_minutes IS NULL OR (kind = 'movie' AND runtime_minutes BETWEEN 1 AND 600))`);
    }
    if (!existing.has('title_code')) {
      db.exec(`ALTER TABLE events ADD COLUMN title_code TEXT
        CHECK (title_code IS NULL OR (kind = 'movie' AND length(title_code) BETWEEN 1 AND 40))`);
    }
    const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all() as { name: string }[];
    if (!bookingColumns.some(({ name }) => name === 'seat_allocation')) {
      db.exec('ALTER TABLE bookings ADD COLUMN seat_allocation TEXT CHECK (seat_allocation IS NULL OR json_valid(seat_allocation))');
    }
    db.exec('CREATE INDEX IF NOT EXISTS events_catalog_by_kind ON events (kind, date_time, id) WHERE deleted_at IS NULL');
  });
}

export function openDatabase(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'admin'))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        event_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        venue TEXT NOT NULL,
        category TEXT NOT NULL,
        date_time TEXT NOT NULL,
        ticket_price_cents INTEGER NOT NULL CHECK (ticket_price_cents BETWEEN 0 AND 100000000),
        seats_available INTEGER NOT NULL CHECK (seats_available BETWEEN 0 AND 1000000),
        description TEXT,
        image_key TEXT,
        deleted_at TEXT
      ) STRICT;

      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        tickets INTEGER NOT NULL CHECK (tickets BETWEEN 1 AND 1000000),
        total_price_cents INTEGER NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        booked_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled'))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS checkout_quotes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        total_price_cents INTEGER NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        expires_at TEXT NOT NULL,
        details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
        booking_id TEXT UNIQUE REFERENCES bookings (id),
        CHECK ((booking_id IS NULL) = (details_json IS NOT NULL))
      ) STRICT;

      CREATE INDEX IF NOT EXISTS unclaimed_quotes_by_expiration
        ON checkout_quotes (expires_at) WHERE booking_id IS NULL;

      CREATE TABLE IF NOT EXISTS payment_holds (
        id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        tickets INTEGER NOT NULL CHECK (tickets BETWEEN 1 AND 1000000),
        total_price_cents INTEGER NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        amount_minor INTEGER NOT NULL CHECK (amount_minor = total_price_cents * 85),
        provider TEXT NOT NULL CHECK (provider IN ('free', 'simulator', 'razorpay')),
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled', 'failed')),
        seat_allocation TEXT CHECK (seat_allocation IS NULL OR json_valid(seat_allocation)),
        method TEXT CHECK (method IS NULL OR method IN ('upi', 'card')),
        order_id TEXT,
        payment_reference TEXT,
        booking_id TEXT UNIQUE REFERENCES bookings (id),
        UNIQUE (provider, order_id),
        UNIQUE (provider, payment_reference),
        CHECK ((amount_minor = 0) = (provider = 'free')),
        CHECK ((method IS NULL) = (order_id IS NULL)),
        CHECK ((status = 'confirmed') = (booking_id IS NOT NULL)),
        CHECK ((status = 'confirmed' AND provider != 'free') = (payment_reference IS NOT NULL))
      ) STRICT;

      CREATE UNIQUE INDEX IF NOT EXISTS one_payment_hold_per_event
        ON payment_holds (event_id, user_id) WHERE status = 'held';
      CREATE INDEX IF NOT EXISTS active_payment_holds_by_expiration
        ON payment_holds (expires_at) WHERE status = 'held';
      CREATE INDEX IF NOT EXISTS active_legacy_payment_holds
        ON payment_holds (expires_at) WHERE status = 'held' AND provider = 'razorpay';

      CREATE TABLE IF NOT EXISTS live_section_inventory (
        event_id TEXT PRIMARY KEY REFERENCES events (id),
        floor INTEGER NOT NULL CHECK (floor >= 0),
        front INTEGER NOT NULL CHECK (front >= 0),
        balcony INTEGER NOT NULL CHECK (balcony >= 0)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS movie_layouts (
        event_id TEXT PRIMARY KEY REFERENCES events (id),
        slot_count INTEGER NOT NULL CHECK (slot_count BETWEEN 0 AND 1000000)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS movie_seat_blocks (
        event_id TEXT NOT NULL REFERENCES movie_layouts (event_id) ON DELETE CASCADE,
        first_slot INTEGER NOT NULL CHECK (first_slot BETWEEN 1 AND 1000000),
        last_slot INTEGER NOT NULL CHECK (last_slot BETWEEN first_slot AND 1000000),
        purpose TEXT NOT NULL CHECK (purpose IN ('booked', 'legacy', 'removed')),
        booking_id TEXT REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
        PRIMARY KEY (event_id, first_slot),
        CHECK ((purpose = 'booked') = (booking_id IS NOT NULL))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS movie_hold_blocks (
        event_id TEXT NOT NULL REFERENCES movie_layouts (event_id) ON DELETE CASCADE,
        first_slot INTEGER NOT NULL CHECK (first_slot BETWEEN 1 AND 1000000),
        last_slot INTEGER NOT NULL CHECK (last_slot BETWEEN first_slot AND 1000000),
        hold_id TEXT NOT NULL REFERENCES payment_holds (id) DEFERRABLE INITIALLY DEFERRED,
        PRIMARY KEY (event_id, first_slot)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS movie_hold_blocks_by_hold ON movie_hold_blocks (hold_id);
      CREATE VIEW IF NOT EXISTS movie_unavailable_blocks AS
        SELECT event_id, first_slot, last_slot FROM movie_seat_blocks
        UNION ALL
        SELECT event_id, first_slot, last_slot FROM movie_hold_blocks;

      CREATE INDEX IF NOT EXISTS movie_blocks_by_purpose
        ON movie_seat_blocks (event_id, purpose, first_slot);
      CREATE INDEX IF NOT EXISTS movie_blocks_by_booking
        ON movie_seat_blocks (booking_id) WHERE booking_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS bookings_by_user ON bookings (user_id, booked_at DESC, id);
      CREATE INDEX IF NOT EXISTS bookings_confirmed_by_event ON bookings (event_id) WHERE status = 'confirmed';
      CREATE INDEX IF NOT EXISTS events_catalog ON events (date_time, id) WHERE deleted_at IS NULL;
    `);
    migrateColumns(db);
    db.function('fold_case', { deterministic: true }, (value) => String(value).toLowerCase());
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function writeTransaction<T>(db: DatabaseSync, write: () => T): T {
  // Take the writer lock before reading current inventory so competing processes cannot share a snapshot.
  return transaction(db, 'BEGIN IMMEDIATE', write);
}

export function readTransaction<T>(db: DatabaseSync, read: () => T): T {
  return transaction(db, 'BEGIN', read);
}

function transaction<T>(db: DatabaseSync, begin: 'BEGIN' | 'BEGIN IMMEDIATE', action: () => T): T {
  db.exec(begin);
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
