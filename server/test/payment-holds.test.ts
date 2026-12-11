import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRazorpayPaymentGateway } from '../src/payment-gateway.ts';
import type { PaymentGateway, PaymentMethod } from '../src/payment-gateway.ts';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { diskDatabase, EVENT_INPUT, fixture } from './support.ts';

async function setup(
  t: TestContext,
  kind: 'live' | 'movie' = 'movie',
  ticketPrice = 20,
  dateTime = EVENT_INPUT.dateTime,
  paymentGateway?: PaymentGateway,
) {
  const databasePath = diskDatabase(t);
  const system = await fixture(t, { databasePath, paymentGateway });
  const admin = (await system.login()).body.token;
  const guest = (await system.register()).body.token;
  const event = (await system.api('/events', {
    method: 'POST', token: admin, body: { ...EVENT_INPUT, kind, ticketPrice, dateTime },
  })).body.event;
  const path = `/events/${event.id}`;
  const selection = kind === 'movie' ? { tickets: 1, seatIds: ['A1'] } : { tickets: 1, sectionId: 'front' };
  const quote = async (choice = selection, token = guest) =>
    (await system.api(`${path}/checkout`, { method: 'POST', token, body: choice })).body.quote;
  const hold = (quoteId: string, token = guest) =>
    system.api(`${path}/payment-holds`, { method: 'POST', token, body: { quoteId } });
  const payment = (id: string, action = '', body?: unknown, token = guest) =>
    system.api(`/payment-holds/${id}${action ? `/${action}` : ''}`, { method: action ? 'POST' : 'GET', token, body });
  const current = async () => (await system.api(path, { token: guest })).body.event;
  const list = async () => (await system.api('/bookings/me', { token: guest })).body.bookings;
  return { ...system, databasePath, admin, guest, event, path, selection, quote, hold, payment, current, list };
}

test('escrows the exact seats for payment, scopes reads, and prevents duplicate active holds', async (t) => {
  const { api, guest, path, quote, hold, payment, current, list, register } = await setup(t);
  const first = await quote();
  const another = await quote({ tickets: 1, seatIds: ['B1'] });
  const other = (await register('other@example.com')).body.token;
  const rivalQuote = await quote(undefined, other);
  assert.equal((await hold(first.id, other)).status, 404);
  const result = await hold(first.id);
  assert.equal(result.status, 201);
  const reserved = result.body.hold;
  assert.equal(reserved.provider, 'simulator');
  assert.equal(reserved.status, 'held');
  assert.equal(reserved.amountMinor, 170_000);
  assert.equal(reserved.currency, 'INR');
  assert.equal(reserved.expiresAt, '2030-06-01T12:05:00.000Z');
  assert.deepEqual(reserved.selection, { kind: 'movie', seatIds: ['A1'] });
  assert.equal((await current()).seatsAvailable, 11);
  assert.deepEqual(await list(), []);
  assert.equal((await payment(reserved.id, '', undefined, other)).body.error.code, 'HOLD_NOT_FOUND');
  assert.equal((await hold(first.id)).body.hold.id, reserved.id);
  assert.equal((await hold(another.id)).body.error.code, 'HOLD_IN_USE');
  assert.equal((await hold(rivalQuote.id, other)).body.error.code, 'SEATS_UNAVAILABLE');
  assert.equal((await api(`${path}/book`, { method: 'POST', token: guest, body: { quoteId: first.id } })).body.error.code, 'PAYMENT_REQUIRED');
});

