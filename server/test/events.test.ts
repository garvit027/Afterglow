import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hashPassword } from '../src/auth.ts';
import { importSqlite } from '../src/import-sqlite.ts';
import { ADMIN_EMAIL, ADMIN_PASSWORD, sqliteFixturePath, testDatabase, testSchema, EVENT_INPUT, fixture } from './support.ts';

test('protects catalog routes and restricts inventory changes to administrators', async (t) => {
  const { api, register } = await fixture(t);
  const guest = (await register()).body.token;

  for (const path of ['/events', '/events/search', '/events/example']) {
    assert.equal((await api(path)).status, 401);
  }
  for (const [path, method] of [
    ['/events', 'POST'],
    ['/events/example', 'PUT'],
    ['/events/example', 'DELETE'],
    ['/events/example/add-seats', 'POST'],
  ]) {
    const response = await api(path, { method, token: guest, body: EVENT_INPUT });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'FORBIDDEN');
  }

  assert.equal((await api('/events?includePast=true', { token: guest })).status, 403);
});

test('creates a persistent event and normalizes calendar, code, and money fields', async (t) => {
  const schema = testSchema(t);
  const { api, login } = await fixture(t, { schema });
  const admin = (await login()).body.token;
  const result = await api('/events', {
    method: 'POST',
    token: admin,
    body: { ...EVENT_INPUT, eventCode: '  night-live  ' },
  });

  assert.equal(result.status, 201);
  assert.match(result.body.event.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(result.body.event, {
    ...EVENT_INPUT,
    id: result.body.event.id,
    kind: 'live',
    dateTime: '2030-06-10T14:00:00.000Z',
  });

  const second = await fixture(t, { schema });
  const readBack = await second.api(`/events/${result.body.event.id}`, { token: admin });
  assert.equal(readBack.status, 200);
  assert.deepEqual(readBack.body, result.body);
});

test('rejects invalid event timestamps, prices, and inventory without writing any event', async (t) => {
  const { api, login } = await fixture(t);
  const token = (await login()).body.token;

  for (const body of [
    {},
    { ...EVENT_INPUT, name: ' ' },
    { ...EVENT_INPUT, dateTime: '2030-02-30T18:00:00Z' },
    { ...EVENT_INPUT, dateTime: '2030-06-10T18:00:00' },
    { ...EVENT_INPUT, ticketPrice: 39.951 },
    { ...EVENT_INPUT, ticketPrice: -5 },
    { ...EVENT_INPUT, seatsAvailable: -1 },
    { ...EVENT_INPUT, seatsAvailable: 1.5 },
    { ...EVENT_INPUT, seatsAvailable: '12' },
  ]) {
    const response = await api('/events', { method: 'POST', token, body });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
  assert.deepEqual((await api('/events', { token })).body, { events: [] });
});

test('prevents duplicate event codes on create and edit and allows sparse updates', async (t) => {
  const { api, login } = await fixture(t);
  const token = (await login()).body.token;
  const createEvent = (body = EVENT_INPUT) => api('/events', { method: 'POST', token, body });
  const first = await createEvent();
  const second = await createEvent({ ...EVENT_INPUT, eventCode: 'THE-OTHER' });
  const secondPath = `/events/${second.body.event.id}`;
  const responses = [
    await createEvent({ ...EVENT_INPUT, eventCode: 'night-live' }),
    await api(secondPath, { method: 'PUT', token, body: { eventCode: 'night-live', name: 'Changed' } }),
  ];
  for (const response of responses) {
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'EVENT_CODE_IN_USE');
  }
  assert.deepEqual((await api(secondPath, { token })).body.event, second.body.event);

  const updated = await api(secondPath, { method: 'PUT', token, body: { name: 'Changed', description: null } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.event.name, 'Changed');
  assert.equal(updated.body.event.eventCode, 'THE-OTHER');
  assert.equal('description' in updated.body.event, false);
  assert.equal(first.body.event.eventCode, 'NIGHT-LIVE');
});

test('returns ascending upcoming events and filters by each field and combined ranges', async (t) => {
  const { api, login, register } = await fixture(t);
  const admin = (await login()).body.token;
  const guest = (await register()).body.token;
  for (const body of [
    EVENT_INPUT,
    { ...EVENT_INPUT, eventCode: 'SILENT-FILM', name: 'Silent Film', category: 'Cinema', ticketPrice: 20, dateTime: '2030-06-08T00:00:00Z' },
    { ...EVENT_INPUT, eventCode: 'WORKSHOP', name: 'Art Workshop', venue: 'Studio 7', category: 'Workshop', ticketPrice: 65, dateTime: '2030-06-11T23:59:59.999Z' },
    { ...EVENT_INPUT, eventCode: 'PREMIERE', name: 'Premiere', dateTime: '2030-05-15T18:00:00Z' },
  ]) {
    assert.equal((await api('/events', { token: admin, method: 'POST', body })).status, 201);
  }

  const active = (await api('/events', { token: guest })).body.events;
  assert.deepEqual(active.map((event: typeof EVENT_INPUT) => event.eventCode), ['SILENT-FILM', 'NIGHT-LIVE', 'WORKSHOP']);
  assert.equal((await api('/events?includePast=true', { token: admin })).body.events.length, 4);

  const results = [
    ['name=Night', ['NIGHT-LIVE']],
    ['venue=ASSEMBLY', ['SILENT-FILM', 'NIGHT-LIVE']],
    ['category=cinema', ['SILENT-FILM']],
    ['q=workshop', ['WORKSHOP']],
    ['q=assembly&minPrice=39.95&maxPrice=40', ['NIGHT-LIVE']],
    ['from=2030-06-08&to=2030-06-11&minPrice=20&maxPrice=65', ['SILENT-FILM', 'NIGHT-LIVE', 'WORKSHOP']],
    ['from=2030-06-11&to=2030-06-11', ['WORKSHOP']],
    ['name=%25', []],
  ] as const;
  for (const [query, expected] of results) {
    const response = await api(`/events/search?${query}`, { token: guest });
    assert.equal(response.status, 200, query);
    assert.deepEqual(response.body.events.map((event: typeof EVENT_INPUT) => event.eventCode), expected, query);
  }

  for (const query of ['from=2030-06-12&to=2030-06-10', 'minPrice=100&maxPrice=30', 'minPrice=hello', 'minPrice=20&minPrice=30', 'from=2030-02-31']) {
    const response = await api(`/events/search?${query}`, { token: guest });
    assert.equal(response.status, 400, query);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR', query);
  }
});

test('adds whole seats, archives events, and keeps archived codes reserved', async (t) => {
  const { api, login } = await fixture(t);
  const token = (await login()).body.token;
  const created = (await api('/events', { method: 'POST', token, body: EVENT_INPUT })).body.event;
  const path = `/events/${created.id}`;
  for (const seats of [0, -1, 1.5, '2']) {
    const response = await api(`${path}/add-seats`, { method: 'POST', token, body: { seats } });
    assert.equal(response.status, 400);
  }
  const increased = await api(`${path}/add-seats`, { method: 'POST', token, body: { seats: 2 } });
  assert.equal(increased.status, 200);
  assert.equal(increased.body.event.seatsAvailable, created.seatsAvailable + 2);

  assert.equal((await api(path, { method: 'DELETE', token })).status, 204);
  assert.equal((await api(path, { token })).status, 404);
  assert.equal((await api(path, { method: 'DELETE', token })).status, 404);
  assert.equal((await api(`${path}/add-seats`, { method: 'POST', token, body: { seats: 2 } })).status, 404);
  assert.deepEqual((await api('/events?includePast=true', { token })).body, { events: [] });
  assert.equal((await api('/events', { method: 'POST', token, body: EVENT_INPUT })).body.error.code, 'EVENT_CODE_IN_USE');
});

const SCREENING_INPUT = {
  ...EVENT_INPUT,
  eventCode: 'LIGHTHOUSE-MATINEE',
  name: 'The Last Lighthouse',
  category: 'Mystery',
  kind: 'movie',
  titleCode: ' last-lighthouse ',
  runtimeMinutes: 108,
  ticketPrice: 16,
};

test('publishes listing types and combines type filters with the existing catalog filters', async (t) => {
  const { api, login } = await fixture(t);
  const token = (await login()).body.token;
  const live = (await api('/events', { method: 'POST', token, body: EVENT_INPUT })).body.event;
  const screening = (await api('/events', { method: 'POST', token, body: SCREENING_INPUT })).body.event;
  assert.equal(live.kind, 'live');
  assert.equal('runtimeMinutes' in live, false);
  assert.equal('titleCode' in live, false);
  assert.equal(screening.kind, 'movie');
  assert.equal(screening.runtimeMinutes, 108);
  assert.equal(screening.titleCode, 'LAST-LIGHTHOUSE');

  const films = await api('/events/search?kind=movie&category=mystery&maxPrice=20', { token });
  assert.equal(films.status, 200);
  assert.deepEqual(films.body.events, [screening]);
  const shows = await api('/events?kind=live', { token });
  assert.equal(shows.status, 200);
  assert.deepEqual(shows.body.events, [live]);

  const path = `/events/${screening.id}`;
  const renamed = await api(path, { method: 'PUT', token, body: { name: 'The Lighthouse' } });
  assert.equal(renamed.body.event.runtimeMinutes, 108);
  assert.equal(renamed.body.event.titleCode, 'LAST-LIGHTHOUSE');
  const cleared = await api(path, { method: 'PUT', token, body: { runtimeMinutes: null, titleCode: null } });
  assert.equal('runtimeMinutes' in cleared.body.event, false);
  assert.equal('titleCode' in cleared.body.event, false);
  const restored = await api(path, { method: 'PUT', token, body: { runtimeMinutes: 112, titleCode: 'LAST-LIGHTHOUSE' } });
  assert.equal(restored.body.event.runtimeMinutes, 112);
  const converted = await api(path, { method: 'PUT', token, body: { kind: 'live' } });
  assert.equal(converted.body.event.kind, 'live');
  assert.equal('runtimeMinutes' in converted.body.event, false);
  assert.equal('titleCode' in converted.body.event, false);
});

test('rejects invalid listing types and movie runtimes before writing', async (t) => {
  const { api, login } = await fixture(t);
  const token = (await login()).body.token;
  for (const overrides of [
    { kind: 'series' }, { kind: null }, { kind: 'live' },
    { runtimeMinutes: 0 }, { runtimeMinutes: 601 }, { runtimeMinutes: 90.5 }, { runtimeMinutes: '108' },
    { titleCode: 'x'.repeat(41) }, { titleCode: 123 }, { kind: 'live', runtimeMinutes: null },
  ]) {
    const response = await api('/events', { method: 'POST', token, body: { ...SCREENING_INPUT, ...overrides } });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
  assert.deepEqual((await api('/events', { token })).body, { events: [] });

  for (const query of ['kind=', 'kind=Movie', 'kind=concert', 'kind=movie&kind=live']) {
    const response = await api(`/events/search?${query}`, { token });
    assert.equal(response.status, 400, query);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('keeps ticket inventory independent for two showtimes of the same movie', async (t) => {
  const { api, login, register } = await fixture(t);
  const token = (await login()).body.token;
  const guest = (await register()).body.token;
  const matinee = (await api('/events', { method: 'POST', token, body: SCREENING_INPUT })).body.event;
  const evening = (await api('/events', { method: 'POST', token, body: {
    ...SCREENING_INPUT,
    eventCode: 'LIGHTHOUSE-EVENING',
    dateTime: '2030-06-10T20:00:00Z',
  } })).body.event;

  const booked = await api(`/events/${matinee.id}/book`, { method: 'POST', token: guest, body: { tickets: 2 } });
  assert.equal(booked.status, 201);
  assert.equal(booked.body.booking.event.kind, 'movie');
  assert.equal(booked.body.booking.event.runtimeMinutes, 108);
  assert.equal(booked.body.booking.event.titleCode, matinee.titleCode);
  assert.equal(booked.body.event.seatsAvailable, matinee.seatsAvailable - 2);
  assert.deepEqual((await api(`/events/${evening.id}`, { token: guest })).body.event, evening);

  const cancelled = await api(`/bookings/${booked.body.booking.id}/cancel`, { method: 'POST', token: guest });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(cancelled.body.event, matinee);
  assert.deepEqual((await api('/bookings/me', { token: guest })).body.bookings[0].event, matinee);
});

test('imports a preexisting SQLite database without replacing events or booking history', async (t) => {
  const schema = testSchema(t);
  const sourcePath = sqliteFixturePath(t);
  const legacy = new DatabaseSync(sourcePath);
  try {
    legacy.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('user', 'admin'))
      ) STRICT;
      CREATE TABLE events (
        id TEXT PRIMARY KEY, event_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        venue TEXT NOT NULL, category TEXT NOT NULL, date_time TEXT NOT NULL,
        ticket_price_cents INTEGER NOT NULL, seats_available INTEGER NOT NULL,
        description TEXT, image_key TEXT, deleted_at TEXT
      ) STRICT;
      CREATE TABLE bookings (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users (id),
        event_id TEXT NOT NULL REFERENCES events (id), tickets INTEGER NOT NULL, total_price_cents INTEGER NOT NULL,
        booked_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled'))
      ) STRICT;
      INSERT INTO events (id, event_code, name, venue, category, date_time, ticket_price_cents, seats_available)
      VALUES ('legacy-show', 'LEGACY-SHOW', 'Earlier Show', 'The Assembly', 'Concert', '2030-06-10T14:00:00.000Z', 2000, 10);
    `);
    legacy.prepare("INSERT INTO users VALUES ('legacy-owner', 'Legacy owner', ?, ?, 'admin')")
      .run(ADMIN_EMAIL, await hashPassword(ADMIN_PASSWORD));
    legacy.exec(`
      INSERT INTO bookings VALUES ('legacy-booking', 'legacy-owner', 'legacy-show', 2, 4000,
        '2030-06-01T12:00:00.000Z', 'confirmed');
    `);
  } finally {
    legacy.close();
  }

  const db = await testDatabase(t, schema);
  assert.deepEqual(await importSqlite(db, sourcePath), { users: 1, events: 1, bookings: 1 });
  await assert.rejects(importSqlite(db, sourcePath), /empty Afterglow PostgreSQL database/);
  const first = await fixture(t, { schema });
  const token = (await first.login()).body.token;
  const reopened = await fixture(t, { schema });
  const result = await reopened.api('/bookings/me', { token });
  assert.equal(result.status, 200);
  const [booking] = result.body.bookings;
  assert.equal(booking.id, 'legacy-booking');
  assert.equal(booking.totalPrice, 40);
  assert.equal(booking.event.id, 'legacy-show');
  assert.equal(booking.event.kind, 'live');
  assert.equal(booking.event.seatsAvailable, 10);
});
