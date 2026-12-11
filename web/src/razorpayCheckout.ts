import type { PaymentOrder, RazorpayProof } from './api';

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: 'INR';
  order_id: string;
  name: string;
  description: string;
  timeout: number;
  handler: (proof: RazorpayProof) => void;
  modal: { ondismiss: () => void };
  config: {
    display: {
      blocks: { chosen: { name: string; instruments: { method: PaymentOrder['method'] }[] } };
      sequence: string[];
      preferences: { show_default_blocks: boolean };
    };
  };
  retry: { enabled: boolean };
  theme: { color: string };
}

interface RazorpayModal {
  open: () => void;
  close: () => void;
  on: (name: 'payment.failed', handler: () => void) => void;
}

type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayModal;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let loader: Promise<RazorpayConstructor> | undefined;

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (loader) return loader;
  loader = new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      loader = undefined;
      reject(new Error('Razorpay Test Mode could not load. Try opening it again.'));
    };
    const timeout = window.setTimeout(fail, 12_000);
    script.async = true;
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => {
      if (!window.Razorpay) return fail();
      window.clearTimeout(timeout);
      resolve(window.Razorpay);
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loader;
}

type GatewayResult = { type: 'success'; proof: RazorpayProof } | { type: 'dismissed' | 'failed' | 'expired' };

export async function openRazorpayTestCheckout(
  order: PaymentOrder,
  expiresAt: string,
  beforeOpen: () => void,
  afterClose: () => void,
): Promise<GatewayResult> {
  if (order.provider !== 'razorpay' || !order.keyId?.startsWith('rzp_test_') || order.currency !== 'INR') {
    throw new Error('A Razorpay test order is required.');
  }
  const key = order.keyId;
  const Razorpay = await loadRazorpay();
  const remaining = Date.parse(expiresAt) - Date.now();
  if (remaining <= 0) return { type: 'expired' };

  return new Promise((resolve, reject) => {
    let instance: RazorpayModal | undefined;
    let timer: number | undefined;
    let settled = false;
    function finish(result: GatewayResult, close: boolean) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        if (close) instance?.close();
      } finally {
        afterClose();
        resolve(result);
      }
    }
    try {
      instance = new Razorpay({
        key,
        amount: order.amountMinor,
        currency: order.currency,
        order_id: order.orderId,
        name: 'Afterglow',
        description: 'Afterglow test ticket reservation',
        timeout: Math.ceil(remaining / 1000),
        handler: (proof) => finish({ type: 'success', proof }, true),
        modal: { ondismiss: () => finish({ type: 'dismissed' }, false) },
        config: {
          display: {
            blocks: { chosen: { name: order.method === 'upi' ? 'UPI' : 'Card', instruments: [{ method: order.method }] } },
            sequence: ['block.chosen'],
            preferences: { show_default_blocks: false },
          },
        },
        retry: { enabled: false },
        theme: { color: '#4b3059' },
      });
      instance.on('payment.failed', () => finish({ type: 'failed' }, true));
      timer = window.setTimeout(() => finish({ type: 'expired' }, true), remaining);
      beforeOpen();
      instance.open();
    } catch (error) {
      settled = true;
      window.clearTimeout(timer);
      try { instance?.close(); } finally {
        afterClose();
        reject(error);
      }
    }
  });
}
