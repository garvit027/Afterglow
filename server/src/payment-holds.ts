import { randomUUID } from 'node:crypto';
import type { Database, Queryable } from './database.ts';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { readPublicBooking, recordBooking } from './bookings.ts';
import { attachBookingToQuote, confirmationId, readQuote, requireQuotedTotal, reviewQuote } from './checkout.ts';
import { readTransaction } from './database.ts';
import { ApiError, invalid } from './errors.ts';
import { publicEvent, readEvent, requireFutureEvent, setEventAvailability } from './events.ts';
import { objectInput } from './input.ts';
import { bookingSelection, planLayout, reserveLayout } from './layouts.ts';
import { confirmHeldMovieSeats } from './movie-layout.ts';
import { paymentProviderNames, refreshPaymentAvailability, releasePaymentHold, writeInventory } from './payment-inventory.ts';
import type { HoldRow, PaymentMethod } from './payment-inventory.ts';

const HOLD_TIME_MS = 5 * 60 * 1000;
const INR_PAISE_PER_US_CENT = 85;
const CURRENCY = 'INR' as const;

async function readHold(db: Queryable, id: string, userId: string) {
  const { rows: [hold] } = await db.query<HoldRow>('SELECT * FROM payment_holds WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!hold) throw new ApiError(404, 'HOLD_NOT_FOUND', 'This payment hold is unavailable.');
  return hold;
}

async function holdResponse(db: Queryable, hold: HoldRow) {
  const event = publicEvent(await readEvent(db, hold.event_id, true));
  const selection = bookingSelection(hold.seat_allocation);
  return {
    hold: {
      id: hold.id,
      quoteId: hold.quote_id,
      eventId: hold.event_id,
      tickets: hold.tickets,
      unitPrice: hold.total_price_cents / hold.tickets / 100,
      totalPrice: hold.total_price_cents / 100,
      amountMinor: hold.amount_minor,
      currency: CURRENCY,
      expiresAt: hold.expires_at,
      status: hold.status,
      provider: paymentProviderNames[hold.provider],
      ...(hold.method ? { method: hold.method } : {}),
      ...(selection ? { selection } : {}),
      event,
    },
    ...(hold.booking_id ? { booking: await readPublicBooking(db, hold.booking_id, event) } : {}),
  };
}

function requireActive(hold: HoldRow) {
  if (hold.status === 'expired') throw new ApiError(409, 'HOLD_EXPIRED', 'The payment hold expired. Choose tickets again.');
  if (hold.status !== 'held') throw new ApiError(409, 'HOLD_INACTIVE', 'This payment hold is no longer active.');
}

function requireSimulator(hold: HoldRow) {
  if (hold.provider !== 'simulator') {
    throw new ApiError(409, 'HOLD_INACTIVE', 'This payment hold is no longer active.');
  }
}

function paymentMethod(value: unknown): PaymentMethod {
  if (value !== 'upi' && value !== 'card') invalid('Choose UPI or card.');
  return value;
}

function requireOrderMethod(chosen: PaymentMethod, requested: PaymentMethod) {
  if (chosen !== requested) {
    throw new ApiError(409, 'PAYMENT_METHOD_CHANGED', 'Continue with the method chosen for this order.');
  }
}

export function createPaymentHold(db: Database, now: () => Date): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const quoteId = confirmationId(objectInput(request.body));
    if (!quoteId) invalid('Review your tickets to create a payment hold.');
    const userId: string = response.locals.user.id;
    const eventId = request.params.id;
    const result = await writeInventory(db, now, async (tx, current, timestamp) => {
      const { rows: [previous] } = await tx.query<HoldRow>(`
        SELECT * FROM payment_holds WHERE quote_id = $1 AND user_id = $2 AND event_id = $3
      `, [quoteId, userId, eventId]);
      if (previous) return { status: 200, body: await holdResponse(tx, previous) };

      const quote = await readQuote(tx, quoteId, userId, eventId);
      if (quote.booking_id) throw new ApiError(409, 'QUOTE_USED', 'These tickets have already been booked.');
      const event = await readEvent(tx, eventId);
      const choice = reviewQuote(quote, event, timestamp);
      requireFutureEvent(event, timestamp);
      const { rows: active } = await tx.query(
        "SELECT 1 FROM payment_holds WHERE user_id = $1 AND event_id = $2 AND status = 'held'", [userId, eventId],
      );
      if (active.length) {
        throw new ApiError(409, 'HOLD_IN_USE', 'Finish or cancel your active payment hold for this listing.');
      }

      const plan = await planLayout(tx, event, choice.tickets, choice);
      const total = plan.priceCents * choice.tickets;
      requireQuotedTotal(quote, total);
      const amount = total * INR_PAISE_PER_US_CENT;
      const provider = total === 0 ? 'free' : 'simulator';

      const holdId = randomUUID();
      const deadline = new Date(current.getTime() + HOLD_TIME_MS).toISOString();
      const expiresAt = deadline < event.date_time ? deadline : event.date_time;
      const allocation = await reserveLayout(tx, event, { holdId }, choice.tickets, plan);
      await tx.query(`
        INSERT INTO payment_holds (id, quote_id, user_id, event_id, tickets, total_price_cents,
          amount_minor, provider, expires_at, status, seat_allocation)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'held', $10)
      `, [holdId, quoteId, userId, eventId, choice.tickets, total, amount, provider, expiresAt, allocation]);
      await setEventAvailability(tx, event, event.seats_available - choice.tickets);
      return { status: 201, body: await holdResponse(tx, await readHold(tx, holdId, userId)) };
    });
    response.status(result.status).json(result.body);
  };
}