test('confirms once across SQLite connections, persists payment metadata, and restores booked seats on booking cancellation', async (t) => {
  const { api, databasePath, guest, quote, hold, payment, list, current, path } = await setup(t);
  const quoted = await quote();
  const held = await hold(quoted.id);
  assert.equal(held.status, 201);
  const { id } = held.body.hold;
  const confirmation = { method: 'upi', outcome: 'success' };
  assert.equal((await payment(id, 'confirm', confirmation)).body.error.code, 'PAYMENT_ORDER_REQUIRED');
  const { order } = (await payment(id, 'order', { method: 'upi' })).body;
  assert.equal(order.amountMinor, 170_000);
  const reopened = await fixture(t, { databasePath });
  const responses = await Promise.all([
    payment(id, 'confirm', confirmation),
    reopened.api(`/payment-holds/${id}/confirm`, { method: 'POST', token: guest, body: confirmation }),
  ]);
  assert.deepEqual(responses.map(({ status }) => status), [200, 200]);
  const [first, second] = responses.map(({ body }) => body);
  assert.equal(first.hold.status, 'confirmed');
  assert.equal(first.booking.id, second.booking.id);
  assert.deepEqual(first.booking.payment, {
    provider: 'simulator', method: 'upi', amountMinor: 170_000, currency: 'INR', reference: first.booking.payment.reference,
  });
  assert.equal((await list()).length, 1);
  assert.equal((await current()).seatsAvailable, 11);
  const replay = await api(`${path}/book`, { method: 'POST', token: guest, body: { quoteId: quoted.id } });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.booking.id, first.booking.id);
  assert.equal((await api(`/bookings/${first.booking.id}/cancel`, { method: 'POST', token: guest })).status, 200);
  assert.equal((await current()).seatsAvailable, 12);
  assert.equal((await payment(id)).body.booking.status, 'cancelled');
});

test('failure and cancellation return live section stock once without creating bookings', async (t) => {
  const { api, guest, quote, hold, payment, current, list, path } = await setup(t, 'live');
  const first = await hold((await quote()).id);
  assert.equal(first.status, 201);
  const firstId = first.body.hold.id;
  assert.equal((await payment(firstId, 'order', { method: 'card' })).status, 200);
  assert.equal((await payment(firstId, 'confirm', { method: 'card', outcome: 'failure' })).body.hold.status, 'failed');
  assert.equal((await current()).seatsAvailable, 12);
  assert.equal((await payment(firstId, 'cancel')).body.hold.status, 'failed');
  const second = await hold((await quote()).id);
  assert.equal(second.status, 201);
  const secondId = second.body.hold.id;
  assert.equal((await payment(secondId, 'cancel')).body.hold.status, 'cancelled');
  assert.equal((await payment(secondId, 'cancel')).body.hold.status, 'cancelled');
  assert.equal((await current()).seatsAvailable, 12);
  const layout = (await api(`${path}/layout`, { token: guest })).body.layout;
  assert.equal(layout.sections.find((section: { id: string }) => section.id === 'front').seatsAvailable, 3);
  assert.deepEqual(await list(), []);
});

test('takes a fresh five-minute payment hold, restores expired seats, and permits a competing direct booking', async (t) => {
  const { api, guest, path, time, quote, hold, payment } = await setup(t);
  const first = await quote();
  time('2030-06-01T12:04:30.000Z');
  const held = await hold(first.id);
  assert.equal(held.status, 201);
  assert.equal(held.body.hold.expiresAt, '2030-06-01T12:09:30.000Z');
  const { id } = held.body.hold;
  assert.equal((await payment(id, 'order', { method: 'card' })).status, 200);
  time('2030-06-01T12:09:30.000Z');
  const booked = await api(`${path}/book`, {
    token: guest, method: 'POST', body: { tickets: 1, seatIds: ['A1'] },
  });
  assert.equal(booked.status, 201);
  assert.equal((await payment(id)).body.hold.status, 'expired');
  const late = await payment(id, 'confirm', { method: 'card', outcome: 'success' });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'HOLD_EXPIRED');
});

