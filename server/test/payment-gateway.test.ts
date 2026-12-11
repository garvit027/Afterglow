import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { razorpaySettings } from '../src/config.ts';
import { createRazorpayPaymentGateway, createSimulatedPaymentGateway } from '../src/payment-gateway.ts';
import type { PaymentOrderInput, StoredPaymentOrder } from '../src/payment-gateway.ts';

const keys = { keyId: 'rzp_test_fixture', keySecret: 'fixture-secret' };
const apiOrigin = 'https://api.razorpay.com/v1';
const receipt = '48256532-4fa7-4604-ae86-c2d9ba565da2';
const orderId = 'order_Afterglow1';
const paymentId = 'pay_Afterglow1';
const newOrder: PaymentOrderInput = { receipt, amount: 45900, currency: 'INR', method: 'upi' };
const order: StoredPaymentOrder = { orderId, amount: newOrder.amount, currency: newOrder.currency, method: newOrder.method };
const createdOrder = { id: orderId, receipt, entity: 'order', amount: order.amount, currency: order.currency };
const callbackProof = {
  orderId,
  paymentId,
  signature: createHmac('sha256', keys.keySecret).update(`${orderId}|${paymentId}`).digest('hex'),
};
const capturedPayment = {
  id: paymentId,
  entity: 'payment',
  order_id: orderId,
  status: 'captured',
  currency: order.currency,
  amount: order.amount,
  method: order.method,
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};
const records = (...items: unknown[]) => ({ entity: 'collection', items });

test('uses the simulator without keys and rejects partial or live Razorpay credentials', () => {
  assert.equal(razorpaySettings({}), undefined);
  assert.throws(() => razorpaySettings({ RAZORPAY_KEY_ID: keys.keyId }), /together/);
  assert.throws(() => razorpaySettings({
    RAZORPAY_KEY_ID: 'rzp_live_fixture',
    RAZORPAY_KEY_SECRET: keys.keySecret,
  }), /Test Mode/);
  assert.deepEqual(razorpaySettings({
    RAZORPAY_KEY_ID: keys.keyId,
    RAZORPAY_KEY_SECRET: keys.keySecret,
  }), keys);
  assert.throws(() => createRazorpayPaymentGateway({ ...keys, keyId: 'rzp_live_fixture' }), /Test Mode/);
});

test('creates a non-partial INR Razorpay order using the server total and receipt', async () => {
  let requests = 0;
  const gateway = createRazorpayPaymentGateway(keys, async (url, init) => {
    requests++;
    assert.equal(url, `${apiOrigin}/orders`);
    assert.equal(init?.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('authorization'), `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`);
    assert.equal(headers.get('content-type'), 'application/json');
    assert.deepEqual(JSON.parse(String(init.body)), {
      amount: order.amount, receipt, currency: 'INR', partial_payment: false,
    });
    return Response.json(createdOrder);
  });

  assert.equal(gateway.provider, 'razorpay');
  assert.equal(gateway.keyId, keys.keyId);
  assert.deepEqual(await gateway.createOrder(newOrder), { id: orderId });
  await assert.rejects(gateway.createOrder({ ...newOrder, amount: 99 }), { code: 'RAZORPAY_MINIMUM_TOTAL' });
  assert.equal(requests, 1);
});

test('recovers an uncertain order create only when the saved receipt and total match exactly', async () => {
  let matchingOrder = createdOrder;
  const gateway = createRazorpayPaymentGateway(keys, async (url, init) => {
    if (init?.method === 'POST') throw new Error('Connection closed after writing');
    const request = new URL(String(url));
    assert.equal(`${request.origin}${request.pathname}`, `${apiOrigin}/orders`);
    assert.equal(request.searchParams.get('receipt'), receipt);
    return Response.json(records({ ...createdOrder, receipt: `${receipt}-other` }, matchingOrder));
  });
  assert.deepEqual(await gateway.createOrder(newOrder), { id: orderId });
  matchingOrder = { ...createdOrder, amount: order.amount + 1 };
  await assert.rejects(gateway.createOrder(newOrder), { code: 'PAYMENT_GATEWAY_UNAVAILABLE' });
});

test('rejects incorrect order linkage and signature before requesting payment information', async () => {
  let requests = 0;
  const gateway = createRazorpayPaymentGateway(keys, async () => {
    requests++;
    return Response.json(capturedPayment);
  });
  for (const proof of [
    {},
    { ...callbackProof, orderId: 'order_Other' },
    { ...callbackProof, paymentId: 'pay_Other' },
    { ...callbackProof, signature: '0'.repeat(64) },
    { ...callbackProof, signature: 'not-a-digest' },
  ]) {
    await assert.rejects(gateway.verifyPayment(order, proof), { code: 'INVALID_PAYMENT_PROOF' });
  }
  assert.equal(requests, 0);
});

