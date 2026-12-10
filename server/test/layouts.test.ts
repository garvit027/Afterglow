import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { diskDatabase, EVENT_INPUT, fixture } from './support.ts';
import type { openDatabase } from '../src/database.ts';

type MovieSeat = { id: string; label: string; number: number; available: boolean; recommended?: boolean };
type MoviePage = { kind: 'movie'; page: number; pageCount: number; ticketPrice: number; rows: { label: string; seats: MovieSeat[] }[] };
type LiveSection = { id: string; name: string; seatsAvailable: number; ticketPrice: number };

async function setup(t: TestContext, kind: 'live' | 'movie', seatsAvailable = 12, databasePath?: string) {
  const system = await fixture(t, { databasePath });
  const admin = (await system.login()).body.token;
  const guest = (await system.register()).body.token;
  const created = await system.api('/events', {
    method: 'POST', token: admin, body: { ...EVENT_INPUT, kind, seatsAvailable, ticketPrice: 20 },
  });
  assert.equal(created.status, 201);
  const path = `/events/${created.body.event.id}`;
  const book = (body: unknown) => system.api(`${path}/book`, { method: 'POST', token: guest, body });
  const cancel = (id: string) => system.api(`/bookings/${id}/cancel`, { method: 'POST', token: guest });
  const layout = async (page = 1) => (await system.api(`${path}/layout?page=${page}`, { token: guest })).body.layout;
  const setSeats = (count: number) => system.api(path, { method: 'PUT', token: admin, body: { seatsAvailable: count } });
  const addSeats = (count: number) => system.api(`${path}/add-seats`, { method: 'POST', token: admin, body: { seats: count } });
  return { ...system, admin, guest, path, book, cancel, layout, setSeats, addSeats, event: created.body.event };
}

const movieSeats = (layout: MoviePage) => layout.rows.flatMap((row) => row.seats);
const freeSeats = (layout: MoviePage) => movieSeats(layout).filter((seat) => seat.available);
function liveSections(layout: { sections: LiveSection[] }) {
  return Object.fromEntries(layout.sections.map((section) => [section.id, section]));
}

test('layout is protected; a live layout partitions inventory and uses section-specific pricing', async (t) => {
  const { api, guest, path, layout } = await setup(t, 'live');
  assert.equal((await api(`${path}/layout`)).status, 401);
  assert.equal((await api('/events/invalid/layout', { token: guest })).status, 404);
  assert.equal((await api(`${path}/layout?page=0`, { token: guest })).status, 400);
  const live = await layout();
  assert.equal(live.kind, 'live');
  assert.deepEqual(live.sections.map(({ id, seatsAvailable, ticketPrice }: LiveSection) =>
    [id, seatsAvailable, ticketPrice]), [
    ['floor', 6, 20], ['front', 3, 27], ['balcony', 3, 23],
  ]);
});

test('reserves and restores the exact live section and retains price and selection in history', async (t) => {
  const { api, admin, guest, path, book, cancel, layout, setSeats, addSeats } = await setup(t, 'live');
  const reserved = await book({ tickets: 2, sectionId: 'front' });
  assert.equal(reserved.status, 201);
  assert.equal(reserved.body.booking.totalPrice, 54);
  assert.deepEqual(reserved.body.booking.selection, { kind: 'live', sectionId: 'front', sectionName: 'Front Row' });
  assert.deepEqual((await book({ tickets: 2, sectionId: 'front' })).body.error.code, 'SECTION_UNAVAILABLE');

  assert.equal((await setSeats(2)).status, 200);
  assert.equal((await addSeats(1)).status, 200);
  assert.equal((await api(path, { method: 'PUT', token: admin, body: { ticketPrice: 30 } })).status, 200);
  const before = liveSections(await layout());
  assert.equal(before.front.ticketPrice, 40.5);
  const cancelled = await cancel(reserved.body.booking.id);
  assert.equal(cancelled.status, 200);
  const after = liveSections(await layout());
  assert.equal(after.front.seatsAvailable, before.front.seatsAvailable + 2);
  assert.equal(after.floor.seatsAvailable, before.floor.seatsAvailable);
  const history = (await api('/bookings/me', { token: guest })).body.bookings;
  assert.deepEqual(history[0].selection, reserved.body.booking.selection);
  assert.equal(history[0].status, 'cancelled');
  assert.equal(history[0].totalPrice, 54);
});

