import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Asterisk, LayoutDashboard, LogOut, Ticket, UserRound, X } from 'lucide-react';
import { AccessRequired, BookingsPage, ManagePage } from './AccountPages';
import { api, ApiError, emptyFilters } from './api';
import type { AuthProvider, Booking, EventInput, EventKind, Filters, PaymentHold, Session, TicketEvent } from './api';
import { Catalog, Hero } from './Catalog';
import { catalogKinds, catalogModes, defaultKind, kindForView } from './catalogModes';
import { AuthDialog, BookDialog, ConfirmationDialog, ConfirmDialog, EventEditor, SeatsDialog } from './Dialogs';
import { localInputDate, remaining } from './format';
import { MovieRadar } from './MovieRadar';
import { filterPreview } from './preview';
import { activePaymentHold, forgetPaymentHold } from './paymentSession';
import { oauthCallback, oauthErrorMessage, readView, storeSignInIntent, takeSignInIntent } from './oauth';
import type { SignInIntent, View } from './oauth';

type Modal =
  | { type: 'auth'; mode: 'signin' | 'register'; eventCode?: string; eventName?: string; initialError?: string }
  | { type: 'book'; event: TicketEvent; hold?: PaymentHold }
  | { type: 'confirmed' | 'cancel'; booking: Booking }
  | { type: 'edit'; event?: TicketEvent }
  | { type: 'seats' | 'delete'; event: TicketEvent };

const sessionKey = 'afterglow.session';

function readSession(): Session | null {
  try {
    const session = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null') as Session | null;
    return session?.token && session.user?.id ? session : null;
  } catch {
    return null;
  }
}

function useCollection<T>(
  active: boolean,
  load: (signal: AbortSignal) => Promise<T[]>,
  onError: (failure: unknown) => string,
) {
  const [state, setState] = useState({ items: [] as T[], loading: true, error: '' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ items: [], loading: active, error: '' });
    if (active) {
      void load(controller.signal)
        .then((items) => {
          if (!controller.signal.aborted) setState({ items, loading: false, error: '' });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setState({ items: [], loading: false, error: onError(error) });
        });
    }
    return () => controller.abort();
  }, [active, load, onError, version]);

  return { ...state, reload: () => setVersion((value) => value + 1) };
}

function Logo() {
  return (
    <span className="wordmark"><span className="logo-emblem"><Asterisk size={26} strokeWidth={2.7} aria-hidden="true" /></span>afterglow<span className="wordmark-period">.</span></span>
  );
}

