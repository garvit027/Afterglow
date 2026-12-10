import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { diskDatabase, EVENT_INPUT, fixture, NOW } from './support.ts';

async function bookingFixture(t: TestContext, options?: { databasePath: string; seatsAvailable?: number }) {
  const system = await fixture(t, options);
  const { api, login, register } = system;
  const admin = (await login()).body.token;
  const guest = (await register()).body.token;
  const created = await api('/events', {
    method: 'POST',
    token: admin,
    body: { ...EVENT_INPUT, seatsAvailable: options?.seatsAvailable ?? EVENT_INPUT.seatsAvailable },
  });
  assert.equal(created.status, 201);
  const event = created.body.event;
  const eventPath = `/events/${event.id}`;
  const book = (tickets: unknown, token = guest) => api(`${eventPath}/book`, { token, method: 'POST', body: { tickets } });
  const cancel = (id: string, token = guest) => api(`/bookings/${id}/cancel`, { token, method: 'POST' });

  return { ...system, admin, guest, event, eventPath, book, cancel };
}

test('requires a token for booking, cancellation, and personal booking history', async (t) => {
  const { api, eventPath } = await bookingFixture(t);
  for (const [path, method] of [
    [`${eventPath}/book`, 'POST'],
    ['/bookings/example/cancel', 'POST'],
    ['/bookings/me', 'GET'],
  ]) {
    const response = await api(path, { method });
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  }
});

test('records price and time at purchase, decrements inventory, and persists booking history', async (t) => {
  const databasePath = diskDatabase(t);
  const { api, admin, guest, event, eventPath, book } = await bookingFixture(t, { databasePath });
  const result = await book(3);
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.booking, {
    id: result.body.booking.id,
    eventId: event.id,
    event: { ...event, seatsAvailable: 9 },
    tickets: 3,
    totalPrice: 119.85,
    bookedAt: NOW,
    status: 'confirmed',
  });
  assert.deepEqual(result.body.event, result.body.booking.event);

  assert.equal((await api(eventPath, { token: admin, method: 'PUT', body: { ticketPrice: 60 } })).status, 200);

  const reopened = await fixture(t, { databasePath });
  const history = await reopened.api('/bookings/me', { token: guest });
  assert.equal(history.status, 200);
  assert.equal(history.body.bookings.length, 1);
  assert.equal(history.body.bookings[0].totalPrice, 119.85);
  assert.equal(history.body.bookings[0].event.ticketPrice, 60);
  assert.equal(history.body.bookings[0].event.seatsAvailable, 9);
  assert.deepEqual((await api('/bookings/me', { token: admin })).body, { bookings: [] });
});

test('rejects invalid counts, over-capacity requests, and missing or started events without writes', async (t) => {
  const { api, guest, event, eventPath, book, time } = await bookingFixture(t);
  for (const tickets of [undefined, null, true, 0, -1, 1.5, '1']) {
    const response = await book(tickets);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }

  const tooMany = await book(event.seatsAvailable + 1);
  assert.equal(tooMany.status, 409);
  assert.equal(tooMany.body.error.code, 'INSUFFICIENT_SEATS');
  const missing = await api('/events/missing/book', { method: 'POST', token: guest, body: { tickets: 1 } });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'EVENT_NOT_FOUND');

  time(event.dateTime);
  const started = await book(1);
  assert.equal(started.status, 409);
  assert.equal(started.body.error.code, 'EVENT_STARTED');
  assert.equal((await api(eventPath, { token: guest })).body.event.seatsAvailable, event.seatsAvailable);
  assert.deepEqual((await api('/bookings/me', { token: guest })).body, { bookings: [] });
});

