import { DatabaseSync } from 'node:sqlite';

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

      CREATE INDEX IF NOT EXISTS bookings_by_user ON bookings (user_id, booked_at DESC, id);
      CREATE INDEX IF NOT EXISTS bookings_confirmed_by_event ON bookings (event_id) WHERE status = 'confirmed';
      CREATE INDEX IF NOT EXISTS events_catalog ON events (date_time, id) WHERE deleted_at IS NULL;
    `);
    db.function('fold_case', { deterministic: true }, (value) => String(value).toLowerCase());
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function writeTransaction<T>(db: DatabaseSync, write: () => T): T {
  // Take the writer lock before reading current inventory so competing processes cannot share a snapshot.
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
