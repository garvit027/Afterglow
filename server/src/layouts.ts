import type { DatabaseSync } from 'node:sqlite';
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

export function readLayout(db: DatabaseSync, event: EventRow, page: unknown) {
  const requestedPage = layoutPage(page);
  if (event.kind === 'movie') return { kind: 'movie' as const, ...moviePage(db, event, requestedPage) };
  if (requestedPage !== 1) invalid('This venue layout has one page.');
  return { kind: 'live' as const, sections: liveSections(db, event) };
}

export function bookingSelection(allocation: string | null): BookingSelection | undefined {
  return allocation ? (JSON.parse(allocation) as SeatAllocation).selection : undefined;
}

export function planLayout(
  db: DatabaseSync,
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
    return { kind: 'live' as const, ...planSectionReservation(db, event, tickets, input.sectionId) };
  }
  const movie = planMovieSeats(db, event, tickets, input.seatIds);
  return { kind: 'movie' as const, priceCents: event.ticket_price_cents, ...movie };
}

export function reserveLayout(
  db: DatabaseSync,
  event: EventRow,
  claim: { bookingId: string } | { holdId: string },
  tickets: number,
  plan: ReturnType<typeof planLayout>,
) {
  if (plan.kind === 'live') {
    writeSections(db, event, plan.inventory);
    return JSON.stringify({ sections: plan.allocation, selection: plan.selection } satisfies SeatAllocation);
  }
  if ('holdId' in claim) holdMovieSeats(db, event, claim.holdId, tickets, plan.slots);
  else reserveMovieSeats(db, event, claim.bookingId, tickets, plan.slots);
  return plan.selection ? JSON.stringify({ selection: plan.selection } satisfies SeatAllocation) : null;
}

export function releaseLayout(
  db: DatabaseSync,
  event: EventRow,
  claim: { bookingId: string } | { holdId: string },
  tickets: number,
  allocation: string | null,
) {
  if (event.kind === 'movie') {
    if ('holdId' in claim) releaseHeldMovieSeats(db, claim.holdId);
    else releaseMovieSeats(db, event, claim.bookingId, tickets);
  } else {
    const sections = allocation ? (JSON.parse(allocation) as SeatAllocation).sections : undefined;
    releaseSections(db, event, tickets, sections);
  }
}

export function resizeLayout(db: DatabaseSync, event: EventRow, available: number) {
  const difference = available - event.seats_available;
  if (event.kind === 'movie') resizeMovie(db, event, difference);
  else resizeSections(db, event, difference);
}

export function resetLayout(db: DatabaseSync, event: EventRow) {
  const assigned = db.prepare(`
    SELECT 1 FROM bookings WHERE event_id = ? AND status = 'confirmed'
      AND json_type(seat_allocation, '$.selection') IS NOT NULL LIMIT 1
  `).get(event.id);
  if (assigned) throw new ApiError(409, 'LAYOUT_IN_USE', 'Cancel assigned tickets before changing this listing type.');
  db.prepare('DELETE FROM live_section_inventory WHERE event_id = ?').run(event.id);
  db.prepare('DELETE FROM movie_layouts WHERE event_id = ?').run(event.id);
  db.prepare("UPDATE bookings SET seat_allocation = NULL WHERE event_id = ? AND status = 'confirmed'").run(event.id);
}
