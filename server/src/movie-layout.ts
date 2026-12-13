import type { Queryable } from './database.ts';
import { ApiError, invalid } from './errors.ts';
import type { EventRow } from './events.ts';

const SEATS_PER_ROW = 10;
const ROWS_PER_PAGE = 8;
const SLOTS_PER_PAGE = SEATS_PER_ROW * ROWS_PER_PAGE;

type Range = { first_slot: number; last_slot: number };
type BlockPurpose = 'booked' | 'legacy' | 'removed';
type MovieState = { slotCount: number; legacy?: Range };

async function readMovieState(db: Queryable, event: EventRow): Promise<MovieState> {
  const { rows: [stored] } = await db.query<{ slot_count: number }>(
    'SELECT slot_count FROM movie_layouts WHERE event_id = $1', [event.id],
  );
  if (stored) return { slotCount: stored.slot_count };

  const { rows: [confirmed] } = await db.query<{ count: number }>(`
    SELECT COALESCE(SUM(tickets), 0) AS count FROM bookings WHERE event_id = $1 AND status = 'confirmed'
  `, [event.id]);
  const slotCount = event.seats_available + confirmed.count;
  return {
    slotCount,
    legacy: confirmed.count ? { first_slot: event.seats_available + 1, last_slot: slotCount } : undefined,
  };
}

async function addBlocks(db: Queryable, eventId: string, ranges: Range[], purpose: BlockPurpose, bookingId: string | null = null) {
  await db.query(`
    INSERT INTO movie_seat_blocks (event_id, first_slot, last_slot, purpose, booking_id)
    SELECT $1, first_slot, last_slot, $4, $5
    FROM unnest($2::integer[], $3::integer[]) AS ranges(first_slot, last_slot)
  `, [eventId, ranges.map((range) => range.first_slot), ranges.map((range) => range.last_slot), purpose, bookingId]);
}

