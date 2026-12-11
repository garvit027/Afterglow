import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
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
import type { GatewayPaymentProof, PaymentGateway, PaymentMethod, PaymentVerification, StoredPaymentOrder } from './payment-gateway.ts';
import { refreshPaymentAvailability, releasePaymentHold, writeInventory } from './payment-inventory.ts';
import type { HoldRow } from './payment-inventory.ts';

const HOLD_TIME_MS = 5 * 60 * 1000;
const INR_PAISE_PER_US_CENT = 85;
const CURRENCY = 'INR' as const;

function readHold(db: DatabaseSync, id: string, userId: string) {
  const hold = db.prepare('SELECT * FROM payment_holds WHERE id = ? AND user_id = ?').get(id, userId) as HoldRow | undefined;
  if (!hold) throw new ApiError(404, 'HOLD_NOT_FOUND', 'This payment hold is unavailable.');
  return hold;
}

function holdResponse(db: DatabaseSync, hold: HoldRow) {
  const event = publicEvent(readEvent(db, hold.event_id, true));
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
      provider: hold.provider,
      ...(hold.method ? { method: hold.method } : {}),
      ...(selection ? { selection } : {}),
      event,
    },
    ...(hold.booking_id ? { booking: readPublicBooking(db, hold.booking_id, event) } : {}),
  };
}

function requireActive(hold: HoldRow) {
  if (hold.status === 'expired') throw new ApiError(409, 'HOLD_EXPIRED', 'The payment hold expired. Choose tickets again.');
  if (hold.status !== 'held') throw new ApiError(409, 'HOLD_INACTIVE', 'This payment hold is no longer active.');
}

function requireProvider(hold: HoldRow, gateway: PaymentGateway) {
  if (hold.provider !== gateway.provider) {
    throw new ApiError(409, 'HOLD_INACTIVE', 'The payment method for this hold is no longer available.');
  }
}

function paymentMethod(value: unknown): PaymentMethod {
  if (value !== 'upi' && value !== 'card') invalid('Choose UPI or card.');
  return value;
}

function storedOrder(hold: HoldRow): StoredPaymentOrder | undefined {
  if (!hold.order_id || !hold.method) return undefined;
  return { orderId: hold.order_id, method: hold.method, amount: hold.amount_minor, currency: CURRENCY };
}

function orderResponse(gateway: PaymentGateway, order: StoredPaymentOrder) {
  return {
    order: {
      provider: gateway.provider,
      orderId: order.orderId,
      method: order.method,
      amountMinor: order.amount,
      currency: order.currency,
      ...(gateway.keyId ? { keyId: gateway.keyId } : {}),
    },
  };
}

function requireOrderMethod(order: StoredPaymentOrder, method: PaymentMethod) {
  if (order.method !== method) {
    throw new ApiError(409, 'PAYMENT_METHOD_CHANGED', 'Continue with the method chosen for this order.');
  }
}