test('pages large movie layouts with stable numbered IDs and requires a valid page', async (t) => {
  const { api, guest, path, layout } = await setup(t, 'movie', 1_000_000);
  const first: MoviePage = await layout();
  assert.equal(first.kind, 'movie');
  assert.equal(first.pageCount, 12_500);
  assert.equal(first.ticketPrice, 20);
  assert.equal(movieSeats(first).length, 80);
  assert.deepEqual(first.rows[0].seats[0], { id: 'A1', label: 'A1', number: 1, available: true });
  const fourth: MoviePage = await layout(4);
  assert.equal(fourth.rows[2].label, 'AA');
  assert.equal(fourth.rows[2].seats[9].id, 'AA10');
  const last: MoviePage = await layout(12_500);
  assert.equal(movieSeats(last).length, 80);
  for (const page of ['-1', '1.5', 'not-a-page', '12501', '1&page=2']) {
    assert.equal((await api(`${path}/layout?page=${page}`, { token: guest })).status, 400);
  }
});

test('two accounts cannot reserve the same movie seat, and cancelling reopens that seat', async (t) => {
  const databasePath = diskDatabase(t);
  const { path, guest, book, layout, cancel } = await setup(t, 'movie', 12, databasePath);
  const other = await fixture(t, { databasePath });
  const anotherGuest = (await other.register('another@example.com')).body.token;
  const contender = (seatId: string) => other.api(`${path}/book`, {
    method: 'POST', token: anotherGuest, body: { tickets: 1, seatIds: [seatId] },
  });
  const first = book({ tickets: 2, seatIds: ['A2', 'B2'] });
  const second = contender('A2');
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(results.find(({ status }) => status === 409)?.body.error.code, 'SEATS_UNAVAILABLE');
  if (results[0].status === 201) {
    assert.deepEqual(results[0].body.booking.selection, { kind: 'movie', seatIds: ['A2', 'B2'] });
    assert.equal(results[0].body.booking.totalPrice, 40);
    assert.equal(freeSeats(await layout()).length, 10);
    assert.equal((await cancel(results[0].body.booking.id)).status, 200);
  } else {
    const result = await other.api(`/bookings/${results[1].body.booking.id}/cancel`, { method: 'POST', token: anotherGuest });
    assert.equal(result.status, 200);
  }
  assert.equal(freeSeats(await layout()).length, 12);
  assert.equal((await contender('A2')).status, 201);
  assert.equal((await other.api('/bookings/me', { token: guest })).status, 200);
});

test('rejects mismatched selections and duplicate or invalid seats without inventory changes', async (t) => {
  const movie = await setup(t, 'movie');
  const live = await setup(t, 'live');
  for (const body of [
    { tickets: 1, sectionId: 'floor' },
    { tickets: 1, seatIds: [] },
    { tickets: 1, seatIds: ['A1', 'A2'] },
    { tickets: 2, seatIds: ['A1', 'A1'] },
    { tickets: 1, seatIds: ['A01'] },
    { tickets: 1, seatIds: ['B3'] },
    { tickets: 1, seatIds: 'A1' },
    { tickets: 1, seatIds: ['A1'], sectionId: 'floor' },
  ]) assert.equal((await movie.book(body)).status, 400, JSON.stringify(body));
  assert.equal(freeSeats(await movie.layout()).length, 12);
  assert.equal((await live.book({ tickets: 1, seatIds: ['A1'] })).status, 400);
  assert.equal((await live.book({ tickets: 1, sectionId: 'box' })).status, 400);
  assert.equal(liveSections(await live.layout()).floor.seatsAvailable, 6);
});

test('admin resizing changes open capacity without displacing a reserved high-numbered seat', async (t) => {
  const databasePath = diskDatabase(t);
  const { path, guest, book, cancel, setSeats, addSeats } = await setup(t, 'movie', 12, databasePath);
  const reserved = await book({ tickets: 1, seatIds: ['B2'] });
  assert.equal(reserved.status, 201);
  assert.equal((await setSeats(1)).status, 200);
  const reopened = await fixture(t, { databasePath });
  const read = async () => (await reopened.api(`${path}/layout`, { token: guest })).body.layout;
  assert.equal(freeSeats(await read()).length, 1);
  assert.equal(movieSeats(await read()).find((seat) => seat.id === 'B2')?.available, false);
  assert.equal((await cancel(reserved.body.booking.id)).status, 200);
  assert.deepEqual(freeSeats(await read()).map((seat) => seat.id), ['A1', 'B2']);
  assert.equal((await addSeats(2)).status, 200);
  assert.deepEqual(freeSeats(await read()).map((seat) => seat.id), ['A1', 'A2', 'A3', 'B2']);
});

test('legacy unassigned movie tickets retain capacity and free seats when cancelled', async (t) => {
  const { db, api, guest, event, path, book, cancel, layout } = await setup(t, 'movie');
  const legacyId = 'historical-booking';
  insertLegacyBooking(db, legacyId, event.id, (await api('/auth/me', { token: guest })).body.user.id);
  assert.equal(freeSeats(await layout()).length, 9);
  const selected = await book({ tickets: 1, seatIds: ['A1'] });
  assert.equal(selected.status, 201);
  const result = await cancel(legacyId);
  assert.equal(result.status, 200);
  assert.equal(result.body.booking.selection, undefined);
  assert.equal(freeSeats(await layout()).length, 11);
  assert.equal((await api(path, { token: guest })).body.event.seatsAvailable, 11);
});

