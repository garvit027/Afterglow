import type { DatabaseSync } from 'node:sqlite';
import { ApiError, invalid } from './errors.ts';
import type { EventRow } from './events.ts';

const SEATS_PER_ROW = 10;
const ROWS_PER_PAGE = 8;
const SLOTS_PER_PAGE = SEATS_PER_ROW * ROWS_PER_PAGE;

type Range = { first_slot: number; last_slot: number };
type BlockPurpose = 'booked' | 'legacy' | 'removed';
type MovieState = { slotCount: number; legacy?: Range };

function readMovieState(db: DatabaseSync, event: EventRow): MovieState {
  const stored = db.prepare('SELECT slot_count FROM movie_layouts WHERE event_id = ?')
    .get(event.id) as { slot_count: number } | undefined;
  if (stored) return { slotCount: stored.slot_count };

  const confirmed = db.prepare(`
    SELECT COALESCE(SUM(tickets), 0) AS count FROM bookings WHERE event_id = ? AND status = 'confirmed'
  `).get(event.id) as { count: number };
  const slotCount = event.seats_available + confirmed.count;
  return {
    slotCount,
    legacy: confirmed.count ? { first_slot: event.seats_available + 1, last_slot: slotCount } : undefined,
  };
}

function addBlocks(db: DatabaseSync, eventId: string, ranges: Range[], purpose: BlockPurpose, bookingId: string | null = null) {
  const insert = db.prepare(`
    INSERT INTO movie_seat_blocks (event_id, first_slot, last_slot, purpose, booking_id) VALUES (?, ?, ?, ?, ?)
  `);
  for (const range of ranges) insert.run(eventId, range.first_slot, range.last_slot, purpose, bookingId);
}

function ensureLayout(db: DatabaseSync, event: EventRow) {
  const state = readMovieState(db, event);
  const inserted = db.prepare('INSERT OR IGNORE INTO movie_layouts (event_id, slot_count) VALUES (?, ?)')
    .run(event.id, state.slotCount);
  if (inserted.changes && state.legacy) addBlocks(db, event.id, [state.legacy], 'legacy');
  return state.slotCount;
}

function rowLabel(row: number) {
  let name = '';
  for (let index = row; index > 0; index = Math.floor((index - 1) / 26)) {
    name = String.fromCharCode(65 + ((index - 1) % 26)) + name;
  }
  return name;
}

function seatNumber(id: unknown) {
  if (typeof id !== 'string') invalid('Use a valid seat identifier such as A1.');
  const match = /^([A-Z]{1,4})(10|[1-9])$/.exec(id);
  if (!match) invalid('Use a valid seat identifier such as A1.');
  let row = 0;
  for (const letter of match[1]) row = row * 26 + letter.charCodeAt(0) - 64;
  return (row - 1) * SEATS_PER_ROW + Number(match[2]);
}

function layoutBlocks(db: DatabaseSync, eventId: string, first: number, last: number) {
  return db.prepare(`
    SELECT first_slot, last_slot FROM movie_unavailable_blocks
      WHERE event_id = ? AND first_slot BETWEEN ? AND ?
    UNION ALL
    SELECT first_slot, last_slot FROM (
      SELECT first_slot, last_slot FROM movie_unavailable_blocks
        WHERE event_id = ? AND first_slot < ? ORDER BY first_slot DESC LIMIT 1
    ) WHERE last_slot >= ?
  `).all(eventId, first, last, eventId, first, first) as Range[];
}