test('does not oversell when competing clients book through separate connections', async (t) => {
  const databasePath = diskDatabase(t);
  const { api, guest, eventPath, book } = await bookingFixture(t, { databasePath, seatsAvailable: 1 });
  const other = await fixture(t, { databasePath });
  const anotherGuest = (await other.register('other@example.com')).body.token;

  const results = await Promise.all([
    book(1),
    other.api(`${eventPath}/book`, { token: anotherGuest, method: 'POST', body: { tickets: 1 } }),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(results.find(({ status }) => status === 409)?.body.error.code, 'INSUFFICIENT_SEATS');
  assert.equal((await api(eventPath, { token: guest })).body.event.seatsAvailable, 0);

  const [one, two] = await Promise.all([
    api('/bookings/me', { token: guest }),
    other.api('/bookings/me', { token: anotherGuest }),
  ]);
  assert.equal(one.body.bookings.length + two.body.bookings.length, 1);
});

test('rolls back inventory when recording a booking fails', async (t) => {
  const { api, db, guest, event, eventPath, book } = await bookingFixture(t);
  db.exec(`
    CREATE TRIGGER fail_booking_insert BEFORE INSERT ON bookings
    BEGIN
      SELECT RAISE(ABORT, 'Injected storage failure');
    END;
  `);
  const errors = t.mock.method(console, 'error', () => {});
  const result = await book(2);
  assert.equal(result.status, 500);
  assert.equal(result.body.error.code, 'INTERNAL_ERROR');
  assert.equal(errors.mock.callCount(), 1);
  assert.equal((await api(eventPath, { token: guest })).body.event.seatsAvailable, event.seatsAvailable);
  assert.deepEqual((await api('/bookings/me', { token: guest })).body, { bookings: [] });
});

test('only the owner can cancel and each successful cancellation restores tickets once', async (t) => {
  const { api, admin, guest, event, book, cancel } = await bookingFixture(t);
  const result = await book(4);
  const id = result.body.booking.id;

  const otherUser = await cancel(id, admin);
  assert.equal(otherUser.status, 403);
  assert.equal(otherUser.body.error.code, 'FORBIDDEN');
  assert.equal((await cancel('missing')).body.error.code, 'BOOKING_NOT_FOUND');

  const [first, second] = await Promise.all([cancel(id), cancel(id)]);
  const success = [first, second].find(({ status }) => status === 200);
  const conflict = [first, second].find(({ status }) => status === 409);
  assert.ok(success);
  assert.ok(conflict);
  assert.equal(conflict.body.error.code, 'BOOKING_ALREADY_CANCELLED');
  assert.equal(success.body.booking.status, 'cancelled');
  assert.equal(success.body.event.seatsAvailable, event.seatsAvailable);
  assert.equal(success.body.booking.totalPrice, result.body.booking.totalPrice);
  assert.deepEqual((await api('/bookings/me', { token: guest })).body.bookings, [success.body.booking]);
});

test('cancelling at or after the start leaves the reservation confirmed', async (t) => {
  const { api, guest, event, eventPath, book, cancel, time } = await bookingFixture(t);
  const { body } = await book(1);
  time(event.dateTime);
  const result = await cancel(body.booking.id);
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'EVENT_STARTED');
  assert.equal((await api(eventPath, { token: guest })).body.event.seatsAvailable, event.seatsAvailable - 1);
  assert.equal((await api('/bookings/me', { token: guest })).body.bookings[0].status, 'confirmed');
});

test('archiving an event retains booking history and the ability to cancel before the start', async (t) => {
  const { api, admin, guest, event, eventPath, book, cancel } = await bookingFixture(t);
  const { body } = await book(1);
  assert.equal((await api(eventPath, { method: 'DELETE', token: admin })).status, 204);
  assert.equal((await book(1)).status, 404);

  const history = await api('/bookings/me', { token: guest });
  assert.equal(history.body.bookings[0].event.name, event.name);
  assert.equal(history.body.bookings[0].event.isDeleted, true);
  const cancelled = await cancel(body.booking.id);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.event.seatsAvailable, event.seatsAvailable);
});

test('admin inventory changes leave headroom to restore every outstanding reservation', async (t) => {
  const { api, admin, eventPath, book, cancel } = await bookingFixture(t);
  const { body } = await book(2);
  const invalidUpdate = await api(eventPath, { token: admin, method: 'PUT', body: { seatsAvailable: 1_000_000 } });
  const invalidAddition = await api(`${eventPath}/add-seats`, { token: admin, method: 'POST', body: { seats: 1_000_000 } });
  assert.equal(invalidUpdate.status, 400);
  assert.equal(invalidAddition.status, 400);

  assert.equal((await api(eventPath, { token: admin, method: 'PUT', body: { seatsAvailable: 999_998 } })).status, 200);
  const result = await cancel(body.booking.id);
  assert.equal(result.status, 200);
  assert.equal(result.body.event.seatsAvailable, 1_000_000);
});
