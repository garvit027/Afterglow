import type { Queryable } from './database.ts';
import { ApiError, invalid } from './errors.ts';
import type { EventRow } from './events.ts';
import { liveSections, planSectionReservation, releaseSections, resizeSections, writeSections } from './live-layout.ts';
import type { SectionId, SectionInventory } from './live-layout.ts';
import { holdMovieSeats, moviePage, planMovieSeats, releaseHeldMovieSeats, releaseMovieSeats, reserveMovieSeats, resizeMovie } from './movie-layout.ts';

export type BookingSelection =
  | { kind: 'live'; sectionId: SectionId; sectionName: string }
  | { kind: 'movie'; seatIds: string[] };

type SeatAllocation = { selection?: BookingSelection; sections?: SectionInventory };

function layoutPage(value: unknown) {
  if (value === undefined) return 1;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    invalid('Page must be a positive whole number.');
  }
  return Number(value);
}

export async function readLayout(db: Queryable, event: EventRow, page: unknown) {
  const requestedPage = layoutPage(page);
  if (event.kind === 'movie') return { kind: 'movie' as const, ...await moviePage(db, event, requestedPage) };
  if (requestedPage !== 1) invalid('This venue layout has one page.');
  return { kind: 'live' as const, sections: await liveSections(db, event) };
}

export function bookingSelection(allocation: string | null): BookingSelection | undefined {
  return allocation ? (JSON.parse(allocation) as SeatAllocation).selection : undefined;
}

export async function planLayout(
  db: Queryable,
  event: EventRow,
  tickets: number,
  input: Record<string, unknown>,
) {
  const hasSeats = input.seatIds !== undefined;
  const hasSection = input.sectionId !== undefined;
  if (hasSeats && hasSection) invalid('Choose cinema seats or a venue section.');
  if (hasSeats && event.kind !== 'movie') invalid('Assigned seats are available for movie screenings.');
  if (hasSection && event.kind !== 'live') invalid('Venue sections are available for live events.');
  if (!hasSeats && !hasSection && tickets > event.seats_available) {
    throw new ApiError(409, 'INSUFFICIENT_SEATS',
      event.seats_available === 0 ? 'This event is sold out.' : `Only ${event.seats_available} tickets are available.`);
  }

  if (event.kind === 'live') {
    return { kind: 'live' as const, ...await planSectionReservation(db, event, tickets, input.sectionId) };
  }
  const movie = await planMovieSeats(db, event, tickets, input.seatIds);
  return { kind: 'movie' as const, priceCents: event.ticket_price_cents, ...movie };
}

export async function reserveLayout(
  db: Queryable,
  event: EventRow,
  claim: { bookingId: string } | { holdId: string },
  tickets: number,
  plan: Awaited<ReturnType<typeof planLayout>>,
) {
  if (plan.kind === 'live') {
    await writeSections(db, event, plan.inventory);
    return JSON.stringify({ sections: plan.allocation, selection: plan.selection } satisfies SeatAllocation);
  }
  if ('holdId' in claim) await holdMovieSeats(db, event, claim.holdId, tickets, plan.slots);
  else await reserveMovieSeats(db, event, claim.bookingId, tickets, plan.slots);
  return plan.selection ? JSON.stringify({ selection: plan.selection } satisfies SeatAllocation) : null;
}

export async function releaseLayout(
  db: Queryable,
  event: EventRow,
  claim: { bookingId: string } | { holdId: string },
  tickets: number,
  allocation: string | null,
) {
  if (event.kind === 'movie') {
    if ('holdId' in claim) await releaseHeldMovieSeats(db, claim.holdId);
    else await releaseMovieSeats(db, event, claim.bookingId, tickets);
  } else {
    const sections = allocation ? (JSON.parse(allocation) as SeatAllocation).sections : undefined;
    await releaseSections(db, event, tickets, sections);
  }
}

export async function resizeLayout(db: Queryable, event: EventRow, available: number) {
  const difference = available - event.seats_available;
  if (event.kind === 'movie') await resizeMovie(db, event, difference);
  else await resizeSections(db, event, difference);
}

export async function resetLayout(db: Queryable, event: EventRow) {
  const { rows } = await db.query(`
    SELECT 1 FROM bookings WHERE event_id = $1 AND status = 'confirmed'
      AND seat_allocation::jsonb -> 'selection' IS NOT NULL LIMIT 1
  `, [event.id]);
  if (rows.length) throw new ApiError(409, 'LAYOUT_IN_USE', 'Cancel assigned tickets before changing this listing type.');
  await db.query('DELETE FROM live_section_inventory WHERE event_id = $1', [event.id]);
  await db.query('DELETE FROM movie_layouts WHERE event_id = $1', [event.id]);
  await db.query("UPDATE bookings SET seat_allocation = NULL WHERE event_id = $1 AND status = 'confirmed'", [event.id]);
}
