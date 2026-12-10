import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowRight, CalendarDays, Check, Eye, EyeOff, MapPin, Minus, Plus, Ticket, X,
} from 'lucide-react';
import { api } from './api';
import type { Booking, EventInput, Session, TicketEvent } from './api';
import {
  bookingReference, bookingTotal, categories, downloadCalendar, eventDate, eventImage,
  localInputDate, money, remaining,
} from './format';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

interface ModalProps {
  title: string;
  busy?: boolean;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}

function Modal({ title, busy, wide, onClose, children }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className={`dialog${wide ? ' dialog-wide' : ''}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-button close-button" aria-label="Close dialog" onClick={onClose} disabled={busy}>
          <X size={21} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

interface AuthDialogProps {
  initialMode: 'signin' | 'register';
  onAuthenticated: (session: Session) => Promise<void>;
  onClose: () => void;
}

export function AuthDialog({ initialMode, onAuthenticated, onClose }: AuthDialogProps) {
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const register = mode === 'register';

  async function authenticate(getSession: () => Promise<Session>) {
    setBusy(true);
    setError('');
    try {
      await onAuthenticated(await getSession());
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    void authenticate(
      () => register ? api.register(String(form.get('name')).trim(), email, password) : api.signIn(email, password),
    );
  }

  return (
    <Modal title={register ? 'Create your account' : 'Welcome to Afterglow'} onClose={onClose} busy={busy}>
      <p className="dialog-intro">Sign in to book tickets and manage your plans.</p>
      <div className="segmented" aria-label="Account access">
        <button
          type="button"
          disabled={busy}
          aria-pressed={!register}
          onClick={() => { setMode('signin'); setError(''); }}
        >
          Sign in
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={register}
          onClick={() => { setMode('register'); setError(''); }}
        >
          Create account
        </button>
      </div>
      <form className="form-stack" onSubmit={handleSubmit}>
        {register && <label className="field">Name<input name="name" autoComplete="name" maxLength={80} required disabled={busy} /></label>}
        <label className="field">
          Email <input name="email" type="email" autoComplete="email" maxLength={254} required disabled={busy} />
        </label>
        <label className="field">
          Password
          <span className="password-input">
            <input
              name="password" type={showPassword ? 'text' : 'password'}
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={register ? 8 : undefined} maxLength={128} required disabled={busy}
              aria-describedby={register ? 'password-help' : undefined}
            />
            <button
              type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword(!showPassword)} disabled={busy}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </span>
          {register && <small id="password-help">Use at least 8 characters.</small>}
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-lime w-full" disabled={busy}>
          {busy ? 'One moment…' : register ? 'Create account' : 'Sign in'}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
      <div className="demo-access">
        <p>Explore with a demo account</p>
        <div className="demo-buttons">
          <button
            className="button button-outline" type="button" disabled={busy}
            onClick={() => void authenticate(() => api.signIn('guest@afterglow.test', 'AfterglowGuest123!'))}
          >
            Try demo as guest
          </button>
          <button
            className="button button-outline" type="button" disabled={busy}
            onClick={() => void authenticate(() => api.signIn('admin@afterglow.test', 'AfterglowAdmin123!'))}
          >
            Try demo as admin
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface BookDialogProps {
  event: TicketEvent;
  now: number;
  onConfirm: (event: TicketEvent, tickets: number) => Promise<void>;
  onClose: () => void;
}

export function BookDialog({ event, now, onConfirm, onClose }: BookDialogProps) {
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const maximum = Math.max(event.seatsAvailable, 0);
  const tickets = Math.min(quantity, Math.max(maximum, 1));
  const started = Date.parse(event.dateTime) <= now;
  const canBook = !started && maximum > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canBook) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm(event, tickets);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Choose tickets" onClose={onClose} busy={busy}>
      <div className="dialog-event">
        <img src={eventImage(event)} alt="" />
        <div>
          <strong>{event.name}</strong>
          <p><CalendarDays size={15} aria-hidden="true" /> {eventDate(event.dateTime)}</p>
          <p><MapPin size={15} aria-hidden="true" /> {event.venue}</p>
        </div>
      </div>
      {event.description && <p className="dialog-intro book-description">{event.description}</p>}
      <form className="form-stack" onSubmit={submit}>
        <div className="quantity-row">
          <div>
            <strong>Tickets</strong>
            <p>{started ? 'This event has started' : maximum ? `${remaining(maximum)} available` : 'Sold out'}</p>
          </div>
          <div className="stepper">
            <button
              type="button" className="icon-button" aria-label="Decrease quantity"
              onClick={() => setQuantity(tickets - 1)} disabled={busy || !canBook || tickets <= 1}
            >
              <Minus size={17} aria-hidden="true" />
            </button>
            <input
              type="number" aria-label="Ticket quantity" min={1} max={Math.max(maximum, 1)} step={1}
              value={canBook ? tickets : 0} disabled={busy || !canBook}
              onChange={(e) => {
                const value = e.currentTarget.valueAsNumber;
                if (Number.isSafeInteger(value)) setQuantity(Math.min(Math.max(value, 1), maximum));
              }}
            />
            <button
              type="button" className="icon-button" aria-label="Increase quantity"
              onClick={() => setQuantity(tickets + 1)} disabled={busy || !canBook || tickets >= maximum}
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="total-row">
          <div><strong>Total</strong><p>{canBook ? tickets : 0} × {money(event.ticketPrice)}</p></div>
          <output aria-label="Booking total">{money(bookingTotal(event.ticketPrice, canBook ? tickets : 0))}</output>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-lime w-full" disabled={busy || !canBook}>
          {busy ? 'Confirming…' : 'Confirm booking'} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
    </Modal>
  );
}

export function ConfirmationDialog({
  booking, onClose, onView,
}: { booking: Booking; onClose: () => void; onView: () => void }) {
  return (
    <Modal title="Booking confirmed" onClose={onClose}>
      <p className="dialog-intro">You’re on the list. Your tickets are saved in My Bookings.</p>
      <div className="ticket-pass">
        <div className="ticket-pass-top">
          <span className="ticket-check"><Check size={20} aria-hidden="true" /></span>
          <span>{remaining(booking.tickets)} reserved</span>
        </div>
        <h3>{booking.event.name}</h3>
        <p>{eventDate(booking.event.dateTime)} · {booking.event.venue}</p>
        <div className="ticket-pass-stub">
          <div><span>Booking reference</span><strong>{bookingReference(booking.id)}</strong></div>
          <Ticket size={23} aria-hidden="true" />
        </div>
      </div>
      <div className="dialog-actions confirmation-actions">
        <button className="button button-outline" onClick={() => downloadCalendar(booking)}>Add to calendar</button>
        <button className="button button-lime" onClick={onView}>View my bookings <ArrowRight size={16} aria-hidden="true" /></button>
      </div>
    </Modal>
  );
}

interface EventEditorProps {
  event?: TicketEvent;
  onSave: (event: EventInput) => Promise<void>;
  onClose: () => void;
}

export function EventEditor({ event, onSave, onClose }: EventEditorProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const read = (field: string) => String(form.get(field) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      await onSave({
        name: read('name'),
        eventCode: read('eventCode'),
        venue: read('venue'),
        category: read('category'),
        dateTime: new Date(read('dateTime')).toISOString(),
        ticketPrice: Number(read('ticketPrice')),
        seatsAvailable: Number(read('seatsAvailable')),
        description: read('description'),
        imageKey: event?.imageKey,
      });
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={event ? 'Edit event' : 'Create event'} onClose={onClose} busy={busy} wide>
      <form className="form-stack" onSubmit={submit}>
        <div className="editor-grid">
          <label className="field">Event name <input name="name" required maxLength={120} defaultValue={event?.name} disabled={busy} /></label>
          <label className="field">Event code <input name="eventCode" required maxLength={40} defaultValue={event?.eventCode} disabled={busy} /></label>
          <label className="field">Venue <input name="venue" required maxLength={160} defaultValue={event?.venue} disabled={busy} /></label>
          <label className="field">Category
            <input name="category" list="event-category-options" required maxLength={60} defaultValue={event?.category} disabled={busy} />
          </label>
          <datalist id="event-category-options">
            {categories.map(({ value }) => <option key={value} value={value.charAt(0).toUpperCase() + value.slice(1)} />)}
          </datalist>
          <label className="field">Event date and time
            <input name="dateTime" type="datetime-local" required defaultValue={event && localInputDate(event.dateTime)} disabled={busy} />
          </label>
          <label className="field">Ticket price (USD)
            <input name="ticketPrice" type="number" min="0" step="0.01" required defaultValue={event?.ticketPrice} disabled={busy} />
          </label>
          <label className="field">Seats available
            <input name="seatsAvailable" type="number" min="0" step="1" required defaultValue={event?.seatsAvailable} disabled={busy} />
          </label>
          <label className="field editor-description">Description <small>Optional</small>
            <textarea name="description" maxLength={2000} rows={3} defaultValue={event?.description} disabled={busy} />
          </label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-lime w-full" disabled={busy}>{busy ? 'Saving…' : event ? 'Save changes' : 'Create event'}</button>
      </form>
    </Modal>
  );
}

export function SeatsDialog({
  event, onSave, onClose,
}: { event: TicketEvent; onSave: (seats: number) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await onSave(Number(form.get('seats')));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add seats" onClose={onClose} busy={busy}>
      <p className="dialog-intro">{event.name} has {event.seatsAvailable} seats available.</p>
      <form className="form-stack" onSubmit={submit}>
        <label className="field">Seats to add<input name="seats" type="number" min="1" step="1" required disabled={busy} /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-lime w-full" disabled={busy}>{busy ? 'Adding seats…' : 'Add seats'}</button>
      </form>
    </Modal>
  );
}

interface ConfirmDialogProps {
  title: string;
  description: string;
  label: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function ConfirmDialog({ title, description, label, onConfirm, onClose }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await onConfirm();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <p className="dialog-intro">{description}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button button-outline" onClick={onClose} disabled={busy}>Go back</button>
        <button className="button button-danger" onClick={() => void submit()} disabled={busy}>{busy ? 'One moment…' : label}</button>
      </div>
    </Modal>
  );
}