test('protects held allocations from admin mutations and freezes the reviewed price', async (t) => {
  const { api, admin, path, quote, hold, payment } = await setup(t, 'live');
  const held = await hold((await quote()).id);
  assert.equal(held.status, 201);
  const { id } = held.body.hold;
  for (const [method, body] of [
    ['PUT', { kind: 'movie' }], ['PUT', { dateTime: '2030-06-15T12:00:00.000Z' }], ['DELETE', undefined],
  ] as const) {
    const result = await api(path, { method, body, token: admin });
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'HOLD_IN_USE');
  }
  assert.equal((await api(path, { method: 'PUT', body: { seatsAvailable: 1_000_000 }, token: admin })).status, 400);
  assert.equal((await api(path, { method: 'PUT', body: { ticketPrice: 80 }, token: admin })).status, 200);
  const order = await payment(id, 'order', { method: 'upi' });
  assert.equal(order.body.order.amountMinor, 229_500);
  const confirmed = await payment(id, 'confirm', { method: 'upi', outcome: 'success' });
  assert.equal(confirmed.body.booking.totalPrice, 27);
});

test('zero-price holds confirm directly and expire at event start when it is sooner', async (t) => {
  const { quote, hold, payment } = await setup(t, 'movie', 0, '2030-06-01T12:03:00.000Z');
  const held = await hold((await quote()).id);
  assert.equal(held.status, 201);
  assert.equal(held.body.hold.provider, 'free');
  assert.equal(held.body.hold.amountMinor, 0);
  assert.equal(held.body.hold.expiresAt, '2030-06-01T12:03:00.000Z');
  const { id } = held.body.hold;
  assert.equal((await payment(id, 'order', { method: 'card' })).status, 400);
  const booked = await payment(id, 'confirm', { method: 'free', outcome: 'success' });
  assert.equal(booked.body.hold.status, 'confirmed');
  assert.equal(booked.body.booking.payment, undefined);
});

const testKeys = { keyId: 'rzp_test_holdfixture', keySecret: 'hold-fixture-secret' };

function razorpayFixture() {
  const orderId = 'order_TestHold';
  const paymentId = 'pay_TestHold';
  let amount: number;
  let capture: Record<string, unknown> | undefined;
  let pendingLookup: Promise<void> | undefined;
  let startedLookup: () => void;
  let lookups = 0;
  const gateway = createRazorpayPaymentGateway(testKeys, async (url, init) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/v1/orders' && init?.method === 'POST') {
      const input = JSON.parse(String(init.body));
      amount = input.amount;
      assert.equal(input.currency, 'INR');
      assert.equal(input.partial_payment, false);
      return Response.json({ entity: 'order', id: orderId, amount, currency: 'INR', receipt: input.receipt });
    }
    if (pathname === `/v1/payments/${paymentId}`) {
      lookups++;
      if (pendingLookup) {
        startedLookup();
        await pendingLookup;
      }
      return capture ? Response.json(capture) : new Response(null, { status: 404 });
    }
    if (pathname === `/v1/orders/${orderId}/payments`) {
      return Response.json({ entity: 'collection', items: capture ? [capture] : [] });
    }
    return new Response(null, { status: 404 });
  });

  return {
    gateway,
    paymentId,
    callback(method: PaymentMethod) {
      return {
        method,
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: createHmac('sha256', testKeys.keySecret).update(`${orderId}|${paymentId}`).digest('hex'),
      };
    },
    capture(method: PaymentMethod, fields: Record<string, unknown> = {}) {
      capture = {
        id: paymentId, entity: 'payment', order_id: orderId, status: 'captured', currency: 'INR',
        amount, method, captured: true, amount_refunded: 0, refund_status: null, ...fields,
      };
    },
    pausePaymentLookup() {
      const started = new Promise<void>((resolve) => { startedLookup = resolve; });
      let release!: () => void;
      pendingLookup = new Promise<void>((resolve) => { release = resolve; });
      return { started, release };
    },
    get lookups() { return lookups; },
  };
}

