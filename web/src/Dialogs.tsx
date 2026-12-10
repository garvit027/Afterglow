import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowRight, CalendarDays, Check, Clock, Eye, EyeOff, MapPin, Minus, Plus, Ticket, X,
} from 'lucide-react';
import { api, ApiError } from './api';
import type { AuthProvider, Booking, BookingInput, BookingLayout, EventInput, EventKind, LiveSection, MovieSeat, SectionId, Session, TicketEvent } from './api';
import { LiveSectionMap, MovieSeatMap } from './BookingMaps';
import { catalogKinds, catalogModes, defaultKind } from './catalogModes';
import {
  bookingReference, bookingSelectionText, bookingTotal, categoryLabel, downloadCalendar, eventDate, eventImage,
  localInputDate, money, movieRuntime, remaining,
} from './format';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

interface ModalProps {
  title: string;
  busy?: boolean;
  wide?: boolean;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

function Modal({ title, busy, wide, className, onClose, children }: ModalProps) {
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
      className={['dialog', wide && 'dialog-wide', className].filter(Boolean).join(' ')}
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
  initialError?: string;
  onAuthenticated: (session: Session) => Promise<void>;
  onOAuth: (provider: AuthProvider) => void;
  onClose: () => void;
}

export function AuthDialog({ initialMode, initialError, onAuthenticated, onOAuth, onClose }: AuthDialogProps) {
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [providers, setProviders] = useState<AuthProvider[]>([]);
  const register = mode === 'register';

  useEffect(() => {
    const controller = new AbortController();
    void api.getAuthProviders(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setProviders(result.providers);
      })
      .catch(() => {
        // Email login stays available when the optional provider list cannot be loaded.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    function restoreFromProvider(event: PageTransitionEvent) {
      if (event.persisted) setBusy(false);
    }
    window.addEventListener('pageshow', restoreFromProvider);
    return () => window.removeEventListener('pageshow', restoreFromProvider);
  }, []);

  function signInWith(provider: AuthProvider) {
    setBusy(true);
    setError('');
    try {
      onOAuth(provider);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  }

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
      {providers.length > 0 && (
        <div className="oauth-options" aria-label="Other ways to sign in">
          {providers.map((provider) => (
            <button
              key={provider.id} type="button" disabled={busy}
              className={`oauth-button${provider.id === 'google' ? ' oauth-google' : ''}`}
              onClick={() => signInWith(provider)}
            >
              {provider.id === 'google' && <img src="/google-g.png" alt="" width={18} height={18} />}
              Continue with {provider.name}
            </button>
          ))}
        </div>
      )}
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
  token: string;
  onConfirm: (event: TicketEvent, input: BookingInput) => Promise<void>;
  onLoadError: (failure: unknown) => string;
  onClose: () => void;
}

type MovieLayout = Extract<BookingLayout, { kind: 'movie' }>;
type ChosenSeat = MovieSeat & { page: number };

interface LayoutState {
  page: number;
  layout?: BookingLayout;
  loading: boolean;
  error: string;
}

export function BookDialog({ event, now, token, onConfirm, onLoadError, onClose }: BookDialogProps) {
  const [quantity, setQuantity] = useState(1);
  const [sectionId, setSectionId] = useState<SectionId>();
  const [selectedSeats, setSelectedSeats] = useState<ChosenSeat[]>([]);
  const [availability, setAvailability] = useState<LayoutState>({ page: 1, loading: true, error: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const currentRequest = useRef<AbortController>(null);
  const layout = availability.layout;
  const section = layout?.kind === 'live' ? layout.sections.find(({ id }) => id === sectionId) : undefined;
  const maximum = section?.seatsAvailable ?? 0;
  const tickets = layout?.kind === 'movie' ? selectedSeats.length : Math.min(quantity, maximum);
  const ticketPrice = layout?.kind === 'movie' ? layout.ticketPrice : section?.ticketPrice ?? event.ticketPrice;
  const started = Date.parse(event.dateTime) <= now;
  const locked = busy || started || availability.loading || Boolean(availability.error);
  const canBook = !locked && tickets > 0;

  const loadLayout = useCallback(async (page: number, reviewPages: number[] = []) => {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    const requestPage = (index: number) => api.getBookingLayout(token, event.id, index, controller.signal);
    setAvailability((current) => ({ ...current, page, loading: true, error: '' }));

    try {
      const { layout: result } = await requestPage(page).catch((failure: unknown) => {
        if (page > 1 && failure instanceof ApiError && failure.code === 'VALIDATION_ERROR') return requestPage(1);
        throw failure;
      });
      if (controller.signal.aborted) return;

      if (result.kind === 'movie') {
        const pages = Array.from(new Set(reviewPages))
          .filter((index) => index !== result.page && index <= result.pageCount);
        const recent = await Promise.allSettled(pages.map(requestPage));
        if (controller.signal.aborted) return;
        const checkedPages: MovieLayout[] = [result];
        for (const check of recent) {
          if (check.status === 'fulfilled' && check.value.layout.kind === 'movie') checkedPages.push(check.value.layout);
        }
        const availableByPage = new Map(checkedPages.map((checked) => [
          checked.page,
          new Set(checked.rows.flatMap(({ seats }) => seats.filter((seat) => seat.available).map(({ id }) => id))),
        ]));
        const pageCount = result.pageCount;
        setSelectedSeats((current) => current.filter((seat) =>
          seat.page <= pageCount && (availableByPage.get(seat.page)?.has(seat.id) ?? true),
        ));
      } else {
        const availableSections = result.sections.filter((item) => item.seatsAvailable > 0);
        const defaultSection = availableSections.find((item) => item.id === 'floor') ?? availableSections[0];
        setSectionId((current) => current ?? defaultSection?.id);
      }
      setAvailability({ layout: result, page: result.kind === 'movie' ? result.page : 1, loading: false, error: '' });
    } catch (failure) {
      if (!controller.signal.aborted) {
        setAvailability((current) => ({ ...current, loading: false, error: onLoadError(failure) }));
      }
    }
  }, [event.id, onLoadError, token]);

  useEffect(() => {
    void loadLayout(1);
    return () => currentRequest.current?.abort();
  }, [loadLayout]);

  function selectSection(next: LiveSection) {
    setSectionId(next.id);
    setQuantity((current) => Math.min(current, next.seatsAvailable));
    setError('');
  }

  function selectSeat(seat: MovieSeat) {
    if (layout?.kind !== 'movie') return;
    const page = layout.page;
    setSelectedSeats((current) => current.some(({ id }) => id === seat.id)
      ? current.filter(({ id }) => id !== seat.id)
      : [...current, { ...seat, page }]);
    setError('');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canBook || !layout) return;
    const input: BookingInput | undefined = layout.kind === 'movie'
      ? { tickets, seatIds: selectedSeats.map(({ id }) => id) }
      : section && { tickets, sectionId: section.id };
    if (!input) return;

    setBusy(true);
    setError('');
    try {
      await onConfirm(event, input);
    } catch (failure) {
      setError(errorText(failure));
      if (failure instanceof ApiError && (failure.status === 409 || failure.status === 400)) {
        await loadLayout(availability.page, selectedSeats.map(({ page }) => page));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Choose tickets" onClose={onClose} busy={busy} className="booking-dialog">
      <div className="dialog-event checkout-event">
        <img src={eventImage(event)} alt="" />
        <div>
          <strong>{event.name}</strong>
          <div className="checkout-meta">
            <p><CalendarDays size={15} aria-hidden="true" /><time dateTime={event.dateTime}>{eventDate(event.dateTime)}</time></p>
            <p><MapPin size={15} aria-hidden="true" /> {event.venue}</p>
            {event.runtimeMinutes && <p><Clock size={15} aria-hidden="true" /> {movieRuntime(event.runtimeMinutes)}</p>}
          </div>
        </div>
      </div>
      {event.description && <p className="dialog-intro book-description">{event.description}</p>}
      <form className="form-stack checkout-form" onSubmit={submit}>
        <div className="checkout-picker-content" aria-busy={availability.loading}>
          {availability.error ? (
            <div className="checkout-layout-error">
              <p className="form-error" role="alert">{availability.error}</p>
              <button
                type="button" className="button button-outline"
                onClick={() => void loadLayout(availability.page, selectedSeats.map(({ page }) => page))}
              >
                Retry seat layout
              </button>
            </div>
          ) : layout?.kind === 'live' ? (
            <LiveSectionMap sections={layout.sections} selected={sectionId} disabled={locked} onSelect={selectSection} />
          ) : layout?.kind === 'movie' ? (
            <MovieSeatMap
              layout={layout}
              selected={selectedSeats}
              disabled={locked}
              onSelect={selectSeat}
              onPage={(page) => void loadLayout(page)}
              onClear={() => { setSelectedSeats([]); setError(''); }}
            />
          ) : null}
          {availability.loading && <p className="checkout-loading" role="status">Loading seating availability…</p>}
        </div>
        <div className="checkout-footer">
          {layout?.kind === 'live' && (
            <div className="quantity-row">
              <div>
                <strong>Tickets</strong>
                <p>{started ? 'This event has started' : maximum ? `${remaining(maximum)} available in ${section?.name}` : 'Choose a section with available tickets'}</p>
              </div>
              <div className="stepper">
                <button
                  type="button" className="icon-button" aria-label="Decrease quantity"
                  onClick={() => setQuantity(tickets - 1)} disabled={!canBook || tickets <= 1}
                >
                  <Minus size={17} aria-hidden="true" />
                </button>
                <input
                  type="number" aria-label="Ticket quantity" min={1} max={Math.max(maximum, 1)} step={1}
                  value={tickets} disabled={!canBook}
                  onChange={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    if (Number.isSafeInteger(value)) setQuantity(Math.min(Math.max(value, 1), maximum));
                  }}
                />
                <button
                  type="button" className="icon-button" aria-label="Increase quantity"
                  onClick={() => setQuantity(tickets + 1)} disabled={!canBook || tickets >= maximum}
                >
                  <Plus size={17} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          {started && layout?.kind === 'movie' && <p className="form-error" role="alert">This screening has started.</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="checkout-payment">
            <div className="total-row">
              <div><strong>Total</strong><p>{tickets} × {money(ticketPrice)}</p></div>
              <output aria-label="Booking total">{money(bookingTotal(ticketPrice, tickets))}</output>
            </div>
            <button className="button button-lime" disabled={!canBook}>
              {busy ? 'Confirming…' : 'Confirm booking'} <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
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
        {booking.selection && <p className="ticket-selection">{bookingSelectionText(booking)}</p>}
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
  const [kind, setKind] = useState<EventKind>(event?.kind ?? defaultKind);
  const movie = kind === 'movie';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const read = (field: string) => String(form.get(field) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      await onSave({
        kind,
        runtimeMinutes: movie ? (read('runtimeMinutes') ? Number(read('runtimeMinutes')) : null) : undefined,
        titleCode: movie ? (read('titleCode') || null) : undefined,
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
          <label className="field editor-listing-type">Listing type
            <select name="kind" value={kind} onChange={(e) => setKind(e.currentTarget.value as EventKind)} disabled={busy}>
              {catalogKinds.map((catalogKind) => <option key={catalogKind} value={catalogKind}>{catalogModes[catalogKind].inputLabel}</option>)}
            </select>
          </label>
          <label className="field">{movie ? 'Movie title' : 'Event name'} <input name="name" required maxLength={120} defaultValue={event?.name} disabled={busy} /></label>
          <label className="field">{movie ? 'Screening code' : 'Event code'} <input name="eventCode" required maxLength={40} defaultValue={event?.eventCode} disabled={busy} /></label>
          <label className="field">{movie ? 'Cinema' : 'Venue'} <input name="venue" required maxLength={160} defaultValue={event?.venue} disabled={busy} /></label>
          <label className="field">{movie ? 'Genre' : 'Category'}
            <input name="category" list="event-category-options" required maxLength={60} defaultValue={event?.category} disabled={busy} />
          </label>
          <datalist id="event-category-options">
            {catalogModes[kind].categories.map(({ value }) => <option key={value} value={categoryLabel(value)} />)}
          </datalist>
          <label className="field">{movie ? 'Showtime' : 'Event date and time'}
            <input name="dateTime" type="datetime-local" required defaultValue={event && localInputDate(event.dateTime)} disabled={busy} />
          </label>
          <label className="field">Ticket price (USD)
            <input name="ticketPrice" type="number" min="0" step="0.01" required defaultValue={event?.ticketPrice} disabled={busy} />
          </label>
          <label className="field">Seats available
            <input name="seatsAvailable" type="number" min="0" step="1" required defaultValue={event?.seatsAvailable} disabled={busy} />
          </label>
          {movie && (
            <>
              <label className="field">Runtime (minutes)
                <input name="runtimeMinutes" type="number" min="1" max="600" step="1" defaultValue={event?.runtimeMinutes} disabled={busy} />
              </label>
              <div className="field editor-title-code">
                <label htmlFor="movie-title-code">Title code</label>
                <input id="movie-title-code" name="titleCode" maxLength={40} defaultValue={event?.titleCode} disabled={busy} aria-describedby="title-code-help" />
                <small id="title-code-help">Use the same code for screenings of this film.</small>
              </div>
            </>
          )}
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
