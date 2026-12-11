import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, Ref, RefObject } from 'react';
import {
  ArrowRight, CalendarDays, Check, Clock, Eye, EyeOff, MapPin, Minus, Plus, Ticket, X,
} from 'lucide-react';
import { api, ApiError } from './api';
import type { AuthProvider, Booking, BookingInput, BookingLayout, CheckoutQuote, EventInput, EventKind, LiveSection, MovieSeat, PaymentConfirmation, PaymentHold, PaymentHoldResult, PaymentMethod, SectionId, Session, TicketEvent } from './api';
import { LiveSectionMap, MovieSeatMap } from './BookingMaps';
import { BookingReview } from './BookingReview';
import { holdSeconds, PaymentStep } from './PaymentStep';
import { forgetPaymentHold, rememberPaymentHold } from './paymentSession';
import { openRazorpayTestCheckout } from './razorpayCheckout';
import './checkout.css';
import { catalogKinds, catalogModes, defaultKind } from './catalogModes';
import {
  bookingReference, bookingSelectionText, bookingTotal, categoryLabel, downloadCalendar, downloadReservation, eventDate, eventImage,
  localInputDate, money, movieRuntime, remaining, testPaymentAmount,
} from './format';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

interface ModalProps {
  title: string;
  busy?: boolean;
  wide?: boolean;
  className?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  dialogRef?: RefObject<HTMLDialogElement | null>;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ title, busy, wide, className, headingRef, dialogRef, onClose, children }: ModalProps) {
  const localDialog = useRef<HTMLDialogElement>(null);
  const dialog = dialogRef ?? localDialog;
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      // React can detach the dialog before the browser restores its opener.
      queueMicrotask(() => {
        if (opener instanceof HTMLElement && opener.isConnected && !document.querySelector('dialog[open]')) {
          opener.focus({ preventScroll: true });
        }
      });
    };
  }, [dialog]);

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
        <h2 id={titleId} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h2>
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
  bookingName?: string;
  onAuthenticated: (session: Session) => Promise<void>;
  onOAuth: (provider: AuthProvider) => void;
  onClose: () => void;
}

