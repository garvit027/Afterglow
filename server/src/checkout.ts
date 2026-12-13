import { randomUUID } from 'node:crypto';
import type { Database, Queryable } from './database.ts';
import type { RequestHandler } from 'express';
import { writeInventory } from './payment-inventory.ts';
import { ApiError, invalid } from './errors.ts';
import { publicEvent, readEvent, requireFutureEvent } from './events.ts';
import type { EventRow } from './events.ts';
import { objectInput, seatCount, textInput } from './input.ts';
import { planLayout } from './layouts.ts';
import type { BookingSelection } from './layouts.ts';

const REVIEW_TIME_MS = 5 * 60 * 1000;
const EXPIRED_QUOTE_RETENTION_MS = 24 * 60 * 60 * 1000;

type BookingRequest = { tickets: number; sectionId?: string; seatIds?: string[] };
type QuoteDetails = { listing: ReturnType<typeof listingDetails>; input: BookingRequest };
type QuoteRow = {
  id: string;
  total_price_cents: number;
  expires_at: string;
  details_json: string | null;
  booking_id: string | null;
};

function listingDetails(event: EventRow) {
  return { name: event.name, venue: event.venue, dateTime: event.date_time, kind: event.kind };
}

function bookingInput(tickets: number, selection?: BookingSelection): BookingRequest {
  if (selection?.kind === 'live') return { tickets, sectionId: selection.sectionId };
  if (selection?.kind === 'movie') return { tickets, seatIds: selection.seatIds };
  return { tickets };
}

export function quoteTickets(db: Database, now: () => Date): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const input = objectInput(request.body);
    const tickets = seatCount(input.tickets, 'Tickets');
    const quote = await writeInventory(db, now, async (tx, current, timestamp) => {
      const event = await readEvent(tx, request.params.id);
      requireFutureEvent(event, timestamp);
      const plan = await planLayout(tx, event, tickets, input);
      const id = randomUUID();
      const reviewDeadline = new Date(current.getTime() + REVIEW_TIME_MS).toISOString();
      const expiresAt = reviewDeadline < event.date_time ? reviewDeadline : event.date_time;
      const totalPriceCents = plan.priceCents * tickets;
      const details: QuoteDetails = { listing: listingDetails(event), input: bookingInput(tickets, plan.selection) };
      const pruneBefore = new Date(current.getTime() - EXPIRED_QUOTE_RETENTION_MS).toISOString();

      await tx.query(`
        DELETE FROM checkout_quotes WHERE id IN (
          SELECT id FROM checkout_quotes WHERE booking_id IS NULL AND expires_at < $1
          ORDER BY expires_at LIMIT 100
        )
      `, [pruneBefore]);
      await tx.query(`
        INSERT INTO checkout_quotes (id, user_id, event_id, total_price_cents, expires_at, details_json)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [id, response.locals.user.id, event.id, totalPriceCents, expiresAt, JSON.stringify(details)]);

      return {
        id,
        eventId: event.id,
        tickets,
        unitPrice: plan.priceCents / 100,
        totalPrice: totalPriceCents / 100,
        expiresAt,
        ...(plan.selection ? { selection: plan.selection } : {}),
        event: publicEvent(event),
      };
    });
    response.status(201).json({ quote });
  };
}

export function confirmationId(input: Record<string, unknown>) {
  if (input.quoteId === undefined) return undefined;
  if ([input.tickets, input.sectionId, input.seatIds].some((value) => value !== undefined)) {
    invalid('Confirm the checkout quote without replacing its tickets or selection.');
  }
  return textInput(input.quoteId, 'Quote ID', 100);
}

export async function readQuote(db: Queryable, id: string, userId: string, eventId: string) {
  const { rows: [quote] } = await db.query<QuoteRow>(`
    SELECT id, total_price_cents, expires_at, details_json, booking_id
    FROM checkout_quotes WHERE id = $1 AND user_id = $2 AND event_id = $3
  `, [id, userId, eventId]);
  if (!quote) throw new ApiError(404, 'QUOTE_NOT_FOUND', 'This checkout quote is unavailable. Review your tickets again.');
  return quote;
}

export function reviewQuote(quote: QuoteRow, event: EventRow, timestamp: string) {
  if (quote.expires_at <= timestamp) throw new ApiError(409, 'QUOTE_EXPIRED', 'This checkout quote expired. Review your tickets again.');
  if (!quote.details_json) throw new Error('An unredeemed quote is missing its checkout details.');
  const details = JSON.parse(quote.details_json) as QuoteDetails;
  if (JSON.stringify(details.listing) !== JSON.stringify(listingDetails(event))) {
    throw new ApiError(409, 'CHECKOUT_CHANGED', 'The event details changed. Review your tickets again.');
  }
  return details.input;
}

export function requireQuotedTotal(quote: QuoteRow, totalPriceCents: number) {
  if (quote.total_price_cents !== totalPriceCents) {
    throw new ApiError(409, 'PRICE_CHANGED', 'The ticket price changed. Review the new total before reserving.');
  }
}

export async function attachBookingToQuote(db: Queryable, quoteId: string, bookingId: string) {
  await db.query('UPDATE checkout_quotes SET booking_id = $1, details_json = NULL WHERE id = $2', [bookingId, quoteId]);
}
