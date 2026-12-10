import assert from 'node:assert/strict';
import test from 'node:test';
import { diskDatabase, EVENT_INPUT, fixture } from './support.ts';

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
  const databasePath = diskDatabase(t);
  const { api, login } = await fixture(t, { databasePath });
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
    dateTime: '2030-06-10T14:00:00.000Z',
  });

  const second = await fixture(t, { databasePath });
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
