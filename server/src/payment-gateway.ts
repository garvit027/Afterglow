import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from './errors.ts';

export type PaymentMethod = 'upi' | 'card';
export type PaymentProvider = 'simulator' | 'razorpay';

type PaymentTerms = {
  amount: number;
  currency: 'INR';
  method: PaymentMethod;
};

export type PaymentOrderInput = PaymentTerms & { receipt: string };
export type StoredPaymentOrder = PaymentTerms & { orderId: string };

export type GatewayPaymentProof = {
  orderId?: string;
  paymentId?: string;
  signature?: string;
  outcome?: 'success' | 'failure';
};

export type PaymentVerification =
  | { status: 'captured'; paymentId: string }
  | { status: 'pending' | 'failed'; paymentId?: string };

export type PaymentGateway = {
  provider: PaymentProvider;
  keyId?: string;
  createOrder(input: PaymentOrderInput): Promise<{ id: string }>;
  verifyPayment(order: StoredPaymentOrder, proof: GatewayPaymentProof): Promise<PaymentVerification>;
  reconcilePayment(order: StoredPaymentOrder): Promise<PaymentVerification>;
};

export type RazorpaySettings = { keyId: string; keySecret: string };

type JsonObject = Record<string, unknown>;

const API_ORIGIN = 'https://api.razorpay.com/v1';
const REQUEST_TIMEOUT_MS = 6000;
const MINIMUM_ORDER_AMOUNT = 100;

function isObject(data: unknown): data is JsonObject {
  return data !== null && typeof data === 'object' && !Array.isArray(data);
}

function isOrderId(value: unknown): value is string {
  return typeof value === 'string' && /^order_[A-Za-z0-9]{1,64}$/.test(value);
}

function isPaymentId(value: unknown): value is string {
  return typeof value === 'string' && /^pay_[A-Za-z0-9]{1,64}$/.test(value);
}

function gatewayUnavailable() {
  return new ApiError(502, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Razorpay Test Mode is temporarily unavailable. Try again.');
}

function invalidPaymentProof() {
  return new ApiError(400, 'INVALID_PAYMENT_PROOF', 'The payment confirmation could not be verified.');
}

function orderMismatch() {
  return new ApiError(409, 'PAYMENT_MISMATCH', 'This Razorpay payment does not match your order.');
}

export function requireTestKeys({ keyId, keySecret }: RazorpaySettings) {
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !keySecret || /\s/.test(keySecret)) {
    throw new Error('Configure a Razorpay Test Mode key ID and key secret.');
  }
}

function matchesOrder(data: JsonObject, input: PaymentOrderInput) {
  return data.entity === 'order' && data.receipt === input.receipt &&
    data.amount === input.amount && data.currency === input.currency;
}

function paymentStatus(payment: JsonObject, order: StoredPaymentOrder, paymentId: string): PaymentVerification {
  if (payment.entity !== 'payment' || payment.id !== paymentId || payment.order_id !== order.orderId ||
    payment.currency !== order.currency || payment.amount !== order.amount || payment.method !== order.method) {
    throw orderMismatch();
  }
  if (payment.status === 'failed' || payment.status === 'refunded' ||
    (typeof payment.amount_refunded === 'number' && payment.amount_refunded > 0)) {
    return { status: 'failed', paymentId };
  }
  if (payment.status === 'created' || payment.status === 'authorized') {
    return { status: 'pending', paymentId };
  }
  if (payment.status !== 'captured' || payment.captured !== true ||
    payment.amount_refunded !== 0 || payment.refund_status !== null) {
    throw gatewayUnavailable();
  }
  return { status: 'captured', paymentId };
}

export function createSimulatedPaymentGateway(): PaymentGateway {
  return {
    provider: 'simulator',
    async createOrder({ receipt }) {
      return { id: `sim_order_${receipt}` };
    },
    async verifyPayment(order, proof) {
      if (!order.orderId.startsWith('sim_order_') ||
        (proof.outcome !== 'success' && proof.outcome !== 'failure')) throw invalidPaymentProof();
      if (proof.outcome === 'failure') return { status: 'failed' };
      return { status: 'captured', paymentId: `sim_pay_${order.orderId.slice('sim_order_'.length)}` };
    },
    async reconcilePayment() {
      return { status: 'pending' };
    },
  };
}

export function createRazorpayPaymentGateway(settings: RazorpaySettings, fetcher: typeof fetch = fetch): PaymentGateway {
  requireTestKeys(settings);
  const authorization = `Basic ${Buffer.from(`${settings.keyId}:${settings.keySecret}`).toString('base64')}`;

  async function request(path: string, body?: JsonObject): Promise<JsonObject> {
    try {
      const result = await fetcher(`${API_ORIGIN}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (result.ok) {
        const data: unknown = await result.json();
        if (isObject(data)) return data;
      } else {
        await result.body?.cancel();
      }
    } catch {
      // Upstream errors can contain gateway credentials or payment details.
    }
    throw gatewayUnavailable();
  }

  async function collection(path: string) {
    const data = await request(path);
    if (data.entity !== 'collection' || !Array.isArray(data.items) || !data.items.every(isObject)) {
      throw gatewayUnavailable();
    }
    return data.items;
  }

  return {
    provider: 'razorpay',
    keyId: settings.keyId,
    async createOrder(input) {
      if (!Number.isSafeInteger(input.amount) || input.amount < MINIMUM_ORDER_AMOUNT || input.currency !== 'INR') {
        throw new ApiError(422, 'RAZORPAY_MINIMUM_TOTAL', 'Razorpay Test Mode requires an INR total of at least ₹1.');
      }
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(input.receipt)) throw new Error('Invalid Razorpay receipt.');
      try {
        const order = await request('/orders', {
          amount: input.amount,
          currency: input.currency,
          receipt: input.receipt,
          partial_payment: false,
        });
        if (isOrderId(order.id) && matchesOrder(order, input)) return { id: order.id };
      } catch {
        // A POST can succeed upstream even if the response is lost.
      }
      const query = new URLSearchParams({ receipt: input.receipt, count: '2' });
      const candidates = (await collection(`/orders?${query}`)).filter((order) => order.receipt === input.receipt);
      const [recoveredOrder] = candidates;
      if (candidates.length === 1 && isOrderId(recoveredOrder.id) && matchesOrder(recoveredOrder, input)) {
        return { id: recoveredOrder.id };
      }
      throw gatewayUnavailable();
    },
    async verifyPayment(order, proof) {
      if (!isOrderId(order.orderId) || proof.orderId !== order.orderId || !isPaymentId(proof.paymentId) ||
        typeof proof.signature !== 'string' || !/^[0-9a-f]{64}$/i.test(proof.signature)) throw invalidPaymentProof();
      const expected = createHmac('sha256', settings.keySecret).update(`${order.orderId}|${proof.paymentId}`).digest();
      if (!timingSafeEqual(expected, Buffer.from(proof.signature, 'hex'))) throw invalidPaymentProof();

      const payment = await request(`/payments/${proof.paymentId}`);
      return paymentStatus(payment, order, proof.paymentId);
    },
    async reconcilePayment(order) {
      if (!isOrderId(order.orderId)) throw orderMismatch();
      const payments = await collection(`/orders/${order.orderId}/payments`);
      const captures = payments.filter((payment) => payment.status === 'captured' && payment.captured === true &&
        payment.amount_refunded === 0 && payment.refund_status === null);
      if (!captures.length) return { status: 'pending' };
      const [capture] = captures;
      if (captures.length !== 1 || !isPaymentId(capture.id)) throw orderMismatch();
      return paymentStatus(capture, order, capture.id);
    },
  };
}
