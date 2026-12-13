import { randomUUID } from 'node:crypto';
import type { Database, Queryable } from './database.ts';
import { Router } from 'express';
import { adminOnly } from './auth.ts';
import { readTransaction } from './database.ts';
import { ApiError, invalid, isUniqueViolation } from './errors.ts';
import { requireNoEventHolds, writeInventory } from './payment-inventory.ts';
import { readLayout, resetLayout, resizeLayout } from './layouts.ts';
import { isoDate, MAX_SEATS, nullableText, objectInput, priceInCents, seatCount, textInput } from './input.ts';

type ListingKind = 'live' | 'movie';

export type EventRow = {
  id: string;
  event_code: string;
  name: string;
  venue: string;
  category: string;
  date_time: string;
  ticket_price_cents: number;
  seats_available: number;
  description: string | null;
  image_key: string | null;
  deleted_at: string | null;
  kind: ListingKind;
  runtime_minutes: number | null;
  title_code: string | null;
};

export function publicEvent(event: EventRow) {
  return {
    id: event.id,
    eventCode: event.event_code,
    name: event.name,
    venue: event.venue,
    category: event.category,
    kind: event.kind,
    dateTime: event.date_time,
    ticketPrice: event.ticket_price_cents / 100,
    seatsAvailable: event.seats_available,
    ...(event.description === null ? {} : { description: event.description }),
    ...(event.image_key === null ? {} : { imageKey: event.image_key }),
    ...(event.runtime_minutes === null ? {} : { runtimeMinutes: event.runtime_minutes }),
    ...(event.title_code === null ? {} : { titleCode: event.title_code }),
    ...(event.deleted_at === null ? {} : { isDeleted: true as const }),
  };
}

export async function readEvent(db: Queryable, id: string, includeDeleted = false): Promise<EventRow> {
  const { rows: [event] } = await db.query<EventRow>('SELECT * FROM events WHERE id = $1', [id]);
  if (!event || (event.deleted_at !== null && !includeDeleted)) {
    throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  }
  return event;
}

export function requireFutureEvent(event: EventRow, timestamp: string) {
  if (event.date_time <= timestamp) throw new ApiError(409, 'EVENT_STARTED', 'This event has already started.');
}

export async function setEventAvailability(db: Queryable, event: EventRow, seatsAvailable: number) {
  await db.query('UPDATE events SET seats_available = $1 WHERE id = $2', [seatsAvailable, event.id]);
  return publicEvent({ ...event, seats_available: seatsAvailable });
}

function listingKind(value: unknown): ListingKind {
  if (value !== 'live' && value !== 'movie') invalid('Listing kind must be live or movie.');
  return value;
}

function codeInput(value: unknown, label: string) {
  const code = textInput(value, label, 40).toUpperCase();
  return textInput(code, label, 40);
}

function runtimeInput(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 600) {
    invalid('Runtime must be a whole number between 1 and 600 minutes.');
  }
  return value;
}

function eventValues(value: unknown) {
  const input = objectInput(value);
  const kind = input.kind === undefined ? 'live' : listingKind(input.kind);
  const runtime = runtimeInput(input.runtimeMinutes);
  const titleCode = input.titleCode == null ? null : codeInput(input.titleCode, 'Title code');
  if (kind === 'live' && (runtime !== null || titleCode !== null)) {
    invalid('Runtime and title code are available for movie listings.');
  }
  return {
    event_code: codeInput(input.eventCode, 'Event code'),
    name: textInput(input.name, 'Event name', 120),
    venue: textInput(input.venue, 'Venue', 160),
    category: textInput(input.category, 'Category', 60),
    date_time: isoDate(input.dateTime, 'Start date and time'),
    ticket_price_cents: priceInCents(input.ticketPrice, 'Ticket price'),
    seats_available: seatCount(input.seatsAvailable, 'Available seats', 0),
    description: nullableText(input.description, 'Description', 1500),
    image_key: nullableText(input.imageKey, 'Image key', 80),
    kind,
    runtime_minutes: runtime,
    title_code: titleCode,
  };
}