export function AuthDialog({ initialMode, initialError, bookingName, onAuthenticated, onOAuth, onClose }: AuthDialogProps) {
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

  function changeMode(next: 'signin' | 'register') {
    setMode(next);
    setError('');
    setShowPassword(false);
  }

  return (
    <Modal title={register ? 'Create your account' : 'Welcome to Afterglow'} onClose={onClose} busy={busy}>
      <p className="dialog-intro">
        {bookingName
          ? <>Sign in or create an account to continue booking <strong>{bookingName}</strong>.</>
          : register ? 'Create an account to reserve tickets and keep them in one place.' : 'Sign in to book tickets and manage your plans.'}
      </p>
      <div className="segmented" aria-label="Account access">
        <button
          type="button"
          disabled={busy}
          aria-pressed={!register}
          onClick={() => changeMode('signin')}
        >
          Sign in
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={register}
          onClick={() => changeMode('register')}
        >
          Create account
        </button>
      </div>
      <form className="form-stack" onSubmit={handleSubmit}>
        {register && <label className="field">Name<input name="name" autoComplete="name" maxLength={100} required disabled={busy} /></label>}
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
  userId: string;
  initialHold?: PaymentHold;
  onBooked: (booking: Booking) => void;
  onInventoryChange: () => void;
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

export function BookDialog({
  event, now, token, userId, initialHold, onBooked, onInventoryChange, onLoadError, onClose,
}: BookDialogProps) {
  const [quantity, setQuantity] = useState(initialHold?.tickets ?? 1);
  const [sectionId, setSectionId] = useState<SectionId | undefined>(
    initialHold?.selection?.kind === 'live' ? initialHold.selection.sectionId : undefined,
  );
  const [selectedSeats, setSelectedSeats] = useState<ChosenSeat[]>([]);
  const [availability, setAvailability] = useState<LayoutState>({ page: 1, loading: true, error: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState<CheckoutQuote>();
  const [hold, setHold] = useState<PaymentHold | undefined>(initialHold);
  const [retryHold, setRetryHold] = useState(false);
  const [retryPayment, setRetryPayment] = useState<PaymentConfirmation>();
  const [method, setMethod] = useState<PaymentMethod>(initialHold?.method ?? 'upi');
  const heading = useRef<HTMLHeadingElement>(null);
  const checkoutDialog = useRef<HTMLDialogElement>(null);
  const step = hold ? 'payment' : quote ? 'review' : 'selection';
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
        const message = onLoadError(failure);
        setAvailability((current) => ({ ...current, loading: false, error: message }));
      }
    }
  }, [event.id, onLoadError, token]);

  useEffect(() => {
    void loadLayout(1);
    return () => currentRequest.current?.abort();
  }, [loadLayout]);

  useEffect(() => {
    const title = heading.current;
    title?.closest('dialog')?.scrollTo({ top: 0 });
    title?.focus({ preventScroll: true });
  }, [step]);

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

  function refreshAvailability() {
    return loadLayout(availability.page, selectedSeats.map(({ page }) => page));
  }

  async function prepareReview(e: FormEvent) {
    e.preventDefault();
    if (!canBook || !layout) return;
    const input: BookingInput | undefined = layout.kind === 'movie'
      ? { tickets, seatIds: selectedSeats.map(({ id }) => id) }
      : section && { tickets, sectionId: section.id };
    if (!input) return;

    setBusy(true);
    setError('');
    try {
      const result = await api.createCheckout(token, event.id, input);
      setQuote(result.quote);
      setRetryHold(false);
    } catch (failure) {
      setError(onLoadError(failure));
      if (failure instanceof ApiError && [400, 404, 409].includes(failure.status)) await refreshAvailability();
    } finally {
      setBusy(false);
    }
  }

  function applyHold(result: PaymentHoldResult) {
    const next = result.hold;
    setHold(next);
    if (next.method) setMethod(next.method);
    if (next.status === 'held') rememberPaymentHold(userId, next.id);
    else forgetPaymentHold(userId, next.id);
    if (next.id !== hold?.id || next.status !== hold.status) onInventoryChange();
    if (result.booking) onBooked(result.booking);
  }

  function requestUncertain(failure: unknown) {
    return !(failure instanceof ApiError) || failure.status === 0 ||
      failure.status >= 500 || (failure.status >= 200 && failure.status < 300);
  }

  async function startHold() {
    if (busy || !quote) return;
    setBusy(true);
    setError('');
    try {
      applyHold(await api.createPaymentHold(token, event.id, quote.id));
      setRetryHold(false);
      setRetryPayment(undefined);
    } catch (failure) {
      if (failure instanceof ApiError && [400, 404, 409].includes(failure.status)) {
        setQuote(undefined);
        setRetryHold(false);
        setError(onLoadError(failure));
        await refreshAvailability();
      } else {
        const uncertain = requestUncertain(failure);
        setRetryHold(uncertain);
        setError(uncertain ? 'We couldn’t verify this hold. Retry to check the same selection.' : onLoadError(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  async function refreshHold(id: string) {
    const result = await api.getPaymentHold(token, id);
    applyHold(result);
    if (result.hold.status !== 'held') setRetryPayment(undefined);
    return result;
  }

  async function confirm(holding: PaymentHold, input: PaymentConfirmation) {
    try {
      const result = await api.confirmPayment(token, holding.id, input);
      applyHold(result);
      if (result.hold.status === 'held') {
        setRetryPayment(input);
        setError('Payment confirmation is pending. Retry to check the same hold.');
      } else {
        setRetryPayment(undefined);
      }
    } catch (failure) {
      if (requestUncertain(failure)) {
        setRetryPayment(input);
        setError('We couldn’t verify the payment result. Retry to check the same hold safely.');
        return;
      }
      setRetryPayment(undefined);
      setError(onLoadError(failure));
      try { await refreshHold(holding.id); } catch {
        // Keep the payment error visible if status could not be refreshed.
      }
    }
  }

  async function pay(outcome: 'success' | 'failure' = 'success') {
    if (!hold || hold.status !== 'held' || busy || retryPayment || holdSeconds(hold.expiresAt) <= 0) return;
    setBusy(true);
    setError('');
    try {
      if (hold.provider === 'free') {
        await confirm(hold, { method: 'free', outcome: 'success' });
        return;
      }
      const { order } = await api.createPaymentOrder(token, hold.id, method);
      if (order.provider !== hold.provider || order.amountMinor !== hold.amountMinor || order.currency !== hold.currency || order.method !== method) {
        throw new Error('The payment order does not match the held tickets.');
      }
      setHold((current) => current?.id === hold.id ? { ...current, method: order.method } : current);
      if (order.provider === 'simulator') {
        await confirm(hold, { method: order.method, outcome });
        return;
      }

      const result = await openRazorpayTestCheckout(order, hold.expiresAt,
        () => checkoutDialog.current?.close(),
        () => {
          const dialog = checkoutDialog.current;
          if (dialog?.isConnected && !dialog.open) dialog.showModal();
          heading.current?.focus({ preventScroll: true });
        });
      if (result.type === 'success') {
        await confirm(hold, { method: order.method, ...result.proof });
      } else if (result.type === 'failed') {
        applyHold(await api.cancelPaymentHold(token, hold.id));
        setError('Razorpay Test Mode declined the payment.');
      } else if (result.type === 'expired') {
        await refreshHold(hold.id);
      } else {
        setError('Razorpay checkout was closed. You can try again before the hold expires.');
      }
    } catch (failure) {
      setError(onLoadError(failure));
      if (!(failure instanceof ApiError) || failure.status !== 401) {
        try { await refreshHold(hold.id); } catch {
          // Preserve the order or gateway error.
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function retryConfirmation() {
    if (!hold || !retryPayment || busy) return;
    setBusy(true);
    setError('');
    try {
      await confirm(hold, retryPayment);
    } finally {
      setBusy(false);
    }
  }

  async function checkStatus() {
    if (!hold || busy) return;
    setBusy(true);
    setError('');
    try {
      const { hold: current } = await refreshHold(hold.id);
      if (current.status === 'held' && retryPayment) setError('Payment confirmation is still pending. Retry to check the same hold.');
    } catch (failure) {
      setError(onLoadError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function releaseHold(closeAfter = false, returnAfter = false) {
    if (!hold || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.cancelPaymentHold(token, hold.id);
      applyHold(result);
      if (!result.booking) {
        if (closeAfter) onClose();
        else if (returnAfter) await backToSelection();
      }
    } catch (failure) {
      setError(onLoadError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function backToSelection() {
    setHold(undefined);
    setQuote(undefined);
    setError('');
    setRetryPayment(undefined);
    setRetryHold(false);
    await refreshAvailability();
  }

  function closeCheckout() {
    if (hold?.status === 'held' && !retryPayment) void releaseHold(true);
    else onClose();
  }

  const eventDetails = hold?.event ?? quote?.event ?? event;
  return (
    <Modal
      title={hold ? 'Test payment' : quote ? 'Review booking' : 'Choose tickets'}
      headingRef={heading}
      dialogRef={checkoutDialog}
      onClose={closeCheckout}
      busy={busy}
      className={hold ? 'booking-dialog booking-dialog-payment' : quote ? 'booking-dialog booking-dialog-review' : 'booking-dialog'}
    >
      <div className="dialog-event checkout-event">
        <img src={eventImage(eventDetails)} alt="" />
        <div>
          <strong>{eventDetails.name}</strong>
          <div className="checkout-meta">
            <p><CalendarDays size={15} aria-hidden="true" /><time dateTime={eventDetails.dateTime}>{eventDate(eventDetails.dateTime)}</time></p>
            <p><MapPin size={15} aria-hidden="true" /> {eventDetails.venue}</p>
            {eventDetails.runtimeMinutes && <p><Clock size={15} aria-hidden="true" /> {movieRuntime(eventDetails.runtimeMinutes)}</p>}
          </div>
        </div>
      </div>
      {hold ? (
        <PaymentStep
          key={hold.id}
          hold={hold}
          method={hold.method ?? method}
          methodLocked={Boolean(hold.method)}
          busy={busy}
          retry={Boolean(retryPayment)}
          error={error}
          onMethod={setMethod}
          onPay={(outcome) => void pay(outcome)}
          onRetry={() => void retryConfirmation()}
          onCancel={() => void releaseHold()}
          onReturn={() => void (hold.status === 'held' ? releaseHold(false, true) : backToSelection())}
          onStatus={() => void checkStatus()}
        />
      ) : quote ? (
        <BookingReview
          quote={quote}
          busy={busy}
          retry={retryHold}
          error={error}
          onEdit={() => { setQuote(undefined); setError(''); }}
          onContinue={startHold}
        />
      ) : (
        <>
          {event.description && <p className="dialog-intro book-description">{event.description}</p>}
          <form className="form-stack checkout-form" onSubmit={prepareReview}>
            {error && error !== availability.error && <p className="form-error" role="alert">{error}</p>}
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
              <div className="checkout-payment">
                <div className="total-row">
                  <div><strong>Total</strong><p>{tickets} × {money(ticketPrice)}</p></div>
                  <output aria-label="Booking total">{money(bookingTotal(ticketPrice, tickets))}</output>
                </div>
                <button className="button button-lime" disabled={!canBook}>
                  {busy ? 'Preparing review…' : 'Review booking'} <ArrowRight size={17} aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>
        </>
      )}
    </Modal>
  );
}

export function ConfirmationDialog({
  booking, onClose, onView,
}: { booking: Booking; onClose: () => void; onView: () => void }) {
  const cancelled = booking.status === 'cancelled';
  const calendarAvailable = !cancelled && !booking.event.isDeleted && Date.parse(booking.event.dateTime) > Date.now();
  return (
    <Modal title={cancelled ? 'Booking cancelled' : 'Booking confirmed'} onClose={onClose}>
      <p className="dialog-intro">
        {cancelled ? 'This reservation was cancelled. Its record is in My Bookings.'
          : booking.payment ? 'Test payment complete. Your reservation is saved in My Bookings.'
            : 'Your demo reservation is saved in My Bookings.'}
      </p>
      <div className="ticket-pass">
        <div className="ticket-pass-top">
          <span className="ticket-check">{cancelled ? <X size={20} aria-hidden="true" /> : <Check size={20} aria-hidden="true" />}</span>
          <span>{remaining(booking.tickets)} {cancelled ? 'cancelled' : 'reserved'}</span>
        </div>
        <h3>{booking.event.name}</h3>
        <p>{eventDate(booking.event.dateTime)} · {booking.event.venue}</p>
        {booking.selection && <p className="ticket-selection">{bookingSelectionText(booking)}</p>}
        {booking.payment && (
          <>
            <p className="ticket-selection">Test payment {testPaymentAmount(booking.payment.amountMinor)} · {booking.payment.method === 'upi' ? 'UPI' : 'Card'}</p>
            <p className="ticket-payment-reference">Payment ref {booking.payment.reference}</p>
          </>
        )}
        <div className="ticket-pass-stub booking-receipt-stub">
          <div><span>Booking reference</span><strong>{bookingReference(booking.id)}</strong></div>
          <div><span>Reservation total</span><strong>{money(booking.totalPrice)}</strong></div>
          <Ticket size={23} aria-hidden="true" />
        </div>
      </div>
      <div className="dialog-actions confirmation-actions reservation-actions">
        <button className="button button-outline" onClick={() => downloadReservation(booking)}>Download reservation</button>
        {calendarAvailable && <button className="button button-outline" onClick={() => downloadCalendar(booking)}>Add to calendar</button>}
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

const MAX_LISTING_SEATS = 1_000_000;
const MAX_TICKET_PRICE = 1_000_000;

function AdminListingSummary({ event }: { event: TicketEvent }) {
  return (
    <div className="admin-listing-summary">
      <img src={eventImage(event)} alt="" />
      <div>
        <strong>{event.name}</strong>
        <p>{event.eventCode} · {event.venue}</p>
        <time dateTime={event.dateTime}>{eventDate(event.dateTime)}</time>
      </div>
    </div>
  );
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
    <Modal title={event ? 'Edit event' : 'Create event'} onClose={onClose} busy={busy} wide className="admin-editor">
      {event && <AdminListingSummary event={event} />}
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
          <div className="field">
            <label htmlFor="editor-start">{movie ? 'Showtime' : 'Event date and time'}</label>
            <input id="editor-start" name="dateTime" type="datetime-local" required defaultValue={event && localInputDate(event.dateTime)} disabled={busy} aria-describedby="editor-start-help" />
            <small id="editor-start-help">Enter the time in your local time zone.</small>
          </div>
          <label className="field">Ticket price (USD)
            <input name="ticketPrice" type="number" min="0" max={MAX_TICKET_PRICE} step="0.01" required defaultValue={event?.ticketPrice} disabled={busy} />
          </label>
          <div className="field">
            <label htmlFor="editor-seats">Seats available</label>
            <input id="editor-seats" name="seatsAvailable" type="number" min="0" max={MAX_LISTING_SEATS} step="1" required defaultValue={event?.seatsAvailable} disabled={busy} aria-describedby="editor-seats-help" />
            <small id="editor-seats-help">{event ? 'Sets open inventory. Confirmed tickets stay reserved.' : 'Number of tickets available when the listing opens.'}</small>
          </div>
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
            <textarea name="description" maxLength={1500} rows={3} defaultValue={event?.description} disabled={busy} />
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
  const [additionalSeats, setAdditionalSeats] = useState('');
  const quantity = Number(additionalSeats);
  const maximum = MAX_LISTING_SEATS - event.seatsAvailable;
  const validQuantity = Number.isInteger(quantity) && quantity > 0 && quantity <= maximum;
  const invalidQuantity = Boolean(additionalSeats) && !validQuantity;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!validQuantity || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(quantity);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add seats" onClose={onClose} busy={busy} className="admin-editor">
      <AdminListingSummary event={event} />
      <form className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="admin-seats-add">Seats to add</label>
          <input
            id="admin-seats-add" name="seats" type="number" min="1" max={maximum} step="1" inputMode="numeric"
            value={additionalSeats} required disabled={busy || maximum === 0}
            onChange={(event) => { setAdditionalSeats(event.currentTarget.value); setError(''); }}
            aria-describedby="admin-seats-add-help" aria-invalid={invalidQuantity}
          />
          <small id="admin-seats-add-help" className={invalidQuantity ? 'admin-field-error' : undefined}>
            {maximum === 0
              ? 'This listing has reached the inventory limit.'
              : invalidQuantity ? `Enter a whole number from 1 to ${maximum.toLocaleString('en-US')}.` : 'Enter a positive whole number.'}
          </small>
        </div>
        <dl className="admin-availability">
          <div>
            <dt>Currently available</dt>
            <dd>{event.seatsAvailable.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>Projected availability</dt>
            <dd>
              <output htmlFor="admin-seats-add" aria-label="Projected seats available">
                {validQuantity ? (event.seatsAvailable + quantity).toLocaleString('en-US') : '—'}
              </output>
            </dd>
          </div>
        </dl>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-lime w-full" disabled={busy || !validQuantity}>{busy ? 'Adding seats…' : 'Add seats'}</button>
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
