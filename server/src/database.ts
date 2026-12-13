import { Pool, types } from 'pg';
import type { CustomTypesConfig } from 'pg';

export type Database = Pool;
export type Queryable = Pick<Pool, 'query'>;

interface DatabaseOptions {
  schema?: string;
}

const WRITE_LOCK_NAMESPACE = 0x4147544b;
const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

const databaseTypes: CustomTypesConfig = {
  getTypeParser(oid, format) {
    if (oid !== types.builtins.INT8 || format === 'binary') return types.getTypeParser(oid, format);
    return (value: string) => {
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed)) throw new RangeError('Database integer is outside the safe JavaScript range.');
      return parsed;
    };
  },
};

const migrations = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'admin'))
      );

      CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        event_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        venue TEXT NOT NULL,
        category TEXT NOT NULL,
        date_time TEXT COLLATE "C" NOT NULL,
        ticket_price_cents INTEGER NOT NULL CHECK (ticket_price_cents BETWEEN 0 AND 100000000),
        seats_available INTEGER NOT NULL CHECK (seats_available BETWEEN 0 AND 1000000),
        description TEXT,
        image_key TEXT,
        deleted_at TEXT COLLATE "C",
        kind TEXT NOT NULL DEFAULT 'live' CHECK (kind IN ('live', 'movie')),
        runtime_minutes INTEGER CHECK (runtime_minutes IS NULL OR (kind = 'movie' AND runtime_minutes BETWEEN 1 AND 600)),
        title_code TEXT CHECK (title_code IS NULL OR (kind = 'movie' AND length(title_code) BETWEEN 1 AND 40))
      );

      CREATE TABLE bookings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        tickets INTEGER NOT NULL CHECK (tickets BETWEEN 1 AND 1000000),
        total_price_cents BIGINT NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        booked_at TEXT COLLATE "C" NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
        seat_allocation TEXT CHECK (seat_allocation IS NULL OR seat_allocation::json IS NOT NULL)
      );

      CREATE TABLE checkout_quotes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        total_price_cents BIGINT NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        expires_at TEXT COLLATE "C" NOT NULL,
        details_json TEXT CHECK (details_json IS NULL OR details_json::json IS NOT NULL),
        booking_id TEXT UNIQUE REFERENCES bookings (id),
        CHECK ((booking_id IS NULL) = (details_json IS NOT NULL))
      );

      CREATE INDEX unclaimed_quotes_by_expiration
        ON checkout_quotes (expires_at) WHERE booking_id IS NULL;

      CREATE TABLE payment_holds (
        id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id),
        tickets INTEGER NOT NULL CHECK (tickets BETWEEN 1 AND 1000000),
        total_price_cents BIGINT NOT NULL CHECK (total_price_cents BETWEEN 0 AND 100000000000000),
        amount_minor BIGINT NOT NULL CHECK (amount_minor = total_price_cents * 85),
        provider TEXT NOT NULL CHECK (provider IN ('free', 'simulator', 'razorpay')),
        expires_at TEXT COLLATE "C" NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled', 'failed')),
        seat_allocation TEXT CHECK (seat_allocation IS NULL OR seat_allocation::json IS NOT NULL),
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
      );

      CREATE UNIQUE INDEX one_payment_hold_per_event
        ON payment_holds (event_id, user_id) WHERE status = 'held';
      CREATE INDEX active_payment_holds_by_expiration
        ON payment_holds (expires_at) WHERE status = 'held';
      CREATE INDEX active_legacy_payment_holds
        ON payment_holds (expires_at) WHERE status = 'held' AND provider = 'razorpay';

      CREATE TABLE live_section_inventory (
        event_id TEXT PRIMARY KEY REFERENCES events (id),
        floor INTEGER NOT NULL CHECK (floor >= 0),
        front INTEGER NOT NULL CHECK (front >= 0),
        balcony INTEGER NOT NULL CHECK (balcony >= 0)
      );

      CREATE TABLE movie_layouts (
        event_id TEXT PRIMARY KEY REFERENCES events (id),
        slot_count INTEGER NOT NULL CHECK (slot_count BETWEEN 0 AND 1000000)
      );

      CREATE TABLE movie_seat_blocks (
        event_id TEXT NOT NULL REFERENCES movie_layouts (event_id) ON DELETE CASCADE,
        first_slot INTEGER NOT NULL CHECK (first_slot BETWEEN 1 AND 1000000),
        last_slot INTEGER NOT NULL CHECK (last_slot BETWEEN first_slot AND 1000000),
        purpose TEXT NOT NULL CHECK (purpose IN ('booked', 'legacy', 'removed')),
        booking_id TEXT REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
        PRIMARY KEY (event_id, first_slot),
        CHECK ((purpose = 'booked') = (booking_id IS NOT NULL))
      );

      CREATE TABLE movie_hold_blocks (
        event_id TEXT NOT NULL REFERENCES movie_layouts (event_id) ON DELETE CASCADE,
        first_slot INTEGER NOT NULL CHECK (first_slot BETWEEN 1 AND 1000000),
        last_slot INTEGER NOT NULL CHECK (last_slot BETWEEN first_slot AND 1000000),
        hold_id TEXT NOT NULL REFERENCES payment_holds (id) DEFERRABLE INITIALLY DEFERRED,
        PRIMARY KEY (event_id, first_slot)
      );

      CREATE INDEX movie_hold_blocks_by_hold ON movie_hold_blocks (hold_id);
      CREATE VIEW movie_unavailable_blocks AS
        SELECT event_id, first_slot, last_slot FROM movie_seat_blocks
        UNION ALL
        SELECT event_id, first_slot, last_slot FROM movie_hold_blocks;

      CREATE INDEX movie_blocks_by_purpose
        ON movie_seat_blocks (event_id, purpose, first_slot);
      CREATE INDEX movie_blocks_by_booking
        ON movie_seat_blocks (booking_id) WHERE booking_id IS NOT NULL;

      CREATE INDEX bookings_by_user ON bookings (user_id, booked_at DESC, id);
      CREATE INDEX bookings_confirmed_by_event ON bookings (event_id) WHERE status = 'confirmed';
      CREATE INDEX events_catalog ON events (date_time, id) WHERE deleted_at IS NULL;

      CREATE INDEX events_catalog_by_kind ON events (kind, date_time, id) WHERE deleted_at IS NULL;

      CREATE TABLE oauth_identities (
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        PRIMARY KEY (provider, subject)
      );

      CREATE TABLE oauth_attempts (
        browser_hash TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        state_hash TEXT NOT NULL,
        nonce TEXT NOT NULL,
        verifier TEXT NOT NULL,
        expires_at BIGINT NOT NULL
      );

      CREATE TABLE oauth_grants (
        grant_hash TEXT PRIMARY KEY,
        origin TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at BIGINT NOT NULL
      );

      CREATE INDEX oauth_attempts_by_expiration ON oauth_attempts (expires_at);
      CREATE INDEX oauth_grants_by_expiration ON oauth_grants (expires_at);
    `,
  },
];

function databaseConnectionString(connectionString: string, schema?: string) {
  const url = URL.parse(connectionString);
  if (!url || (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')) {
    throw new Error('Set DATABASE_URL to a PostgreSQL connection URI.');
  }
  if (schema === undefined) return connectionString;
  if (!SCHEMA_NAME.test(schema)) {
    throw new Error('DATABASE_SCHEMA must be a PostgreSQL identifier of up to 63 lowercase letters, digits, or underscores.');
  }
  const searchPath = `-c search_path=${schema}`;
  const existingOptions = url.searchParams.get('options')?.trim();
  url.searchParams.set('options', existingOptions ? `${existingOptions} ${searchPath}` : searchPath);
  return url.toString();
}

async function acquireWriteLock(tx: Queryable, schema?: string) {
  // One lock per application schema preserves ordering across API processes.
  await tx.query('SELECT pg_advisory_xact_lock($1::integer, hashtext(COALESCE($2::text, current_schema()::text)))',
    [WRITE_LOCK_NAMESPACE, schema ?? null]);
}

async function migrate(db: Database, schema?: string) {
  await transaction(db, 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE', async (tx) => {
    await acquireWriteLock(tx, schema);
    if (schema !== undefined) {
      const { rows } = await tx.query('SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $1', [schema]);
      if (!rows.length) await tx.query(`CREATE SCHEMA "${schema}"`);
    }
    await tx.query('CREATE TABLE IF NOT EXISTS afterglow_schema_migrations (version INTEGER PRIMARY KEY)');
    const { rows } = await tx.query<{ version: number }>('SELECT version FROM afterglow_schema_migrations');
    const appliedVersions = new Set(rows.map(({ version }) => version));
    for (const migration of migrations) {
      if (appliedVersions.has(migration.version)) continue;
      await tx.query(migration.sql);
      await tx.query('INSERT INTO afterglow_schema_migrations (version) VALUES ($1)', [migration.version]);
    }
  });
}

export async function openDatabase(connectionString: string, { schema }: DatabaseOptions = {}): Promise<Database> {
  const db = new Pool({
    connectionString: databaseConnectionString(connectionString, schema),
    connectionTimeoutMillis: 5_000,
    types: databaseTypes,
  });
  db.on('error', (error) => console.error('An idle PostgreSQL connection failed.', error.message));
  try {
    await migrate(db, schema);
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}

export function writeTransaction<T>(db: Database, write: (tx: Queryable) => Promise<T>): Promise<T> {
  return transaction(db, 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE', async (tx) => {
    // The next statement reads committed inventory after any competing writer finishes.
    await acquireWriteLock(tx);
    return write(tx);
  });
}

export function readTransaction<T>(db: Database, read: (tx: Queryable) => Promise<T>): Promise<T> {
  return transaction(db, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', read);
}

async function transaction<T>(db: Database, begin: string, action: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let discardClient = false;
  try {
    await client.query(begin);
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
