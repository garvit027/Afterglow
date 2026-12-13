import { randomUUID } from 'node:crypto';
import type { Database, Queryable } from './database.ts';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { attachBookingToQuote, confirmationId, readQuote, requireQuotedTotal, reviewQuote } from './checkout.ts';
import { paymentProviderNames, writeInventory } from './payment-inventory.ts';
import type { HoldRow } from './payment-inventory.ts';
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

type PaymentRow = Pick<HoldRow, 'provider' | 'method' | 'amount_minor' | 'payment_reference'>;

function publicPayment(row: PaymentRow | undefined) {
  if (!row?.method || !row.payment_reference || row.provider === 'free') return undefined;
  return { provider: paymentProviderNames[row.provider], method: row.method, amountMinor: row.amount_minor, currency: 'INR' as const, reference: row.payment_reference };
}

function publicBooking(
  booking: Omit<BookingRow, 'user_id'>,
  event: ReturnType<typeof publicEvent>,
  receipt?: PaymentRow,
) {
  const selection = bookingSelection(booking.seat_allocation);
  const payment = publicPayment(receipt);
  return {
    id: booking.id,
    eventId: booking.event_id,
    tickets: booking.tickets,
    totalPrice: booking.total_price_cents / 100,
    bookedAt: booking.booked_at,
    status: booking.status,
    ...(selection ? { selection } : {}),
    ...(payment ? { payment } : {}),
    event,
  };
}

export async function recordBooking(db: Queryable, booking: BookingRow) {
  await db.query(`
    INSERT INTO bookings (id, user_id, event_id, tickets, total_price_cents, booked_at, status, seat_allocation)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  `, [booking.id, booking.user_id, booking.event_id, booking.tickets, booking.total_price_cents,
    booking.booked_at, booking.status, booking.seat_allocation]);
}

async function readPayment(db: Queryable, id: string): Promise<PaymentRow | undefined> {
  const { rows: [payment] } = await db.query<PaymentRow>(`
    SELECT provider, method, amount_minor, payment_reference FROM payment_holds WHERE booking_id = $1
  `, [id]);
  return payment;
}

export async function readPublicBooking(db: Queryable, id: string, event: ReturnType<typeof publicEvent>) {
  const { rows: [existing] } = await db.query<BookingRow>('SELECT * FROM bookings WHERE id = $1', [id]);
  return publicBooking(existing, event, await readPayment(db, id));
}

export function bookTickets(db: Database, now: () => Date): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const input = objectInput(request.body);
    const userId: string = response.locals.user.id;
    const quoteId = confirmationId(input);
    const legacyTickets = quoteId === undefined ? seatCount(input.tickets, 'Tickets') : undefined;
    const result = await writeInventory(db, now, async (tx, _current, timestamp) => {
      const quote = quoteId === undefined ? undefined : await readQuote(tx, quoteId, userId, request.params.id);
      const event = await readEvent(tx, request.params.id, Boolean(quote?.booking_id));
      if (quote?.booking_id) {
        // Authenticated retries remain safe after a lost response, expiration, or cancellation.
        const updatedEvent = publicEvent(event);
        return { status: 200, booking: await readPublicBooking(tx, quote.booking_id, updatedEvent), event: updatedEvent };
      }

      if (quote && (await tx.query('SELECT 1 FROM payment_holds WHERE quote_id = $1', [quote.id])).rows.length) {
        throw new ApiError(409, 'PAYMENT_REQUIRED', 'Complete payment through your payment hold.');
      }
      const quotedChoice = quote ? reviewQuote(quote, event, timestamp) : undefined;
      requireFutureEvent(event, timestamp);
      const tickets = quotedChoice?.tickets ?? legacyTickets!;
      const plan = await planLayout(tx, event, tickets, quotedChoice ?? input);
      const totalPrice = plan.priceCents * tickets;
      if (quote) requireQuotedTotal(quote, totalPrice);

      const id = randomUUID();
      const allocation = await reserveLayout(tx, event, { bookingId: id }, tickets, plan);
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
      const updatedEvent = await setEventAvailability(tx, event, available);
      await recordBooking(tx, booking);
      if (quote) await attachBookingToQuote(tx, quote.id, booking.id);

      return { status: 201, booking: publicBooking(booking, updatedEvent), event: updatedEvent };
    });
    const { status, ...body } = result;
    response.status(status).json(body);
  };
}

async function listBookings(db: Queryable, userId: string) {
  type HistoryRow = EventRow & Pick<BookingRow, 'tickets' | 'total_price_cents' | 'booked_at' | 'status' | 'seat_allocation'> & PaymentRow & { booking_id: string };
  const { rows } = await db.query<HistoryRow>(`
    SELECT events.*, bookings.id AS booking_id, bookings.tickets, bookings.total_price_cents,
      bookings.booked_at, bookings.status, bookings.seat_allocation,
      payment_holds.provider, payment_holds.method, payment_holds.amount_minor, payment_holds.payment_reference
    FROM bookings JOIN events ON events.id = bookings.event_id
      LEFT JOIN payment_holds ON payment_holds.booking_id = bookings.id
    WHERE bookings.user_id = $1 ORDER BY bookings.booked_at DESC, bookings.id
  `, [userId]);
  return rows.map((row) => publicBooking({ ...row, id: row.booking_id, event_id: row.id }, publicEvent(row), row));
}

function cancelBooking(db: Database, id: string, userId: string, now: () => Date) {
  return writeInventory(db, now, async (tx, _current, timestamp) => {
    const { rows: [booking] } = await tx.query<BookingRow>('SELECT * FROM bookings WHERE id = $1', [id]);
    if (!booking) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (booking.user_id !== userId) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the person who booked these tickets can cancel them.');
    }
    if (booking.status === 'cancelled') {
      throw new ApiError(409, 'BOOKING_ALREADY_CANCELLED', 'This booking was already cancelled.');
    }

    const event = await readEvent(tx, booking.event_id, true);
    requireFutureEvent(event, timestamp);
    const available = event.seats_available + booking.tickets;
    await releaseLayout(tx, event, { bookingId: booking.id }, booking.tickets, booking.seat_allocation);
    await tx.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [id]);
    const updatedEvent = await setEventAvailability(tx, event, available);
    return { booking: publicBooking({ ...booking, status: 'cancelled' }, updatedEvent, await readPayment(tx, id)), event: updatedEvent };
  });
}

export function bookingRoutes(db: Database, now: () => Date) {
  const router = Router();
  router.get('/me', async (_request, response) => {
    response.json({ bookings: await listBookings(db, response.locals.user.id) });
  });
  router.post('/:id/cancel', async (request, response) => {
    response.json(await cancelBooking(db, request.params.id, response.locals.user.id, now));
  });
  return router;
}