export function createPaymentHold(db: DatabaseSync, now: () => Date, gateway: PaymentGateway): RequestHandler<{ id: string }> {
  return (request, response) => {
    const quoteId = confirmationId(objectInput(request.body));
    if (!quoteId) invalid('Review your tickets to create a payment hold.');
    const userId: string = response.locals.user.id;
    const eventId = request.params.id;
    const result = writeInventory(db, now, (current, timestamp) => {
      const previous = db.prepare('SELECT * FROM payment_holds WHERE quote_id = ? AND user_id = ? AND event_id = ?')
        .get(quoteId, userId, eventId) as HoldRow | undefined;
      if (previous) return { status: 200, body: holdResponse(db, previous) };

      const quote = readQuote(db, quoteId, userId, eventId);
      if (quote.booking_id) throw new ApiError(409, 'QUOTE_USED', 'These tickets have already been booked.');
      const event = readEvent(db, eventId);
      const choice = reviewQuote(quote, event, timestamp);
      requireFutureEvent(event, timestamp);
      if (db.prepare("SELECT 1 FROM payment_holds WHERE user_id = ? AND event_id = ? AND status = 'held'").get(userId, eventId)) {
        throw new ApiError(409, 'HOLD_IN_USE', 'Finish or cancel your active payment hold for this listing.');
      }

      const plan = planLayout(db, event, choice.tickets, choice);
      const total = plan.priceCents * choice.tickets;
      requireQuotedTotal(quote, total);
      const amount = total * INR_PAISE_PER_US_CENT;
      const provider = total === 0 ? 'free' : gateway.provider;
      if (provider === 'razorpay' && amount < 100) {
        throw new ApiError(422, 'RAZORPAY_MINIMUM_TOTAL', 'Razorpay Test Mode requires an INR total of at least ₹1.');
      }

      const holdId = randomUUID();
      const deadline = new Date(current.getTime() + HOLD_TIME_MS).toISOString();
      const expiresAt = deadline < event.date_time ? deadline : event.date_time;
      const allocation = reserveLayout(db, event, { holdId }, choice.tickets, plan);
      db.prepare(`
        INSERT INTO payment_holds (id, quote_id, user_id, event_id, tickets, total_price_cents,
          amount_minor, provider, expires_at, status, seat_allocation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?)
      `).run(holdId, quoteId, userId, eventId, choice.tickets, total, amount, provider, expiresAt, allocation);
      setEventAvailability(db, event, event.seats_available - choice.tickets);
      return { status: 201, body: holdResponse(db, readHold(db, holdId, userId)) };
    });
    response.status(result.status).json(result.body);
  };
}

function finalizeHold(db: DatabaseSync, hold: HoldRow, timestamp: string, paymentReference: string | null) {
  const event = readEvent(db, hold.event_id);
  requireFutureEvent(event, timestamp);
  const bookingId = randomUUID();
  recordBooking(db, {
    id: bookingId,
    user_id: hold.user_id,
    event_id: hold.event_id,
    tickets: hold.tickets,
    total_price_cents: hold.total_price_cents,
    booked_at: timestamp,
    status: 'confirmed',
    seat_allocation: hold.seat_allocation,
  });
  if (event.kind === 'movie') confirmHeldMovieSeats(db, hold.id, bookingId);
  attachBookingToQuote(db, hold.quote_id, bookingId);
  db.prepare("UPDATE payment_holds SET status = 'confirmed', booking_id = ?, payment_reference = ? WHERE id = ?")
    .run(bookingId, paymentReference, hold.id);
  return readHold(db, hold.id, hold.user_id);
}

function proofFor(hold: HoldRow, order: StoredPaymentOrder, input: Record<string, unknown>): GatewayPaymentProof {
  if (input.method !== undefined || hold.provider === 'simulator') requireOrderMethod(order, paymentMethod(input.method));
  if (hold.provider === 'simulator') {
    if (input.outcome !== 'success' && input.outcome !== 'failure') invalid('Choose a test payment outcome.');
    return { outcome: input.outcome };
  }
  if (input.outcome !== undefined) throw new ApiError(400, 'INVALID_PAYMENT_PROOF', 'Razorpay payment requires provider verification.');
  return {
    orderId: typeof input.razorpay_order_id === 'string' ? input.razorpay_order_id : undefined,
    paymentId: typeof input.razorpay_payment_id === 'string' ? input.razorpay_payment_id : undefined,
    signature: typeof input.razorpay_signature === 'string' ? input.razorpay_signature : undefined,
  };
}

function applyVerification(db: DatabaseSync, hold: HoldRow, timestamp: string, verification: PaymentVerification) {
  if (verification.status === 'captured') return finalizeHold(db, hold, timestamp, verification.paymentId);
  if (verification.status === 'failed') releasePaymentHold(db, hold, 'failed');
  return readHold(db, hold.id, hold.user_id);
}

