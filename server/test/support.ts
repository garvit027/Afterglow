import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { openDatabase } from '../src/database.ts';
import type { Queryable } from '../src/database.ts';
import { hashPassword } from '../src/auth.ts';

export const TEST_SECRET = 'test-verification-key-at-least-32-characters';
export const ADMIN_EMAIL = 'admin@example.com';
export const ADMIN_PASSWORD = 'adminPass123!';
export const GUEST_PASSWORD = 'guestPass123!';
export const NOW = '2030-06-01T12:00:00.000Z';
export const EVENT_INPUT = {
  eventCode: 'NIGHT-LIVE',
  name: 'Night Live',
  venue: 'The Assembly',
  category: 'Concert',
  dateTime: '2030-06-10T19:30:00+05:30',
  ticketPrice: 39.95,
  seatsAvailable: 12,
  description: 'An evening of live music.',
  imageKey: 'concert',
};

type RequestOptions = {
  method?: string;
  token?: string;
  body?: unknown;
  rawBody?: string;
};

export async function fixture(t: TestContext, options: { schema?: string; when?: string } = {}) {
  let currentTime = options.when ?? NOW;
  const db = await testDatabase(t, options.schema);
  const { rows: [admin] } = await db.query('SELECT id FROM users WHERE email = $1', [ADMIN_EMAIL]);
  if (!admin) {
    await db.query('INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      ['7ae33a13-4879-4c83-911d-92a0a4f038f1', 'Admin', ADMIN_EMAIL, await hashPassword(ADMIN_PASSWORD), 'admin']);
  }
  const app = createApp({ db, jwtSecret: TEST_SECRET, now: () => new Date(currentTime) });
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP test server');
  const { port } = address;

  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  });

  async function api(path: string, request: RequestOptions = {}) {
    const body = request.rawBody ?? (request.body === undefined ? undefined : JSON.stringify(request.body));
    const headers = new Headers();
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (request.token) headers.set('Authorization', `Bearer ${request.token}`);
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method: request.method ?? 'GET',
      headers,
      body,
    });
    return {
      status: response.status,
      headers: response.headers,
      body: response.status === 204 ? undefined : await response.json(),
    };
  }

  const login = async (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) =>
    api('/auth/login', { method: 'POST', body: { email, password } });

  const register = async (email = 'guest@example.com') =>
    api('/auth/register', { method: 'POST', body: { name: 'Guest Bookman', email, password: GUEST_PASSWORD } });

  const time = (date: string) => { currentTime = date; };

  return { api, db, login, register, time };
}

export function sqliteFixturePath(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'afterglow-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return join(path, 'test.sqlite');
}

export function testSchema(t: TestContext) {
  const schema = `afterglow_test_${randomUUID().replaceAll('-', '')}`;
  t.after(async () => {
    const db = await openDatabase(testDatabaseUrl(), { schema });
    try {
      await db.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await db.end();
    }
  });
  return schema;
}

function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL test database.');
  return url;
}

export async function testDatabase(t: TestContext, schema = testSchema(t)) {
  const db = await openDatabase(testDatabaseUrl(), { schema });
  t.after(async () => db.end());
  return db;
}

export async function rejectWrites(db: Queryable, table: 'bookings' | 'checkout_quotes', action: 'INSERT' | 'UPDATE OF booking_id') {
  await db.query(`
    CREATE FUNCTION fail_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Injected storage failure';
    END;
    $$;
    CREATE TRIGGER fail_test_write BEFORE ${action} ON ${table}
      FOR EACH ROW EXECUTE FUNCTION fail_test_write();
  `);
  return () => db.query(`DROP TRIGGER fail_test_write ON ${table}`);
}
