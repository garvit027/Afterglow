import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { openDatabase } from '../src/database.ts';
import { hashPassword } from '../src/auth.ts';
import type { PaymentGateway } from '../src/payment-gateway.ts';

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

export async function fixture(
  t: TestContext,
  options: { databasePath?: string; when?: string; paymentGateway?: PaymentGateway } = {},
) {
  let currentTime = options.when ?? NOW;
  const db = openDatabase(options.databasePath ?? ':memory:');
  const admin = db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN_EMAIL);
  if (!admin) {
    db.prepare('INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .run('7ae33a13-4879-4c83-911d-92a0a4f038f1', 'Admin', ADMIN_EMAIL, await hashPassword(ADMIN_PASSWORD), 'admin');
  }
  const app = createApp({ db, jwtSecret: TEST_SECRET, now: () => new Date(currentTime), paymentGateway: options.paymentGateway });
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
    db.close();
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

export function diskDatabase(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'afterglow-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return join(path, 'test.sqlite');
}