export function App() {
  const [session, setSession] = useState(readSession);
  const [view, setView] = useState(readView);
  const [filtersByKind, setFilters] = useState<Record<EventKind, Filters>>({ live: emptyFilters, movie: emptyFilters });
  const [oauthReturn, setOAuthReturn] = useState(oauthCallback);
  const [finishingOAuth, setFinishingOAuth] = useState(() => Boolean(oauthCallback()));
  const handledReturn = useRef(false);
  const [searchReset, setSearchReset] = useState(0);
  const [modal, setModal] = useState<Modal | null>(null);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now);
  const main = useRef<HTMLElement>(null);
  const token = session?.token;
  const userId = session?.user.id;
  const admin = session?.user.role === 'admin';
  const kind = kindForView(view);
  const filters = filtersByKind[kind ?? defaultKind];

  useEffect(() => {
    function handleHashChange() {
      const callback = oauthCallback();
      if (callback) {
        handledReturn.current = false;
        setOAuthReturn(callback);
      } else {
        setView(readView());
      }
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', handleHashChange);
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
      else sessionStorage.removeItem(sessionKey);
    } catch {
      // The in-page session can continue when browser storage is unavailable.
    }
  }, [session]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleError = useCallback((failure: unknown) => {
    if (failure instanceof ApiError && failure.status === 401) {
      setSession(null);
      setModal(null);
      setNotice('Your session expired. Sign in to continue.');
    }
    return failure instanceof Error ? failure.message : 'Please try again.';
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void api.getSession(token, controller.signal)
      .then(({ user }) => {
        setSession((current) => current?.token === token ? { token, user } : current);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted && failure instanceof ApiError && failure.status === 401) handleError(failure);
      });
    return () => controller.abort();
  }, [token, handleError]);

  useEffect(() => {
    if (!token || !userId) return;
    const id = activePaymentHold(userId);
    if (!id) return;
    const controller = new AbortController();
    void api.getPaymentHold(token, id, controller.signal).then(({ hold, booking }) => {
      if (controller.signal.aborted) return;
      if (hold.status !== 'held') forgetPaymentHold(userId, id);
      if (booking) setModal((current) => current ?? { type: 'confirmed', booking });
      else if (hold.status === 'held') setModal((current) => current ?? { type: 'book', event: hold.event, hold });
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 404) forgetPaymentHold(userId, id);
      else if (failure instanceof ApiError && failure.status === 401) handleError(failure);
    });
    return () => controller.abort();
  }, [token, userId, handleError]);

  const activeFilters = view === 'manage' ? emptyFilters : filters;
  const loadEvents = useCallback(
    async (signal: AbortSignal) => (await api.getEvents(token!, activeFilters, {
      signal, includePast: view === 'manage', kind,
    })).events,
    [token, activeFilters, view, kind],
  );
  const loadBookings = useCallback(
    async (signal: AbortSignal) => (await api.getBookings(token!, signal)).bookings,
    [token],
  );
  const events = useCollection(Boolean(token && (kind || (view === 'manage' && admin))), loadEvents, handleError);
  const bookings = useCollection(Boolean(token && view === 'bookings'), loadBookings, handleError);
  const displayedEvents = kind
    ? session
      ? events.items.filter((event) => (event.kind ?? defaultKind) === kind)
      : filterPreview(kind, filters)
    : [];
  const availableSpotlights = displayedEvents.filter((event) => event.seatsAvailable > 0 && Date.parse(event.dateTime) > now);
  const spotlight = kind
    ? availableSpotlights.find((event) => event.imageKey === catalogModes[kind].spotlightKey) ?? availableSpotlights[0]
    : undefined;

  const navigate = useCallback((next: View) => {
    if (readView() !== next) window.location.hash = next;
    setView(next);
    window.scrollTo(0, 0);
  }, []);

  function scrollToCatalog() {
    if (!kind) {
      navigate(catalogModes[defaultKind].view);
      return;
    }
    const heading = document.getElementById('events-title');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }

  function signOut() {
    setSession(null);
    setModal(null);
    setNotice('You’re signed out.');
    navigate('discover');
  }

  function closeModal() {
    setModal(null);
  }

  async function openBooking(event: TicketEvent) {
    setNow(Date.now());
    if (event.seatsAvailable <= 0 || Date.parse(event.dateTime) <= Date.now()) return;
    if (!session) {
      setModal({ type: 'auth', mode: 'signin', eventCode: event.eventCode, eventName: event.name });
      return;
    }

    const id = activePaymentHold(session.user.id);
    if (id) {
      try {
        const { hold, booking } = await api.getPaymentHold(session.token, id);
        if (hold.status !== 'held') forgetPaymentHold(session.user.id, id);
        if (booking || hold.status === 'held') {
          setModal((current) => current ?? (booking
            ? { type: 'confirmed', booking }
            : { type: 'book', event: hold.event, hold }));
          return;
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404) forgetPaymentHold(session.user.id, id);
        else {
          setNotice(handleError(failure));
          return;
        }
      }
    }
    setModal((current) => current ?? { type: 'book', event });
  }

  const authenticate = useCallback(async (next: Session, intent: SignInIntent) => {
    setSession(next);
    setNotice('');
    if (!intent.eventCode) {
      if (next.user.role === 'user' && intent.view === 'manage') navigate('discover');
      setModal(null);
      return;
    }

    try {
      const result = await api.getEvents(next.token, emptyFilters, { kind: kindForView(intent.view) });
      const event = result.events.find((item) => item.eventCode === intent.eventCode);
      if (event && event.seatsAvailable > 0 && Date.parse(event.dateTime) > Date.now()) {
        setModal({ type: 'book', event });
        return;
      }
      setNotice('That listing is no longer available to book.');
    } catch (failure) {
      setNotice(handleError(failure));
    }
    setModal(null);
  }, [handleError, navigate]);

  useEffect(() => {
    if (!oauthReturn || handledReturn.current) return;
    handledReturn.current = true;
    const intent = takeSignInIntent();
    window.history.replaceState(window.history.state, '', `#${intent.view}`);
    setView(intent.view);
    setFinishingOAuth(true);

    const fail = (error: string | null) => {
      setModal({ type: 'auth', mode: 'signin', eventCode: intent.eventCode, eventName: intent.eventName, initialError: oauthErrorMessage(error) });
    };

    if (oauthReturn.error !== null) {
      fail(oauthReturn.error);
      setFinishingOAuth(false);
      return;
    }
    void api.exchangeOAuth()
      .then((next) => authenticate(next, intent))
      .catch(() => fail(null))
      .finally(() => setFinishingOAuth(false));
  }, [authenticate, oauthReturn]);

  function beginOAuth(provider: AuthProvider, eventCode?: string, eventName?: string) {
    storeSignInIntent({ view, eventCode, eventName });
    window.location.assign(api.oauthUrl(provider.id));
  }

  function search(next: Filters) {
    if (!kind) return;
    setFilters((current) => ({ ...current, [kind]: next }));
    if (next === emptyFilters) setSearchReset((value) => value + 1);
  }

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (failure) {
      handleError(failure);
      throw failure;
    }
  }

  function bookingConfirmed(booking: Booking) {
    events.reload();
    setModal({ type: 'confirmed', booking });
  }

  function cancel(booking: Booking) {
    return run(async () => {
      await api.cancel(token!, booking.id);
      bookings.reload();
      closeModal();
      setNotice('Booking cancelled. The tickets have been returned.');
    });
  }

  function saveEvent(input: EventInput, event?: TicketEvent) {
    return run(async () => {
      const changes = event
        ? Object.fromEntries(Object.entries(input).filter(([field, value]) => {
          if (field === 'dateTime') return localInputDate(input.dateTime) !== localInputDate(event.dateTime);
          return (event[field as keyof EventInput] ?? '') !== (value ?? '');
        }))
        : input;
      if (Object.keys(changes).length === 0) {
        closeModal();
        setNotice('No event changes to save.');
        return;
      }
      await api.saveEvent(token!, changes, event?.id);
      events.reload();
      closeModal();
      setNotice(event ? 'Event updated.' : 'Event created.');
    });
  }

  function addSeats(event: TicketEvent, seats: number) {
    return run(async () => {
      await api.addSeats(token!, event.id, seats);
      events.reload();
      closeModal();
      setNotice(`${seats} ${seats === 1 ? 'seat' : 'seats'} added.`);
    });
  }

  function deleteEvent(event: TicketEvent) {
    return run(async () => {
      await api.deleteEvent(token!, event.id);
      events.reload();
      closeModal();
      setNotice('Event deleted.');
    });
  }

  return (
    <>
      <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
      <header className="site-header">
        <div className="site-header-inner page-width">
          <a className="logo-link" href="#discover" aria-label="Afterglow home"><Logo /></a>
          <nav className="main-nav" aria-label="Main navigation">
            {catalogKinds.map((catalogKind) => {
              const mode = catalogModes[catalogKind];
              return (
                <a key={catalogKind} href={`#${mode.view}`} aria-current={view === mode.view ? 'page' : undefined}>
                  <mode.Icon size={17} aria-hidden="true" /> {mode.label}
                </a>
              );
            })}
            <a href="#bookings" aria-current={view === 'bookings' ? 'page' : undefined}><Ticket size={17} aria-hidden="true" /> My Bookings</a>
            {admin && <a href="#manage" aria-current={view === 'manage' ? 'page' : undefined}><LayoutDashboard size={17} aria-hidden="true" /> Manage events</a>}
          </nav>
          <div className="account-actions">
            {session ? (
              <>
                <div className="account-name" title={session.user.name}><UserRound size={17} aria-hidden="true" /><span>{session.user.name}</span></div>
                <button key="account-sign-out" className="icon-button sign-out" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={17} aria-hidden="true" /></button>
              </>
            ) : (
              <>
                <button className="text-button header-signin" onClick={() => setModal({ type: 'auth', mode: 'signin' })}>Sign in</button>
                <button className="button button-dark header-register" onClick={() => setModal({ type: 'auth', mode: 'register' })}>
                  Create account <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main ref={main} className="page-width site-main" id="main-content" tabIndex={-1}>
        {kind ? (
          <>
            <Hero kind={kind} spotlight={spotlight} onExplore={scrollToCatalog} onBook={openBooking} />
            {kind === 'movie' && <MovieRadar />}
            <Catalog
              key={kind}
              kind={kind}
              events={displayedEvents}
              filters={filters}
              now={now}
              preview={!session}
              loading={Boolean(session && events.loading)}
              error={session ? events.error : ''}
              searchReset={searchReset}
              onSearch={search}
              onRetry={events.reload}
              onBook={openBooking}
              onSignIn={() => setModal({ type: 'auth', mode: 'signin' })}
            />
          </>
        ) : view === 'bookings' ? (
          session ? (
            <BookingsPage
              bookings={bookings.items} now={now} loading={bookings.loading} error={bookings.error}
              onRetry={bookings.reload} onExplore={scrollToCatalog} onCancel={(booking) => setModal({ type: 'cancel', booking })}
            />
          ) : <AccessRequired onSignIn={() => setModal({ type: 'auth', mode: 'signin' })} />
        ) : admin ? (
          <ManagePage
            events={events.items} now={now} loading={events.loading} error={events.error} onRetry={events.reload}
            onCreate={() => setModal({ type: 'edit' })}
            onEdit={(event) => setModal({ type: 'edit', event })}
            onAddSeats={(event) => setModal({ type: 'seats', event })}
            onDelete={(event) => setModal({ type: 'delete', event })}
          />
        ) : (
          <AccessRequired
            admin
            onSignIn={() => {
              setSession(null);
              setModal({ type: 'auth', mode: 'signin' });
            }}
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner page-width">
          <a className="logo-link" href="#discover" aria-label="Afterglow home"><Logo /></a>
          <a href="#bookings">My Bookings <ArrowUpRight size={15} aria-hidden="true" /></a>
        </div>
      </footer>

      {finishingOAuth && <div className="notice" role="status">Finishing Google sign-in…</div>}

      {notice && !finishingOAuth && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={16} aria-hidden="true" /></button>
        </div>
      )}

      {modal?.type === 'auth' && (
        <AuthDialog
          initialMode={modal.mode}
          initialError={modal.initialError}
          bookingName={modal.eventName}
          onAuthenticated={(next) => authenticate(next, { view, eventCode: modal.eventCode })}
          onOAuth={(provider) => beginOAuth(provider, modal.eventCode, modal.eventName)}
          onClose={closeModal}
        />
      )}
      {modal?.type === 'book' && token && userId && (
        <BookDialog
          key={modal.event.id}
          event={modal.event}
          now={now}
          token={token}
          userId={userId}
          initialHold={modal.hold}
          onBooked={bookingConfirmed}
          onInventoryChange={events.reload}
          onLoadError={handleError}
          onClose={closeModal}
        />
      )}
      {modal?.type === 'confirmed' && (
        <ConfirmationDialog booking={modal.booking} onClose={closeModal} onView={() => { closeModal(); navigate('bookings'); }} />
      )}
      {modal?.type === 'cancel' && (
        <ConfirmDialog
          title="Cancel booking?"
          description={`Cancelling releases your ${remaining(modal.booking.tickets)} for ${modal.booking.event.name}. Your reservation will stay in My Bookings as cancelled.`}
          label="Yes, cancel booking" onClose={closeModal} onConfirm={() => cancel(modal.booking)}
        />
      )}
      {modal?.type === 'edit' && <EventEditor event={modal.event} onSave={(input) => saveEvent(input, modal.event)} onClose={closeModal} />}
      {modal?.type === 'seats' && <SeatsDialog event={modal.event} onSave={(seats) => addSeats(modal.event, seats)} onClose={closeModal} />}
      {modal?.type === 'delete' && (
        <ConfirmDialog
          title="Remove event?"
          description={`${modal.event.name} will be removed from discovery and stop accepting new bookings. Existing bookings stay in customers’ histories and can be cancelled before the event starts.`}
          label="Remove event" onClose={closeModal} onConfirm={() => deleteEvent(modal.event)}
        />
      )}
    </>
  );
}