async function finalizeHold(db: Queryable, hold: HoldRow, timestamp: string, paymentReference: string | null) {
  const event = await readEvent(db, hold.event_id);
  requireFutureEvent(event, timestamp);
  const bookingId = randomUUID();
  await recordBooking(db, {
    id: bookingId,
    user_id: hold.user_id,
    event_id: hold.event_id,
    tickets: hold.tickets,
    total_price_cents: hold.total_price_cents,
    booked_at: timestamp,
    status: 'confirmed',
    seat_allocation: hold.seat_allocation,
  });
  if (event.kind === 'movie') await confirmHeldMovieSeats(db, hold.id, bookingId);
  await attachBookingToQuote(db, hold.quote_id, bookingId);
  await db.query("UPDATE payment_holds SET status = 'confirmed', booking_id = $1, payment_reference = $2 WHERE id = $3",
    [bookingId, paymentReference, hold.id]);
  return readHold(db, hold.id, hold.user_id);
}

export function paymentHoldRoutes(db: Database, now: () => Date) {
  const router = Router();

  router.get('/:id', async (request, response) => {
    const userId: string = response.locals.user.id;
    await refreshPaymentAvailability(db, now);
    const body = await readTransaction(db, async (tx) => holdResponse(tx, await readHold(tx, request.params.id, userId)));
    response.json(body);
  });

  router.post('/:id/order', async (request, response) => {
    const method = paymentMethod(objectInput(request.body).method);
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    const order = await writeInventory(db, now, async (tx) => {
      const hold = await readHold(tx, id, userId);
      requireActive(hold);
      if (hold.provider === 'free') invalid('These tickets do not require a payment order.');
      requireSimulator(hold);

      const orderId = hold.order_id ?? `sim_order_${hold.id}`;
      if (hold.method) requireOrderMethod(hold.method, method);
      else await tx.query('UPDATE payment_holds SET method = $1, order_id = $2 WHERE id = $3', [method, orderId, id]);

      return { provider: 'simulator' as const, orderId, method, amountMinor: hold.amount_minor, currency: CURRENCY };
    });
    response.json({ order });
  });

  router.post('/:id/confirm', async (request, response) => {
    const input = objectInput(request.body);
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    const body = await writeInventory(db, now, async (tx, _current, timestamp) => {
      const hold = await readHold(tx, id, userId);
      if (hold.status === 'confirmed' || hold.status === 'failed') return holdResponse(tx, hold);
      requireActive(hold);
      if (hold.provider === 'free') {
        if (input.method !== 'free' || input.outcome !== 'success') invalid('Confirm the free reservation.');
        return holdResponse(tx, await finalizeHold(tx, hold, timestamp, null));
      }

      requireSimulator(hold);
      if (!hold.order_id || !hold.method) {
        throw new ApiError(409, 'PAYMENT_ORDER_REQUIRED', 'Create a payment order before confirming.');
      }
      requireOrderMethod(hold.method, paymentMethod(input.method));
      if (input.outcome !== 'success' && input.outcome !== 'failure') invalid('Choose a test payment outcome.');
      if (input.outcome === 'failure') {
        await releasePaymentHold(tx, hold, 'failed');
        return holdResponse(tx, await readHold(tx, id, userId));
      }

      return holdResponse(tx, await finalizeHold(tx, hold, timestamp, `sim_pay_${hold.id}`));
    });
    response.json(body);
  });

  router.post('/:id/cancel', async (request, response) => {
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    const body = await writeInventory(db, now, async (tx) => {
      const hold = await readHold(tx, id, userId);
      await releasePaymentHold(tx, hold, 'cancelled');
      return holdResponse(tx, await readHold(tx, id, userId));
    });
    response.json(body);
  });

  return router;
}