async function ensureLayout(db: Queryable, event: EventRow) {
  const state = await readMovieState(db, event);
  const inserted = await db.query(`
    INSERT INTO movie_layouts (event_id, slot_count) VALUES ($1, $2)
    ON CONFLICT (event_id) DO NOTHING
  `, [event.id, state.slotCount]);
  if (inserted.rowCount && state.legacy) await addBlocks(db, event.id, [state.legacy], 'legacy');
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

async function layoutBlocks(db: Queryable, eventId: string, first: number, last: number) {
  const { rows } = await db.query<Range>(`
    SELECT first_slot, last_slot FROM movie_unavailable_blocks
      WHERE event_id = $1 AND first_slot BETWEEN $2 AND $3
    UNION ALL
    SELECT first_slot, last_slot FROM (
      SELECT first_slot, last_slot FROM movie_unavailable_blocks
        WHERE event_id = $1 AND first_slot < $2 ORDER BY first_slot DESC LIMIT 1
    ) AS preceding WHERE last_slot >= $2
  `, [eventId, first, last]);
  return rows;
}

export async function moviePage(db: Queryable, event: EventRow, page: number) {
  const state = await readMovieState(db, event);
  const pageCount = Math.max(1, Math.ceil(state.slotCount / SLOTS_PER_PAGE));
  if (page > pageCount) invalid('This seat map page does not exist.');
  const first = (page - 1) * SLOTS_PER_PAGE + 1;
  const last = Math.min(state.slotCount, page * SLOTS_PER_PAGE);
  const blocks = state.legacy ? [state.legacy] : await layoutBlocks(db, event.id, first, last);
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

async function takeHighestFree(db: Queryable, eventId: string, slots: number, count: number) {
  // Find the gaps between occupied ranges and return only the highest requested seats.
  const { rows } = await db.query<Range>(`
    WITH occupied AS (
      SELECT first_slot, last_slot FROM movie_unavailable_blocks WHERE event_id = $1
    ), gaps AS (
      SELECT last_slot + 1 AS first_slot,
        lag(first_slot, 1, $2::integer + 1) OVER (ORDER BY first_slot DESC) - 1 AS last_slot
      FROM occupied
      UNION ALL
      SELECT 1, COALESCE(MIN(first_slot) - 1, $2::integer) FROM occupied
    ), ranked AS (
      SELECT first_slot, last_slot,
        COALESCE(SUM(last_slot - first_slot + 1) OVER (
          ORDER BY first_slot DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ), 0) AS already_selected
      FROM gaps WHERE last_slot >= first_slot
    )
    SELECT GREATEST(first_slot, last_slot - ($3::integer - already_selected) + 1)::integer AS first_slot, last_slot
    FROM ranked WHERE already_selected < $3 ORDER BY first_slot DESC
  `, [eventId, slots, count]);
  const selected = rows.reduce((total, range) => total + range.last_slot - range.first_slot + 1, 0);
  if (selected !== count) throw new Error('Movie seat blocks and event inventory are inconsistent.');
  return rows;
}

export async function planMovieSeats(db: Queryable, event: EventRow, tickets: number, selection: unknown) {
  if (selection === undefined) return undefined;
  if (!Array.isArray(selection) || selection.length !== tickets) invalid('Choose exactly one seat for every ticket.');
  const selected = selection.map(seatNumber);
  if (new Set(selected).size !== selected.length) invalid('Choose a different seat for every ticket.');

  const state = await readMovieState(db, event);
  if (selected.some((slot) => slot > state.slotCount)) invalid('Choose seats that exist for this screening.');
  const legacy = state.legacy;
  const unavailable = legacy
    ? selected.some((slot) => slot >= legacy.first_slot)
    : (await db.query(`
        SELECT 1 FROM unnest($2::integer[]) AS selected(slot)
        JOIN LATERAL (
          SELECT last_slot FROM movie_unavailable_blocks
          WHERE event_id = $1 AND first_slot <= selected.slot ORDER BY first_slot DESC LIMIT 1
        ) AS block ON block.last_slot >= selected.slot
        LIMIT 1
      `, [event.id, selected])).rows.length > 0;
  if (unavailable) {
    throw new ApiError(409, 'SEATS_UNAVAILABLE', 'Some selected seats are no longer available. Choose available seats.');
  }
  return { slots: selected, selection: { kind: 'movie' as const, seatIds: selection as string[] } };
}

async function movieClaimRanges(db: Queryable, event: EventRow, tickets: number, selected?: number[]) {
  const slots = await ensureLayout(db, event);
  return selected?.map((slot) => ({ first_slot: slot, last_slot: slot })) ?? takeHighestFree(db, event.id, slots, tickets);
}

export async function reserveMovieSeats(db: Queryable, event: EventRow, bookingId: string, tickets: number, selected?: number[]) {
  await addBlocks(db, event.id, await movieClaimRanges(db, event, tickets, selected), 'booked', bookingId);
}

export async function holdMovieSeats(db: Queryable, event: EventRow, holdId: string, tickets: number, selected?: number[]) {
  const ranges = await movieClaimRanges(db, event, tickets, selected);
  await db.query(`
    INSERT INTO movie_hold_blocks (event_id, first_slot, last_slot, hold_id)
    SELECT $1, first_slot, last_slot, $4
    FROM unnest($2::integer[], $3::integer[]) AS ranges(first_slot, last_slot)
  `, [event.id, ranges.map((range) => range.first_slot), ranges.map((range) => range.last_slot), holdId]);
}

export async function releaseHeldMovieSeats(db: Queryable, holdId: string) {
  await db.query('DELETE FROM movie_hold_blocks WHERE hold_id = $1', [holdId]);
}

export async function confirmHeldMovieSeats(db: Queryable, holdId: string, bookingId: string) {
  await db.query(`
    INSERT INTO movie_seat_blocks (event_id, first_slot, last_slot, purpose, booking_id)
    SELECT event_id, first_slot, last_slot, 'booked', $1 FROM movie_hold_blocks WHERE hold_id = $2
  `, [bookingId, holdId]);
  await releaseHeldMovieSeats(db, holdId);
}

export async function releaseMovieSeats(db: Queryable, event: EventRow, bookingId: string, tickets: number) {
  await ensureLayout(db, event);
  const deleted = await db.query('DELETE FROM movie_seat_blocks WHERE booking_id = $1', [bookingId]);
  if (deleted.rowCount) return;

  // Old quantity-only bookings share a single block without public seat assignments.
  const { rows: [legacy] } = await db.query<Range>(`
    SELECT first_slot, last_slot FROM movie_seat_blocks WHERE event_id = $1 AND purpose = 'legacy'
  `, [event.id]);
  if (!legacy || legacy.last_slot - legacy.first_slot + 1 < tickets) throw new Error('Legacy movie seat allocation is inconsistent.');
  if (legacy.last_slot - legacy.first_slot + 1 === tickets) {
    await db.query('DELETE FROM movie_seat_blocks WHERE event_id = $1 AND first_slot = $2', [event.id, legacy.first_slot]);
  } else {
    await db.query('UPDATE movie_seat_blocks SET last_slot = $1 WHERE event_id = $2 AND first_slot = $3',
      [legacy.last_slot - tickets, event.id, legacy.first_slot]);
  }
}

export async function resizeMovie(db: Queryable, event: EventRow, difference: number) {
  if (!difference) return;
  const slots = await ensureLayout(db, event);
  if (difference < 0) {
    await addBlocks(db, event.id, await takeHighestFree(db, event.id, slots, -difference), 'removed');
    return;
  }

  const { rows: removed } = await db.query<Range>(`
    SELECT first_slot, last_slot FROM (
      SELECT first_slot, last_slot, COALESCE(SUM(last_slot - first_slot + 1) OVER (
        ORDER BY first_slot ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ), 0) AS already_restored
      FROM movie_seat_blocks WHERE event_id = $1 AND purpose = 'removed'
    ) AS available WHERE already_restored < $2 ORDER BY first_slot
  `, [event.id, difference]);
  const fullyRestored: number[] = [];
  let remaining = difference;
  for (const block of removed) {
    const length = block.last_slot - block.first_slot + 1;
    if (remaining >= length) {
      fullyRestored.push(block.first_slot);
      remaining -= length;
    } else {
      await db.query('UPDATE movie_seat_blocks SET first_slot = $1 WHERE event_id = $2 AND first_slot = $3',
        [block.first_slot + remaining, event.id, block.first_slot]);
      remaining = 0;
      break;
    }
  }
  if (fullyRestored.length) {
    await db.query('DELETE FROM movie_seat_blocks WHERE event_id = $1 AND first_slot = ANY($2::integer[])',
      [event.id, fullyRestored]);
  }
  if (remaining) {
    await db.query('UPDATE movie_layouts SET slot_count = $1 WHERE event_id = $2', [slots + remaining, event.id]);
  }
}
