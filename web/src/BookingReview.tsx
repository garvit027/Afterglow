import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Clock, Info, Ticket } from 'lucide-react';
import type { CheckoutQuote } from './api';
import { money, remaining } from './format';

interface BookingReviewProps {
  quote: CheckoutQuote;
  busy: boolean;
  retry: boolean;
  error: string;
  onEdit: () => void;
  onReserve: () => Promise<void>;
}

function secondsRemaining(expiresAt: string) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
}

export function BookingReview({ quote, busy, retry, error, onEdit, onReserve }: BookingReviewProps) {
  const [seconds, setSeconds] = useState(() => secondsRemaining(quote.expiresAt));
  const expires = seconds <= 0;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const selection = quote.selection;

  useEffect(() => {
    const update = () => setSeconds(secondsRemaining(quote.expiresAt));
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [quote.expiresAt]);

  function reserve(event: FormEvent) {
    event.preventDefault();
    if (!busy && (retry || secondsRemaining(quote.expiresAt) > 0)) void onReserve();
  }

  return (
    <form className="booking-review" onSubmit={reserve}>
      <div className="review-details">
        <div className="review-details-heading">
          <span><Ticket size={17} aria-hidden="true" /> Your selection</span>
          {!expires && <span className="review-timer"><Clock size={14} aria-hidden="true" /> Expires in {clock}</span>}
        </div>
        <dl className="review-lines">
          {selection?.kind === 'live' && <div><dt>Section</dt><dd>{selection.sectionName}</dd></div>}
          {selection?.kind === 'movie' && <div><dt>Seats</dt><dd>{selection.seatIds.join(', ')}</dd></div>}
          <div><dt>Quantity</dt><dd>{remaining(quote.tickets)}</dd></div>
          <div><dt>Price per ticket</dt><dd>{money(quote.unitPrice)}</dd></div>
        </dl>
        <div className="review-total">
          <strong>Total</strong>
          <output aria-label="Booking total">{money(quote.totalPrice)}</output>
        </div>
      </div>
      <div className="review-demo">
        <Info size={18} aria-hidden="true" />
        <div>
          <strong>Demo reservation</strong>
          <p>Amount charged {money(0)}. Tickets remain available to others until your reservation is confirmed.</p>
        </div>
      </div>
      {expires && !retry && <p className="form-error" role="status">This review has expired. Return to your selection to review current tickets.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="booking-review-actions">
        <button type="button" className="button button-outline" onClick={onEdit} disabled={busy || retry}>
          <ArrowLeft size={16} aria-hidden="true" /> Edit selection
        </button>
        <button className="button button-lime" disabled={busy || (expires && !retry)}>
          {busy ? 'Reserving…' : retry ? 'Retry reservation' : 'Reserve tickets'} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