test('verifies captured UPI or card payments and distinguishes pending or refunded responses', async () => {
  let response: object = capturedPayment;
  const gateway = createRazorpayPaymentGateway(keys, async (url, init) => {
    assert.equal(url, `${apiOrigin}/payments/${paymentId}`);
    assert.equal(init?.method, 'GET');
    return Response.json(response);
  });
  assert.deepEqual(await gateway.verifyPayment(order, callbackProof), { status: 'captured', paymentId });
  response = { ...capturedPayment, method: 'card' };
  assert.deepEqual(await gateway.verifyPayment({ ...order, method: 'card' }, callbackProof), { status: 'captured', paymentId });

  response = { ...capturedPayment, status: 'authorized', captured: false };
  assert.deepEqual(await gateway.verifyPayment(order, callbackProof), { status: 'pending', paymentId });
  response = { ...capturedPayment, status: 'refunded', amount_refunded: order.amount, refund_status: 'full' };
  assert.deepEqual(await gateway.verifyPayment(order, callbackProof), { status: 'failed', paymentId });
  response = { ...capturedPayment, amount_refunded: 10, refund_status: 'partial' };
  assert.deepEqual(await gateway.verifyPayment(order, callbackProof), { status: 'failed', paymentId });
});

test('rejects a signed payment whose provider amount, method, currency, or order differs', async () => {
  for (const change of [
    { amount: order.amount - 1 }, { method: 'netbanking' }, { method: 'card' },
    { currency: 'USD' }, { order_id: 'order_Other' }, { id: 'pay_Other' },
  ]) {
    const gateway = createRazorpayPaymentGateway(keys, async () => Response.json({ ...capturedPayment, ...change }));
    await assert.rejects(gateway.verifyPayment(order, callbackProof), { code: 'PAYMENT_MISMATCH' });
  }
});

test('reconciles only a direct provider capture tied to the stored order', async () => {
  let payments: unknown[] = [{ ...capturedPayment, status: 'failed', captured: false }];
  const gateway = createRazorpayPaymentGateway(keys, async (url, init) => {
    assert.equal(url, `${apiOrigin}/orders/${orderId}/payments`);
    assert.equal(init?.method, 'GET');
    assert.match(new Headers(init.headers).get('authorization') ?? '', /^Basic /);
    return Response.json(records(...payments));
  });

  assert.deepEqual(await gateway.reconcilePayment(order), { status: 'pending' });
  payments.push(capturedPayment);
  assert.deepEqual(await gateway.reconcilePayment(order), { status: 'captured', paymentId });
  payments = [{ ...capturedPayment, order_id: 'order_Other' }];
  await assert.rejects(gateway.reconcilePayment(order), { code: 'PAYMENT_MISMATCH' });
  payments = [capturedPayment, { ...capturedPayment, id: 'pay_Other' }];
  await assert.rejects(gateway.reconcilePayment(order), { code: 'PAYMENT_MISMATCH' });
});

test('converts provider errors to a public gateway error without response data', async () => {
  const gateway = createRazorpayPaymentGateway(keys, async () => Response.json({
    error: { description: keys.keySecret },
  }, { status: 500 }));
  await assert.rejects(gateway.verifyPayment(order, callbackProof), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /temporarily unavailable/);
    assert.ok(!error.message.includes(keys.keySecret));
    return true;
  });
});

test('issues stable local simulator references without accepting Razorpay orders', async () => {
  const gateway = createSimulatedPaymentGateway();
  const created = await gateway.createOrder(newOrder);
  const simulated = { ...order, orderId: created.id };
  const proof = { outcome: 'success' } as const;
  assert.equal(gateway.provider, 'simulator');
  assert.deepEqual(await gateway.createOrder(newOrder), created);
  assert.deepEqual(await gateway.verifyPayment(simulated, proof), { status: 'captured', paymentId: `sim_pay_${receipt}` });
  assert.deepEqual(await gateway.verifyPayment(simulated, { outcome: 'failure' }), { status: 'failed' });
  await assert.rejects(gateway.verifyPayment(order, proof), { code: 'INVALID_PAYMENT_PROOF' });
  await assert.rejects(gateway.verifyPayment(simulated, {}), { code: 'INVALID_PAYMENT_PROOF' });
});
