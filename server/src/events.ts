import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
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

export function readEvent(db: DatabaseSync, id: string, includeDeleted = false): EventRow {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
  if (!event || (event.deleted_at !== null && !includeDeleted)) {
    throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  }
  return event;
}

export function requireFutureEvent(event: EventRow, timestamp: string) {
  if (event.date_time <= timestamp) throw new ApiError(409, 'EVENT_STARTED', 'This event has already started.');
}

export function setEventAvailability(db: DatabaseSync, event: EventRow, seatsAvailable: number) {
  db.prepare('UPDATE events SET seats_available = ? WHERE id = ?').run(seatsAvailable, event.id);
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

function eventWrite<T>(write: () => T): T {
  try {
    return write();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, 'EVENT_CODE_IN_USE', 'That event code is already in use.');
    }
    throw error;
  }
}

export function createEvent(db: DatabaseSync, input: unknown) {
  const values = eventValues(input);
  const id = randomUUID();
  eventWrite(() => db.prepare(`
    INSERT INTO events (id, event_code, name, venue, category, date_time, ticket_price_cents, seats_available,
      description, image_key, kind, runtime_minutes, title_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, values.event_code, values.name, values.venue, values.category, values.date_time,
    values.ticket_price_cents, values.seats_available, values.description, values.image_key,
    values.kind, values.runtime_minutes, values.title_code));
  return publicEvent({ id, ...values, deleted_at: null });
}

function updateEvent(db: DatabaseSync, id: string, rest: unknown, now: () => Date) {
  const input = objectInput(rest);
  return writeInventory(db, now, () => {
    const event = readEvent(db, id);
    const clearMovieFields = input.kind === 'live' ? { runtimeMinutes: null, titleCode: null } : {};
    const values = eventValues({ ...publicEvent(event), ...clearMovieFields, ...input });
    if (values.kind !== event.kind || values.date_time !== event.date_time ||
        values.name !== event.name || values.venue !== event.venue) requireNoEventHolds(db, id);
    if (input.seatsAvailable !== undefined) validateCapacity(db, id, values.seats_available);
    if (event.kind !== values.kind) resetLayout(db, event);
    else if (input.seatsAvailable !== undefined) resizeLayout(db, event, values.seats_available);
    eventWrite(() => db.prepare(`
      UPDATE events SET
        event_code = ?, name = ?, venue = ?, category = ?, date_time = ?, ticket_price_cents = ?,
        seats_available = ?, description = ?, image_key = ?, kind = ?, runtime_minutes = ?, title_code = ?
      WHERE id = ?
    `).run(values.event_code, values.name, values.venue, values.category, values.date_time,
      values.ticket_price_cents, values.seats_available, values.description, values.image_key,
      values.kind, values.runtime_minutes, values.title_code, id));
    return publicEvent({ ...event, ...values });
  });
}

function archiveEvent(db: DatabaseSync, id: string, timestamp: string) {
  const result = db.prepare('UPDATE events SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(timestamp, id);
  if (result.changes === 0) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
}

function validateCapacity(db: DatabaseSync, id: string, available: number) {
  const confirmed = db.prepare(`
    SELECT COALESCE(SUM(tickets), 0) AS count FROM (
      SELECT tickets FROM bookings WHERE event_id = ? AND status = 'confirmed'
      UNION ALL
      SELECT tickets FROM payment_holds WHERE event_id = ? AND status = 'held'
    )
  `).get(id, id) as { count: number };
  if (available + confirmed.count > MAX_SEATS) {
    invalid('Available seats plus outstanding reservations exceed the event inventory limit.');
  }
}

function addSeats(db: DatabaseSync, id: string, input: unknown, now: () => Date) {
  const seats = seatCount(objectInput(input).seats, 'Seats to add');
  return writeInventory(db, now, () => {
    const event = readEvent(db, id);
    const available = event.seats_available + seats;
    validateCapacity(db, id, available);
    resizeLayout(db, event, available);
    return setEventAvailability(db, event, available);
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

function findEvents(db: DatabaseSync, query: Record<string, unknown>, now: Date, isAdmin: boolean) {
  const { includePast } = query;
  if (includePast !== undefined && includePast !== 'true' && includePast !== 'false') {
    invalid('includePast must be true or false.');
  }
  if (includePast === 'true' && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'An administrator account is required.');

  const filters = ['deleted_at IS NULL'];
  const parameters: SQLInputValue[] = [];
  function where(clause: string, ...values: SQLInputValue[]) {
    filters.push(clause);
    parameters.push(...values);
  }

  if (includePast !== 'true') where('date_time > ?', now.toISOString());

  const name = queryText(query.name, 'Name');
  const venue = queryText(query.venue, 'Venue');
  const category = queryText(query.category, 'Category');
  const kind = query.kind === undefined ? undefined : listingKind(query.kind);
  const keyword = queryText(query.q, 'Keyword')?.toLowerCase();
  const from = query.from === undefined ? undefined : isoDate(query.from, 'From date', 'start');
  const to = query.to === undefined ? undefined : isoDate(query.to, 'To date', 'end');
  const min = queryPrice(query.minPrice, 'Minimum price');
  const max = queryPrice(query.maxPrice, 'Maximum price');

  if (from !== undefined && to !== undefined && from > to) invalid('From date must be on or before the to date.');
  if (min !== undefined && max !== undefined && min > max) invalid('Minimum price must not exceed maximum price.');
  if (name) where('instr(fold_case(name), ?) > 0', name.toLowerCase());
  if (venue) where('instr(fold_case(venue), ?) > 0', venue.toLowerCase());
  if (category) where('fold_case(category) = ?', category.toLowerCase());
  if (kind) where('kind = ?', kind);
  if (keyword) where('(instr(fold_case(name), ?) > 0 OR instr(fold_case(venue), ?) > 0 OR instr(fold_case(category), ?) > 0 OR instr(fold_case(event_code), ?) > 0)', keyword, keyword, keyword, keyword);
  if (from !== undefined) where('date_time >= ?', from);
  if (to !== undefined) where('date_time <= ?', to);
  if (min !== undefined) where('ticket_price_cents >= ?', min);
  if (max !== undefined) where('ticket_price_cents <= ?', max);

  const rows = db.prepare(`
    SELECT * FROM events WHERE ${filters.join(' AND ')}
    ORDER BY date_time, name COLLATE NOCASE, id
  `).all(...parameters) as EventRow[];
  return rows.map(publicEvent);
}

export function eventRoutes(db: DatabaseSync, now: () => Date) {
  const router = Router();

  router.get(['/', '/search'], (request, response) => {
    response.json({ events: findEvents(db, request.query, now(), response.locals.user.role === 'admin') });
  });
  router.post('/', adminOnly, (request, response) => {
    response.status(201).json({ event: createEvent(db, request.body) });
  });
  router.get('/:id/layout', (request, response) => {
    const layout = readTransaction(db, () => readLayout(db, readEvent(db, request.params.id), request.query.page));
    response.json({ layout });
  });
  router.get('/:id', (request, response) => {
    response.json({ event: publicEvent(readEvent(db, request.params.id)) });
  });
  router.put('/:id', adminOnly, (request, response) => {
    response.json({ event: updateEvent(db, request.params.id, request.body, now) });
  });
  router.delete('/:id', adminOnly, (request, response) => {
    writeInventory(db, now, (_current, timestamp) => {
      requireNoEventHolds(db, request.params.id);
      archiveEvent(db, request.params.id, timestamp);
    });
    response.status(204).end();
  });
  router.post('/:id/add-seats', adminOnly, (request, response) => {
    response.json({ event: addSeats(db, request.params.id, request.body, now) });
  });

  return router;
}