export function moviePage(db: DatabaseSync, event: EventRow, page: number) {
  const state = readMovieState(db, event);
  const pageCount = Math.max(1, Math.ceil(state.slotCount / SLOTS_PER_PAGE));
  if (page > pageCount) invalid('This seat map page does not exist.');
  const first = (page - 1) * SLOTS_PER_PAGE + 1;
  const last = Math.min(state.slotCount, page * SLOTS_PER_PAGE);
  const blocks = state.legacy ? [state.legacy] : layoutBlocks(db, event.id, first, last);
  const unavailable = new Set<number>();
  for (const block of blocks) {
    for (let slot = Math.max(first, block.first_slot); slot <= Math.min(last, block.last_slot); slot++) {
      unavailable.add(slot);
    }
  }

  const totalRows = Math.ceil(state.slotCount / SEATS_PER_ROW);
  const rows = [];
  for (let firstSeat = first; firstSeat <= last; firstSeat += SEATS_PER_ROW) {
    const row = Math.ceil(firstSeat / SEATS_PER_ROW);
    const label = rowLabel(row);
    const seats = [];
    for (let slot = firstSeat; slot < firstSeat + SEATS_PER_ROW && slot <= last; slot++) {
      const number = slot - firstSeat + 1;
      const id = `${label}${number}`;
      const recommended = number >= 4 && number <= 7 && row >= Math.ceil(totalRows / 3) && row <= Math.ceil(totalRows * 2 / 3);
      seats.push({ id, label: id, number, available: !unavailable.has(slot), ...(recommended ? { recommended: true } : {}) });
    }
    rows.push({ label, seats });
  }
  return { page, pageCount, ticketPrice: event.ticket_price_cents / 100, rows };
}

function takeHighestFree(db: DatabaseSync, eventId: string, slots: number, count: number) {
  const selected: Range[] = [];
  let remaining = count;
  let last = slots;
  const take = (first: number) => {
    const length = Math.min(remaining, Math.max(0, last - first + 1));
    if (length) selected.push({ first_slot: last - length + 1, last_slot: last });
    remaining -= length;
  };
  const occupied = db.prepare(`
    SELECT first_slot, last_slot FROM movie_unavailable_blocks WHERE event_id = ? ORDER BY first_slot DESC
  `).iterate(eventId) as IterableIterator<Range>;
  for (const block of occupied) {
    take(block.last_slot + 1);
    if (remaining === 0) return selected;
    last = block.first_slot - 1;
  }
  take(1);
  if (remaining) throw new Error('Movie seat blocks and event inventory are inconsistent.');
  return selected;
}

export function planMovieSeats(db: DatabaseSync, event: EventRow, tickets: number, selection: unknown) {
  if (selection === undefined) return undefined;
  if (!Array.isArray(selection) || selection.length !== tickets) invalid('Choose exactly one seat for every ticket.');
  const selected = selection.map(seatNumber);
  if (new Set(selected).size !== selected.length) invalid('Choose a different seat for every ticket.');

  const state = readMovieState(db, event);
  if (selected.some((slot) => slot > state.slotCount)) invalid('Choose seats that exist for this screening.');
  const nearestBlock = db.prepare(`
    SELECT last_slot FROM movie_unavailable_blocks WHERE event_id = ? AND first_slot <= ?
    ORDER BY first_slot DESC LIMIT 1
  `);
  const isUnavailable = (slot: number) => state.legacy
    ? slot >= state.legacy.first_slot
    : Number(nearestBlock.get(event.id, slot)?.last_slot ?? 0) >= slot;
  if (selected.some(isUnavailable)) {
    throw new ApiError(409, 'SEATS_UNAVAILABLE', 'Some selected seats are no longer available. Choose available seats.');
  }
  return { slots: selected, selection: { kind: 'movie' as const, seatIds: selection as string[] } };
}

function movieClaimRanges(db: DatabaseSync, event: EventRow, tickets: number, selected?: number[]) {
  const slots = ensureLayout(db, event);
  return selected?.map((slot) => ({ first_slot: slot, last_slot: slot })) ?? takeHighestFree(db, event.id, slots, tickets);
}

export function reserveMovieSeats(db: DatabaseSync, event: EventRow, bookingId: string, tickets: number, selected?: number[]) {
  addBlocks(db, event.id, movieClaimRanges(db, event, tickets, selected), 'booked', bookingId);
}