async function eventWrite<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, 'EVENT_CODE_IN_USE', 'That event code is already in use.');
    }
    throw error;
  }
}

export async function createEvent(db: Queryable, input: unknown) {
  const values = eventValues(input);
  const id = randomUUID();
  await eventWrite(() => db.query(`
    INSERT INTO events (id, event_code, name, venue, category, date_time, ticket_price_cents, seats_available,
      description, image_key, kind, runtime_minutes, title_code)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  `, [id, values.event_code, values.name, values.venue, values.category, values.date_time,
    values.ticket_price_cents, values.seats_available, values.description, values.image_key,
    values.kind, values.runtime_minutes, values.title_code]));
  return publicEvent({ id, ...values, deleted_at: null });
}

function updateEvent(db: Database, id: string, rest: unknown, now: () => Date) {
  const input = objectInput(rest);
  return writeInventory(db, now, async (tx) => {
    const event = await readEvent(tx, id);
    const clearMovieFields = input.kind === 'live' ? { runtimeMinutes: null, titleCode: null } : {};
    const values = eventValues({ ...publicEvent(event), ...clearMovieFields, ...input });
    if (values.kind !== event.kind || values.date_time !== event.date_time ||
        values.name !== event.name || values.venue !== event.venue) await requireNoEventHolds(tx, id);
    if (input.seatsAvailable !== undefined) await validateCapacity(tx, id, values.seats_available);
    if (event.kind !== values.kind) await resetLayout(tx, event);
    else if (input.seatsAvailable !== undefined) await resizeLayout(tx, event, values.seats_available);
    await eventWrite(() => tx.query(`
      UPDATE events SET
        event_code = $1, name = $2, venue = $3, category = $4, date_time = $5, ticket_price_cents = $6,
        seats_available = $7, description = $8, image_key = $9, kind = $10, runtime_minutes = $11, title_code = $12
      WHERE id = $13
    `, [values.event_code, values.name, values.venue, values.category, values.date_time,
      values.ticket_price_cents, values.seats_available, values.description, values.image_key,
      values.kind, values.runtime_minutes, values.title_code, id]));
    return publicEvent({ ...event, ...values });
  });
}

async function archiveEvent(db: Queryable, id: string, timestamp: string) {
  const result = await db.query('UPDATE events SET deleted_at = $1 WHERE id = $2 AND deleted_at IS NULL', [timestamp, id]);
  if (result.rowCount === 0) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
}

async function validateCapacity(db: Queryable, id: string, available: number) {
  const { rows: [confirmed] } = await db.query<{ count: number }>(`
    SELECT COALESCE(SUM(tickets), 0) AS count FROM (
      SELECT tickets FROM bookings WHERE event_id = $1 AND status = 'confirmed'
      UNION ALL
      SELECT tickets FROM payment_holds WHERE event_id = $1 AND status = 'held'
    ) AS outstanding
  `, [id]);
  if (available + confirmed.count > MAX_SEATS) {
    invalid('Available seats plus outstanding reservations exceed the event inventory limit.');
  }
}

function addSeats(db: Database, id: string, input: unknown, now: () => Date) {
  const seats = seatCount(objectInput(input).seats, 'Seats to add');
  return writeInventory(db, now, async (tx) => {
    const event = await readEvent(tx, id);
    const available = event.seats_available + seats;
    await validateCapacity(tx, id, available);
    await resizeLayout(tx, event, available);
    return setEventAvailability(tx, event, available);
  });
}

function queryText(value: unknown, label: string) {
  if (value === undefined || (typeof value === 'string' && !value.trim())) return undefined;
  return textInput(value, label, 160);
}

function queryPrice(value: unknown, label: string) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) invalid(`${label} must be a decimal price.`);
  return priceInCents(Number(value), label);
}

