import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, CreditCard, FlaskConical, IndianRupee, Smartphone } from 'lucide-react';
import type { PaymentHold, PaymentMethod } from './api';
import { money, remaining, testPaymentAmount } from './format';
import './payment.css';

interface PaymentStepProps {
  hold: PaymentHold;
  method: PaymentMethod;
  methodLocked: boolean;
  busy: boolean;
  retry: boolean;
  error: string;
  onMethod: (method: PaymentMethod) => void;
  onPay: (outcome?: 'success' | 'failure') => void;
  onRetry: () => void;
  onCancel: () => void;
  onReturn: () => void;
  onStatus: () => void;
}

const methods = [
  { value: 'upi', label: 'UPI', description: 'Test UPI payment', Icon: Smartphone },
  { value: 'card', label: 'Card', description: 'Test credit or debit card', Icon: CreditCard },
] as const;

const terminalMessages = {
  confirmed: 'Your reservation is confirmed.',
  expired: 'This hold expired. Return to selection to see current availability.',
  cancelled: 'This hold was cancelled and the tickets have been released.',
  failed: 'Test payment failed. The held tickets have been released.',
};

export function holdSeconds(expiresAt: string) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
}

export function PaymentStep({
  hold, method, methodLocked, busy, retry, error, onMethod, onPay, onRetry, onCancel, onReturn, onStatus,
}: PaymentStepProps) {
  const [seconds, setSeconds] = useState(() => holdSeconds(hold.expiresAt));
  const status = hold.status;
  const active = status === 'held';
  const expired = active && seconds <= 0;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const canPay = active && !expired && !busy && !retry;
  const hosted = hold.provider === 'razorpay';
  const free = hold.provider === 'free';

  useEffect(() => {
    if (!active) return;
    const tick = () => setSeconds(holdSeconds(hold.expiresAt));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, hold.expiresAt]);

  return (
    <div className="payment-step">
      <div className="payment-summary">
        <div className="payment-summary-head">
          <span><FlaskConical size={16} aria-hidden="true" /> Test checkout</span>
          {active && !expired && (
            <span className="hold-clock" aria-label="Hold expires in">
              <Clock size={14} aria-hidden="true" /> Hold expires in <strong>{clock}</strong>
            </span>
          )}
        </div>
        <dl className="payment-lines">
          {hold.selection?.kind === 'live' && <div><dt>Section</dt><dd>{hold.selection.sectionName}</dd></div>}
          {hold.selection?.kind === 'movie' && <div><dt>Seats</dt><dd>{hold.selection.seatIds.join(', ')}</dd></div>}
          <div><dt>Quantity</dt><dd>{remaining(hold.tickets)}</dd></div>
          <div><dt>Booking total (USD)</dt><dd>{money(hold.totalPrice)}</dd></div>
        </dl>
        <div className="payment-amount">
          <div><strong>{free ? 'Amount' : 'Test payment amount'}</strong>{!free && <p>Demo conversion at ₹85 per $1</p>}</div>
          <output aria-label="Test payment amount">{testPaymentAmount(hold.amountMinor)}</output>
        </div>
      </div>

      {active ? (
        <>
          {expired ? (
            <p className="form-error" role="status">
              {retry ? 'The hold timer ended. Check the result of the same payment.' : 'The hold timer ended. Check its status or choose tickets again.'}
            </p>
          ) : (
            <>
              {!free && (
                <fieldset className="payment-methods" disabled={!canPay || methodLocked}>
                  <legend>Payment method</legend>
                  <div className="payment-method-grid">
                    {methods.map(({ value, label, description, Icon }) => (
                      <label className="payment-method" key={value}>
                        <input type="radio" name="payment-method" value={value} aria-label={label} checked={method === value} onChange={() => onMethod(value)} />
                        <span className="payment-method-icon"><Icon size={19} aria-hidden="true" /></span>
                        <span><strong>{label}</strong><small>{description}</small></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <p className="payment-test-copy">
                {hosted ? 'Use Razorpay test credentials in the hosted checkout. Real charge ₹0.'
                  : free ? 'These tickets are free.'
                    : 'Choose a simulated result to test this checkout. Real charge ₹0.'}
              </p>
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="payment-actions">
            {retry ? (
              <button type="button" className="button button-lime" onClick={onRetry} disabled={busy}>Retry payment confirmation <ArrowRight size={16} aria-hidden="true" /></button>
            ) : expired ? (
              <button type="button" className="button button-outline" onClick={onReturn} disabled={busy}><ArrowLeft size={16} aria-hidden="true" /> Return to selection</button>
            ) : (
              <>
                <button type="button" className="text-button payment-cancel" onClick={onCancel} disabled={busy}>Cancel hold</button>
                {hold.provider === 'simulator' && <button type="button" className="button button-outline" onClick={() => onPay('failure')} disabled={!canPay}>Simulate failed payment</button>}
                <button type="button" className="button button-lime" onClick={() => onPay('success')} disabled={!canPay}>
                  {busy ? 'Processing…' : hosted ? 'Open Razorpay Test Mode' : free ? 'Reserve free tickets' : 'Simulate successful payment'}
                  {hosted ? <IndianRupee size={15} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}
                </button>
              </>
            )}
            <button type="button" className="text-button payment-check" onClick={onStatus} disabled={busy}>Check hold status</button>
          </div>
        </>
      ) : (
        <>
          <p className="payment-result" role="status">{terminalMessages[status]}</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {hold.status !== 'confirmed' && (
            <div className="payment-actions">
              <button type="button" className="button button-outline" onClick={onReturn} disabled={busy}><ArrowLeft size={16} aria-hidden="true" /> Return to selection</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
