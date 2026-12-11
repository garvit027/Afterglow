import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { diskDatabase, EVENT_INPUT, fixture } from './support.ts';

const LIVE_CHOICE = { tickets: 2, sectionId: 'front' };
const MOVIE_CHOICE = { tickets: 2, seatIds: ['A1', 'A2'] };

async function setup(t: TestContext, kind: 'live' | 'movie' = 'live', databasePath?: string, dateTime = EVENT_INPUT.dateTime) {
  const system = await fixture(t, { databasePath });
  const admin = (await system.login()).body.token;
  const guest = (await system.register()).body.token;
  const created = await system.api('/events', {
    method: 'POST', token: admin, body: { ...EVENT_INPUT, kind, dateTime, ticketPrice: 20 },
  });
  assert.equal(created.status, 201);
  const event = created.body.event;
  const path = `/events/${event.id}`;
  const checkout = (body: unknown = LIVE_CHOICE, token = guest) =>
    system.api(`${path}/checkout`, { method: 'POST', token, body });
  const confirm = (quoteId: unknown, token = guest) =>
    system.api(`${path}/book`, { method: 'POST', token, body: { quoteId } });
  const update = (body: unknown) => system.api(path, { method: 'PUT', token: admin, body });
  const list = async () => (await system.api('/bookings/me', { token: guest })).body.bookings;
  return { ...system, admin, guest, event, path, checkout, confirm, update, list };
}

test('quotes the authoritative section price, seat selection, and expiry without holding inventory', async (t) => {
  const { api, guest, path, event, checkout, list } = await setup(t);
  assert.equal((await api(`${path}/checkout`, { method: 'POST', body: LIVE_CHOICE })).status, 401);
  const before = await api(`${path}/layout`, { token: guest });
  const quoted = await checkout({ ...LIVE_CHOICE, unitPrice: 1, totalPrice: 2 });
  assert.equal(quoted.status, 201);
  assert.deepEqual(quoted.body.quote, {
    id: quoted.body.quote.id,
    eventId: event.id,
    tickets: 2,
    unitPrice: 27,
    totalPrice: 54,
    expiresAt: '2030-06-01T12:05:00.000Z',
    selection: { kind: 'live', sectionId: 'front', sectionName: 'Front Row' },
    event,
  });
  assert.deepEqual((await api(`${path}/layout`, { token: guest })).body, before.body);
  assert.deepEqual(await list(), []);
});

test('binds a numbered seat quote to its authenticated owner and exact listing', async (t) => {
  const { api, guest, admin, path, checkout, confirm, register } = await setup(t, 'movie');
  const quoted = await checkout(MOVIE_CHOICE);
  assert.equal(quoted.status, 201);
  const quote = quoted.body.quote;
  assert.deepEqual(quote.selection, { kind: 'movie', seatIds: ['A1', 'A2'] });

  const other = (await register('other@example.com')).body.token;
  const wrongUser = await confirm(quote.id, other);
  assert.equal(wrongUser.status, 404);
  assert.equal(wrongUser.body.error.code, 'QUOTE_NOT_FOUND');
  const anotherEvent = (await api('/events', {
    method: 'POST', token: admin, body: { ...EVENT_INPUT, eventCode: 'ANOTHER' },
  })).body.event;
  const wrongEvent = await api(`/events/${anotherEvent.id}/book`, {
    method: 'POST', token: guest, body: { quoteId: quote.id },
  });
  assert.equal(wrongEvent.status, 404);
  assert.deepEqual(wrongEvent.body, wrongUser.body);
  const override = await api(`${path}/book`, {
    method: 'POST', token: guest, body: { quoteId: quote.id, tickets: 1, seatIds: ['B1'] },
  });
  assert.equal(override.status, 400);
  const booked = await confirm(quote.id);
  assert.equal(booked.status, 201);
  assert.deepEqual(booked.body.booking.selection, quote.selection);
  assert.equal(booked.body.booking.totalPrice, quote.totalPrice);
});

test('confirmation reprices and sometimes requires a fresh review instead of selling at a changed price', async (t) => {
  const { checkout, confirm, update, list } = await setup(t);
  const { body } = await checkout();
  assert.equal((await update({ ticketPrice: 25 })).status, 200);
  const changed = await confirm(body.quote.id);
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, 'PRICE_CHANGED');
  assert.deepEqual(await list(), []);

  const fresh = (await checkout()).body.quote;
  assert.equal(fresh.totalPrice, 67.5);
  const result = await confirm(fresh.id);
  assert.equal(result.status, 201);
  assert.equal(result.body.booking.totalPrice, 67.5);
});