export function holdMovieSeats(db: DatabaseSync, event: EventRow, holdId: string, tickets: number, selected?: number[]) {
  const ranges = movieClaimRanges(db, event, tickets, selected);
  const insert = db.prepare('INSERT INTO movie_hold_blocks (event_id, first_slot, last_slot, hold_id) VALUES (?, ?, ?, ?)');
  for (const range of ranges) insert.run(event.id, range.first_slot, range.last_slot, holdId);
}

export function releaseHeldMovieSeats(db: DatabaseSync, holdId: string) {
  db.prepare('DELETE FROM movie_hold_blocks WHERE hold_id = ?').run(holdId);
}

export function confirmHeldMovieSeats(db: DatabaseSync, holdId: string, bookingId: string) {
  db.prepare(`
    INSERT INTO movie_seat_blocks (event_id, first_slot, last_slot, purpose, booking_id)
    SELECT event_id, first_slot, last_slot, 'booked', ? FROM movie_hold_blocks WHERE hold_id = ?
  `).run(bookingId, holdId);
  releaseHeldMovieSeats(db, holdId);
}

export function releaseMovieSeats(db: DatabaseSync, event: EventRow, bookingId: string, tickets: number) {
  ensureLayout(db, event);
  const deleted = db.prepare('DELETE FROM movie_seat_blocks WHERE booking_id = ?').run(bookingId);
  if (deleted.changes) return;

  // Old quantity-only bookings share a single block without public seat assignments.
  const legacy = db.prepare(`
    SELECT first_slot, last_slot FROM movie_seat_blocks WHERE event_id = ? AND purpose = 'legacy'
  `).get(event.id) as Range | undefined;
  if (!legacy || legacy.last_slot - legacy.first_slot + 1 < tickets) throw new Error('Legacy movie seat allocation is inconsistent.');
  if (legacy.last_slot - legacy.first_slot + 1 === tickets) {
    db.prepare('DELETE FROM movie_seat_blocks WHERE event_id = ? AND first_slot = ?').run(event.id, legacy.first_slot);
  } else {
    db.prepare('UPDATE movie_seat_blocks SET last_slot = ? WHERE event_id = ? AND first_slot = ?')
      .run(legacy.last_slot - tickets, event.id, legacy.first_slot);
  }
}

export function resizeMovie(db: DatabaseSync, event: EventRow, difference: number) {
  if (!difference) return;
  const slots = ensureLayout(db, event);
  if (difference < 0) {
    addBlocks(db, event.id, takeHighestFree(db, event.id, slots, -difference), 'removed');
    return;
  }

  let remaining = difference;
  const returned: Range[] = [];
  const removed = db.prepare(`
    SELECT first_slot, last_slot FROM movie_seat_blocks WHERE event_id = ? AND purpose = 'removed' ORDER BY first_slot
  `).iterate(event.id) as IterableIterator<Range>;
  for (const block of removed) {
    returned.push(block);
    remaining -= Math.min(remaining, block.last_slot - block.first_slot + 1);
    if (!remaining) break;
  }

  let toRestore = difference - remaining;
  const remove = db.prepare('DELETE FROM movie_seat_blocks WHERE event_id = ? AND first_slot = ?');
  const shorten = db.prepare('UPDATE movie_seat_blocks SET first_slot = ? WHERE event_id = ? AND first_slot = ?');
  for (const block of returned) {
    const length = block.last_slot - block.first_slot + 1;
    if (toRestore >= length) remove.run(event.id, block.first_slot);
    else shorten.run(block.first_slot + toRestore, event.id, block.first_slot);
    toRestore -= Math.min(toRestore, length);
  }
  if (remaining) {
    db.prepare('UPDATE movie_layouts SET slot_count = ? WHERE event_id = ?').run(slots + remaining, event.id);
  }
}