async function findEvents(db: Queryable, query: Record<string, unknown>, now: Date, isAdmin: boolean) {
  const { includePast } = query;
  if (includePast !== undefined && includePast !== 'true' && includePast !== 'false') {
    invalid('includePast must be true or false.');
  }
  if (includePast === 'true' && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'An administrator account is required.');

  const filters = ['deleted_at IS NULL'];
  const parameters: (string | number)[] = [];
  function bind(value: string | number) {
    parameters.push(value);
    return `$${parameters.length}`;
  }

  if (includePast !== 'true') filters.push(`date_time > ${bind(now.toISOString())}`);

  const name = queryText(query.name, 'Name');
  const venue = queryText(query.venue, 'Venue');
  const category = queryText(query.category, 'Category');
  const kind = query.kind === undefined ? undefined : listingKind(query.kind);
  const keyword = queryText(query.q, 'Keyword');
  const from = query.from === undefined ? undefined : isoDate(query.from, 'From date', 'start');
  const to = query.to === undefined ? undefined : isoDate(query.to, 'To date', 'end');
  const min = queryPrice(query.minPrice, 'Minimum price');
  const max = queryPrice(query.maxPrice, 'Maximum price');

  if (from !== undefined && to !== undefined && from > to) invalid('From date must be on or before the to date.');
  if (min !== undefined && max !== undefined && min > max) invalid('Minimum price must not exceed maximum price.');
  if (name) filters.push(`strpos(lower(name), lower(${bind(name)})) > 0`);
  if (venue) filters.push(`strpos(lower(venue), lower(${bind(venue)})) > 0`);
  if (category) filters.push(`lower(category) = lower(${bind(category)})`);
  if (kind) filters.push(`kind = ${bind(kind)}`);
  if (keyword) {
    const value = `lower(${bind(keyword)})`;
    filters.push(`(strpos(lower(name), ${value}) > 0 OR strpos(lower(venue), ${value}) > 0
      OR strpos(lower(category), ${value}) > 0 OR strpos(lower(event_code), ${value}) > 0)`);
  }
  if (from !== undefined) filters.push(`date_time >= ${bind(from)}`);
  if (to !== undefined) filters.push(`date_time <= ${bind(to)}`);
  if (min !== undefined) filters.push(`ticket_price_cents >= ${bind(min)}`);
  if (max !== undefined) filters.push(`ticket_price_cents <= ${bind(max)}`);

  const { rows } = await db.query<EventRow>(`
    SELECT * FROM events WHERE ${filters.join(' AND ')}
    ORDER BY date_time, lower(name) COLLATE "C", id
  `, parameters);
  return rows.map(publicEvent);
}

export function eventRoutes(db: Database, now: () => Date) {
  const router = Router();

  router.get(['/', '/search'], async (request, response) => {
    response.json({ events: await findEvents(db, request.query, now(), response.locals.user.role === 'admin') });
  });
  router.post('/', adminOnly, async (request, response) => {
    response.status(201).json({ event: await createEvent(db, request.body) });
  });
  router.get('/:id/layout', async (request, response) => {
    const layout = await readTransaction(db, async (tx) => readLayout(tx, await readEvent(tx, request.params.id), request.query.page));
    response.json({ layout });
  });
  router.get('/:id', async (request, response) => {
    response.json({ event: publicEvent(await readEvent(db, request.params.id)) });
  });
  router.put('/:id', adminOnly, async (request, response) => {
    response.json({ event: await updateEvent(db, request.params.id, request.body, now) });
  });
  router.delete('/:id', adminOnly, async (request, response) => {
    await writeInventory(db, now, async (tx, _current, timestamp) => {
      await requireNoEventHolds(tx, request.params.id);
      await archiveEvent(tx, request.params.id, timestamp);
    });
    response.status(204).end();
  });
  router.post('/:id/add-seats', adminOnly, async (request, response) => {
    response.json({ event: await addSeats(db, request.params.id, request.body, now) });
  });

  return router;
}