test('confirmation rejects changed checkout details and archived listings', async (t) => {
  const { api, admin, path, checkout, confirm, update, list } = await setup(t);
  const first = (await checkout()).body.quote;
  assert.equal((await update({ venue: 'Another venue' })).status, 200);
  const changed = await confirm(first.id);
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, 'CHECKOUT_CHANGED');
  const second = (await checkout()).body.quote;
  assert.equal((await api(path, { method: 'DELETE', token: admin })).status, 204);
  const unavailable = await confirm(second.id);
  assert.equal(unavailable.status, 404);
  assert.equal(unavailable.body.error.code, 'EVENT_NOT_FOUND');
  assert.deepEqual(await list(), []);
});

test('rechecks movie availability at confirmation because a quote creates no hold', async (t) => {
  const { api, path, checkout, confirm, register, list } = await setup(t, 'movie');
  const { body } = await checkout(MOVIE_CHOICE);
  const competitor = (await register('competing@example.com')).body.token;
  const occupied = await api(`${path}/book`, {
    method: 'POST', token: competitor, body: { tickets: 1, seatIds: ['A1'] },
  });
  assert.equal(occupied.status, 201);
  const result = await confirm(body.quote.id);
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'SEATS_UNAVAILABLE');
  const recheck = await checkout(MOVIE_CHOICE);
  assert.equal(recheck.status, 409);
  assert.equal(recheck.body.error.code, 'SEATS_UNAVAILABLE');
  assert.deepEqual(await list(), []);
});

test('expires exactly at the quote deadline and never extends past the event start', async (t) => {
  const { checkout, confirm, time, list } = await setup(t, 'live', undefined, '2030-06-01T12:03:00.000Z');
  const { body } = await checkout({ tickets: 1 });
  assert.equal(body.quote.expiresAt, '2030-06-01T12:03:00.000Z');
  time('2030-06-01T12:03:00.000Z');
  const result = await confirm(body.quote.id);
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'QUOTE_EXPIRED');
  assert.equal((await checkout()).body.error.code, 'EVENT_STARTED');
  assert.deepEqual(await list(), []);
});

test('two database connections redeem a quote once and replay its booking after cancellation or archive', async (t) => {
  const databasePath = diskDatabase(t);
  const { api, admin, guest, path, event, checkout, confirm, list, time } = await setup(t, 'live', databasePath);
  const other = await fixture(t, { databasePath });
  const { body } = await checkout();
  const results = await Promise.all([
    confirm(body.quote.id),
    other.api(`${path}/book`, { method: 'POST', token: guest, body: { quoteId: body.quote.id } }),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201]);
  assert.equal(results[0].body.booking.id, results[1].body.booking.id);
  assert.equal(results[0].body.event.seatsAvailable, event.seatsAvailable - 2);
  assert.equal((await list()).length, 1);
  const id = results[0].body.booking.id;
  assert.equal((await api(`/bookings/${id}/cancel`, { method: 'POST', token: guest })).status, 200);
  assert.equal((await api(path, { method: 'DELETE', token: admin })).status, 204);
  time('2030-06-01T12:08:00.000Z');
  const replay = await confirm(body.quote.id);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.booking.id, id);
  assert.equal(replay.body.booking.status, 'cancelled');
  assert.equal(replay.body.event.isDeleted, true);
  assert.equal((await list()).length, 1);
});

test('cleans up old unredeemed quotes while keeping successful confirmation retries valid', async (t) => {
  const { checkout, confirm, time, list } = await setup(t);
  const { quote: redeemed } = (await checkout({ tickets: 1 })).body;
  const original = await confirm(redeemed.id);
  assert.equal(original.status, 201);
  const { quote: abandoned } = (await checkout({ tickets: 1 })).body;

  time('2030-06-01T12:05:00.000Z');
  assert.equal((await confirm(abandoned.id)).body.error.code, 'QUOTE_EXPIRED');
  time('2030-06-02T12:06:00.000Z');
  assert.equal((await checkout({ tickets: 1 })).status, 201);
  assert.equal((await confirm(abandoned.id)).body.error.code, 'QUOTE_NOT_FOUND');
  const replay = await confirm(redeemed.id);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.booking.id, original.body.booking.id);
  assert.equal((await list()).length, 1);
});

test('confirmation rolls back the booking and seats if recording quote redemption fails', async (t) => {
  const { api, db, guest, event, path, checkout, confirm, list } = await setup(t, 'movie');
  const { quote } = (await checkout(MOVIE_CHOICE)).body;
  db.exec(`
    CREATE TRIGGER fail_quote_redemption BEFORE UPDATE OF booking_id ON checkout_quotes
    BEGIN
      SELECT RAISE(ABORT, 'Injected redemption write failure');
    END;
  `);
  t.mock.method(console, 'error', () => {});
  assert.equal((await confirm(quote.id)).status, 500);
  assert.deepEqual(await list(), []);
  assert.equal((await api(path, { token: guest })).body.event.seatsAvailable, event.seatsAvailable);
  db.exec('DROP TRIGGER fail_quote_redemption');
  const retried = await confirm(quote.id);
  assert.equal(retried.status, 201);
  assert.deepEqual(retried.body.booking.selection, quote.selection);
});