export function paymentHoldRoutes(db: DatabaseSync, now: () => Date, gateway: PaymentGateway) {
  const router = Router();

  async function reconcile(id: string, userId: string) {
    refreshPaymentAvailability(db, now);
    const hold = readHold(db, id, userId);
    const order = storedOrder(hold);
    if (hold.status !== 'held' || hold.provider !== 'razorpay' || gateway.provider !== 'razorpay' || !order) return;
    const verification = await gateway.reconcilePayment(order);
    if (verification.status !== 'captured') return;
    writeInventory(db, now, (_current, timestamp) => {
      const current = readHold(db, id, userId);
      if (current.status === 'held' && current.order_id === order.orderId) {
        applyVerification(db, current, timestamp, verification);
      }
    });
  }

  router.get('/:id', async (request, response) => {
    const userId: string = response.locals.user.id;
    await reconcile(request.params.id, userId);
    refreshPaymentAvailability(db, now);
    const body = readTransaction(db, () => holdResponse(db, readHold(db, request.params.id, userId)));
    response.json(body);
  });

  router.post('/:id/order', async (request, response) => {
    const method = paymentMethod(objectInput(request.body).method);
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    const hold = writeInventory(db, now, () => {
      const current = readHold(db, id, userId);
      requireActive(current);
      if (current.provider === 'free') invalid('These tickets do not require a payment order.');
      requireProvider(current, gateway);
      return current;
    });

    const existing = storedOrder(hold);
    if (existing) {
      requireOrderMethod(existing, method);
      response.json(orderResponse(gateway, existing));
      return;
    }

    const created = await gateway.createOrder({ receipt: id, amount: hold.amount_minor, currency: CURRENCY, method });
    const order = writeInventory(db, now, () => {
      const current = readHold(db, id, userId);
      requireActive(current);
      const concurrent = storedOrder(current);
      if (concurrent) {
        requireOrderMethod(concurrent, method);
        return concurrent;
      }
      db.prepare('UPDATE payment_holds SET method = ?, order_id = ? WHERE id = ?').run(method, created.id, id);
      return { orderId: created.id, method, amount: current.amount_minor, currency: CURRENCY };
    });
    response.json(orderResponse(gateway, order));
  });

  router.post('/:id/confirm', async (request, response) => {
    const input = objectInput(request.body);
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    const prepared = writeInventory(db, now, (_current, timestamp) => {
      const hold = readHold(db, id, userId);
      if (hold.status === 'confirmed' || hold.status === 'failed') return { reply: holdResponse(db, hold) };
      requireActive(hold);
      if (hold.provider === 'free') {
        if (input.method !== 'free' || input.outcome !== 'success') invalid('Confirm the free reservation.');
        return { reply: holdResponse(db, finalizeHold(db, hold, timestamp, null)) };
      }
      requireProvider(hold, gateway);
      const order = storedOrder(hold);
      if (!order) throw new ApiError(409, 'PAYMENT_ORDER_REQUIRED', 'Create a payment order before confirming.');
      return { order, proof: proofFor(hold, order, input) };
    });
    if (prepared.reply) {
      response.json(prepared.reply);
      return;
    }

    const verification = await gateway.verifyPayment(prepared.order, prepared.proof);
    const body = writeInventory(db, now, (_current, timestamp) => {
      const hold = readHold(db, id, userId);
      if (hold.status === 'confirmed' || hold.status === 'failed') return holdResponse(db, hold);
      requireActive(hold);
      if (hold.order_id !== prepared.order.orderId) throw new ApiError(409, 'PAYMENT_MISMATCH', 'This payment does not match your order.');
      return holdResponse(db, applyVerification(db, hold, timestamp, verification));
    });
    response.json(body);
  });

  router.post('/:id/cancel', async (request, response) => {
    const userId: string = response.locals.user.id;
    const id = request.params.id;
    await reconcile(id, userId);
    const body = writeInventory(db, now, () => {
      const hold = readHold(db, id, userId);
      releasePaymentHold(db, hold, 'cancelled');
      return holdResponse(db, readHold(db, id, userId));
    });
    response.json(body);
  });

  return router;
}