test('Razorpay mode rejects unpaid bookings and verifies signed captured payments before reserving', async (t) => {
  const razorpay = razorpayFixture();
  const { api, guest, path, quote, hold, payment, list } = await setup(t, 'movie', 20, EVENT_INPUT.dateTime, razorpay.gateway);
  const reviewed = await quote();
  for (const body of [{ tickets: 1 }, { quoteId: reviewed.id }]) {
    const bypass = await api(`${path}/book`, { method: 'POST', token: guest, body });
    assert.equal(bypass.status, 409);
    assert.equal(bypass.body.error.code, 'PAYMENT_REQUIRED');
  }
  const held = await hold(reviewed.id);
  assert.equal(held.status, 201);
  const { id } = held.body.hold;
  assert.equal(held.body.hold.provider, 'razorpay');
  const { order } = (await payment(id, 'order', { method: 'card' })).body;
  assert.deepEqual(order, {
    provider: 'razorpay', orderId: 'order_TestHold', method: 'card', amountMinor: 170_000, currency: 'INR',
    keyId: testKeys.keyId,
  });
  assert.equal((await payment(id)).body.hold.method, 'card');
  assert.equal((await payment(id, 'order', { method: 'upi' })).body.error.code, 'PAYMENT_METHOD_CHANGED');

  const callback = razorpay.callback('card');
  const invalid = await payment(id, 'confirm', { ...callback, razorpay_signature: '0'.repeat(64) });
  assert.equal(invalid.body.error.code, 'INVALID_PAYMENT_PROOF');
  assert.equal((await payment(id, 'confirm', { method: 'card', outcome: 'success' })).body.error.code, 'INVALID_PAYMENT_PROOF');
  assert.equal(razorpay.lookups, 0);
  razorpay.capture('card', { amount: 169_999 });
  assert.equal((await payment(id, 'confirm', callback)).body.error.code, 'PAYMENT_MISMATCH');
  assert.deepEqual(await list(), []);

  razorpay.capture('card', { status: 'authorized', captured: false });
  const pending = await payment(id, 'confirm', callback);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.hold.status, 'held');
  assert.equal(pending.body.booking, undefined);
  razorpay.capture('card');
  const confirmed = await payment(id, 'confirm', callback);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.hold.status, 'confirmed');
  assert.equal(confirmed.body.booking.payment.provider, 'razorpay');
  assert.equal(confirmed.body.booking.payment.reference, razorpay.paymentId);
});

test('Razorpay GET recovery turns an authenticated stored order capture into one booking', async (t) => {
  const razorpay = razorpayFixture();
  const { quote, hold, payment, list } = await setup(t, 'movie', 20, EVENT_INPUT.dateTime, razorpay.gateway);
  const held = await hold((await quote()).id);
  const { id } = held.body.hold;
  assert.equal((await payment(id, 'order', { method: 'upi' })).status, 200);
  assert.equal((await payment(id)).body.hold.status, 'held');
  razorpay.capture('upi');
  const recovered = await payment(id);
  assert.equal(recovered.body.hold.status, 'confirmed');
  assert.equal(recovered.body.booking.payment.reference, razorpay.paymentId);
  assert.equal((await payment(id, 'cancel')).body.booking.id, recovered.body.booking.id);
  assert.equal((await list()).length, 1);
});

test('a payment verification finishing at the deadline cannot resurrect released movie seats', async (t) => {
  const razorpay = razorpayFixture();
  const { quote, hold, payment, time, list, current } = await setup(t, 'movie', 20, EVENT_INPUT.dateTime, razorpay.gateway);
  const held = await hold((await quote()).id);
  const { id, expiresAt } = held.body.hold;
  assert.equal((await payment(id, 'order', { method: 'upi' })).status, 200);
  const lookup = razorpay.pausePaymentLookup();
  razorpay.capture('upi');
  const confirmation = payment(id, 'confirm', razorpay.callback('upi'));
  await Promise.race([
    lookup.started,
    confirmation.then(() => { throw new Error('Expected verification to reach the Razorpay lookup.'); }),
  ]);
  time(expiresAt);
  lookup.release();

  const result = await confirmation;
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'HOLD_EXPIRED');
  assert.equal((await payment(id)).body.hold.status, 'expired');
  assert.equal((await current()).seatsAvailable, 12);
  assert.deepEqual(await list(), []);
});