function insertLegacyBooking(db: ReturnType<typeof openDatabase>, id: string, eventId: string, userId: string) {
  db.prepare('UPDATE events SET seats_available = seats_available - 3 WHERE id = ?').run(eventId);
  db.prepare(`
    INSERT INTO bookings (id, user_id, event_id, tickets, total_price_cents, booked_at, status)
    VALUES (?, ?, ?, 3, 6000, '2030-06-01T12:00:00.000Z', 'confirmed')
  `).run(id, userId, eventId);
}

test('quantity-only bookings keep their response shape and restore the same layout inventory', async (t) => {
  for (const kind of ['live', 'movie'] as const) {
    const { book, cancel, layout } = await setup(t, kind);
    const before = await layout();
    const reserved = await book({ tickets: 8 });
    assert.equal(reserved.status, 201);
    assert.equal(reserved.body.booking.selection, undefined);
    assert.equal(reserved.body.booking.totalPrice, 160);
    assert.equal((await cancel(reserved.body.booking.id)).status, 200);
    assert.deepEqual(await layout(), before);
  }
});

test('an event with assigned tickets keeps its type until those tickets have been cancelled', async (t) => {
  const { api, admin, path, book, cancel } = await setup(t, 'movie');
  const booked = await book({ tickets: 1, seatIds: ['A1'] });
  assert.equal(booked.status, 201);
  const changeKind = () => api(path, { token: admin, method: 'PUT', body: { kind: 'live' } });
  assert.equal((await changeKind()).body.error.code, 'LAYOUT_IN_USE');
  assert.equal((await cancel(booked.body.booking.id)).status, 200);
  const conversion = await changeKind();
  assert.equal(conversion.status, 200);
  assert.equal(conversion.body.event.kind, 'live');
});


test('cancels an old booking before the movie layout has been initialized', async (t) => {
  const { db, api, guest, event, cancel, layout } = await setup(t, 'movie');
  const legacyId = 'uninitialized-booking';
  const owner = (await api('/auth/me', { token: guest })).body.user.id;
  insertLegacyBooking(db, legacyId, event.id, owner);

  const result = await cancel(legacyId);
  assert.equal(result.status, 200);
  assert.equal(result.body.booking.selection, undefined);
  assert.equal(freeSeats(await layout()).length, 12);
});

test('adds cinema seats to an empty map and creates another bounded page when needed', async (t) => {
  const { layout, addSeats } = await setup(t, 'movie', 0);
  assert.deepEqual(await layout(), { kind: 'movie', page: 1, pageCount: 1, ticketPrice: 20, rows: [] });
  assert.equal((await addSeats(81)).status, 200);
  assert.equal(freeSeats(await layout()).length, 80);
  const second = await layout(2);
  assert.equal(second.pageCount, 2);
  assert.deepEqual(freeSeats(second).map(({ id }) => id), ['I1']);
});

test('a failed booking write rolls back the numbered seat claim', async (t) => {
  const { db, book, layout } = await setup(t, 'movie');
  db.exec(`
    CREATE TRIGGER fail_assigned_booking BEFORE INSERT ON bookings
    BEGIN
      SELECT RAISE(ABORT, 'Injected assignment write failure');
    END;
  `);
  t.mock.method(console, 'error', () => {});
  assert.equal((await book({ tickets: 1, seatIds: ['A1'] })).status, 500);
  assert.equal(freeSeats(await layout()).length, 12);
  db.exec('DROP TRIGGER fail_assigned_booking');
  assert.equal((await book({ tickets: 1, seatIds: ['A1'] })).status, 201);
});

test('unassigned reservations keep working when an administrator changes the listing type', async (t) => {
  const { api, admin, path, book, cancel, layout } = await setup(t, 'live');
  const old = await book({ tickets: 3 });
  assert.equal(old.status, 201);
  const convert = (kind: 'live' | 'movie') => api(path, { token: admin, method: 'PUT', body: { kind } });
  assert.equal((await convert('movie')).status, 200);
  assert.equal(freeSeats(await layout()).length, 9);
  const second = await book({ tickets: 2 });
  assert.equal(second.status, 201);
  assert.equal((await convert('live')).status, 200);
  assert.equal((await cancel(second.body.booking.id)).status, 200);
  assert.equal((await cancel(old.body.booking.id)).status, 200);
  const sections = liveSections(await layout());
  assert.equal(sections.floor.seatsAvailable + sections.front.seatsAvailable + sections.balcony.seatsAvailable, 12);
});
