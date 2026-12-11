import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { attachBookingToQuote, confirmationId, readQuote, requireQuotedTotal, reviewQuote } from './checkout.ts';
import { writeTransaction } from './database.ts';
import { ApiError } from './errors.ts';
import { publicEvent, readEvent, requireFutureEvent, setEventAvailability } from './events.ts';
import type { EventRow } from './events.ts';
import { objectInput, seatCount } from './input.ts';
import { bookingSelection, planLayout, releaseLayout, reserveLayout } from './layouts.ts';

type BookingRow = {
  id: string;
  user_id: string;
  event_id: string;
  tickets: number;
  total_price_cents: number;
  booked_at: string;
  status: 'confirmed' | 'cancelled';
  seat_allocation: string | null;
};

function publicBooking(booking: Omit<BookingRow, 'user_id'>, event: ReturnType<typeof publicEvent>) {
  const selection = bookingSelection(booking.seat_allocation);
  return {
    id: booking.id,
    eventId: booking.event_id,
    tickets: booking.tickets,
    totalPrice: booking.total_price_cents / 100,
    bookedAt: booking.booked_at,
    status: booking.status,
    ...(selection ? { selection } : {}),
    event,
  };
}

export function bookTickets(db: DatabaseSync, now: () => Date): RequestHandler<{ id: string }> {
  return (request, response) => {
    const input = objectInput(request.body);
    const userId: string = response.locals.user.id;
    const quoteId = confirmationId(input);
    const legacyTickets = quoteId === undefined ? seatCount(input.tickets, 'Tickets') : undefined;
    const result = writeTransaction(db, () => {
      const quote = quoteId === undefined ? undefined : readQuote(db, quoteId, userId, request.params.id);
      const event = readEvent(db, request.params.id, Boolean(quote?.booking_id));
      if (quote?.booking_id) {
        // Authenticated retries remain safe after a lost response, expiration, or cancellation.
        const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(quote.booking_id) as BookingRow;
        const updatedEvent = publicEvent(event);
        return { status: 200, booking: publicBooking(existing, updatedEvent), event: updatedEvent };
      }

      const timestamp = now().toISOString();
      const quotedChoice = quote ? reviewQuote(quote, event, timestamp) : undefined;
      requireFutureEvent(event, timestamp);
      const tickets = quotedChoice?.tickets ?? legacyTickets!;
      const plan = planLayout(db, event, tickets, quotedChoice ?? input);
      const totalPrice = plan.priceCents * tickets;
      if (quote) requireQuotedTotal(quote, totalPrice);

      const id = randomUUID();
      const allocation = reserveLayout(db, event, id, tickets, plan);
      const available = event.seats_available - tickets;
      const booking: BookingRow = {
        id,
        user_id: userId,
        event_id: event.id,
        tickets,
        total_price_cents: totalPrice,
        booked_at: timestamp,
        status: 'confirmed',
        seat_allocation: allocation,
      };
      const updatedEvent = setEventAvailability(db, event, available);
      db.prepare(`
        INSERT INTO bookings (id, user_id, event_id, tickets, total_price_cents, booked_at, status, seat_allocation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(booking.id, booking.user_id, booking.event_id, tickets, booking.total_price_cents, timestamp, booking.status, allocation);
      if (quote) attachBookingToQuote(db, quote.id, booking.id);

      return { status: 201, booking: publicBooking(booking, updatedEvent), event: updatedEvent };
    });
    const { status, ...body } = result;
    response.status(status).json(body);
  };
}

function listBookings(db: DatabaseSync, userId: string) {
  type HistoryRow = EventRow & Pick<BookingRow, 'tickets' | 'total_price_cents' | 'booked_at' | 'status' | 'seat_allocation'> & { booking_id: string };
  const rows = db.prepare(`
    SELECT events.*, bookings.id AS booking_id, bookings.tickets, bookings.total_price_cents,
      bookings.booked_at, bookings.status, bookings.seat_allocation
    FROM bookings JOIN events ON events.id = bookings.event_id
    WHERE bookings.user_id = ? ORDER BY bookings.booked_at DESC, bookings.id
  `).all(userId) as HistoryRow[];
  return rows.map((row) => publicBooking({ ...row, id: row.booking_id, event_id: row.id }, publicEvent(row)));
}

function cancelBooking(db: DatabaseSync, id: string, userId: string, now: () => Date) {
  return writeTransaction(db, () => {
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined;
    if (!booking) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (booking.user_id !== userId) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the person who booked these tickets can cancel them.');
    }
    if (booking.status === 'cancelled') {
      throw new ApiError(409, 'BOOKING_ALREADY_CANCELLED', 'This booking was already cancelled.');
    }

    const event = readEvent(db, booking.event_id, true);
    requireFutureEvent(event, now().toISOString());
    const available = event.seats_available + booking.tickets;
    releaseLayout(db, event, booking.id, booking.tickets, booking.seat_allocation);
    db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(id);
    const updatedEvent = setEventAvailability(db, event, available);
    return { booking: publicBooking({ ...booking, status: 'cancelled' }, updatedEvent), event: updatedEvent };
  });
}

export function bookingRoutes(db: DatabaseSync, now: () => Date) {
  const router = Router();
  router.get('/me', (_request, response) => {
    response.json({ bookings: listBookings(db, response.locals.user.id) });
  });
  router.post('/:id/cancel', (request, response) => {
    response.json(cancelBooking(db, request.params.id, response.locals.user.id, now));
  });
  return router;
}
