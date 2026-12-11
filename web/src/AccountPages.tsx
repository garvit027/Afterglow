import { useState } from 'react';
import {
  ArrowRight, CalendarDays, CalendarPlus, CircleAlert, Download, Film, History, LayoutList, LockKeyhole,
  MapPin, Pencil, Plus, Search, Ticket, Trash2,
} from 'lucide-react';
import type { Booking, EventKind, TicketEvent } from './api';
import { bookingDate, bookingReference, bookingSelectionText, downloadCalendar, downloadReservation, eventDate, eventImage, money, paymentMethodLabel, remaining, testPaymentAmount } from './format';
import './booking-history.css';
import './admin.css';

function LoadingState() {
  return <div className="list-loading" role="status">Loading…</div>;
}

function ListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><CircleAlert size={24} aria-hidden="true" /></span>
      <h2>We couldn’t load this page</h2>
      <p role="alert">{message}</p>
      <button className="button button-dark" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function AccessRequired({ admin, onSignIn }: { admin?: boolean; onSignIn: () => void }) {
  return (
    <div className="subpage">
      <div className="empty-state">
        <span className="empty-icon"><LockKeyhole size={24} aria-hidden="true" /></span>
        <h1>{admin ? 'Admin access required' : 'Sign in to view your bookings'}</h1>
        <p>{admin ? 'An admin account is required to manage events.' : 'Your upcoming tickets and booking history will appear here.'}</p>
        <button className="button button-dark" onClick={onSignIn}>Sign in</button>
      </div>
    </div>
  );
}

interface BookingsPageProps {
  bookings: Booking[];
  now: number;
  loading: boolean;
  error: string;
  onExplore: () => void;
  onRetry: () => void;
  onCancel: (booking: Booking) => void;
}

const bookingFilters = [
  { value: 'all', label: 'All bookings' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;

function bookingGroup(booking: Booking, now: number) {
  if (booking.status === 'cancelled') return 'cancelled';
  return Date.parse(booking.event.dateTime) > now ? 'upcoming' : 'past';
}

export function BookingsPage({
  bookings, now, loading, error, onExplore, onRetry, onCancel,
}: BookingsPageProps) {
  const [filter, setFilter] = useState<(typeof bookingFilters)[number]['value']>('all');
  const visible = filter === 'all' ? bookings : bookings.filter((booking) => bookingGroup(booking, now) === filter);
  const ordered = filter === 'upcoming'
    ? [...visible].sort((a, b) => Date.parse(a.event.dateTime) - Date.parse(b.event.dateTime))
    : visible;

  return (
    <section className="subpage" aria-labelledby="bookings-title">
      <header className="subpage-header">
        <div className="eyebrow"><span /> Your tickets</div>
        <h1 id="bookings-title">My bookings</h1>
        <p>Find your tickets and manage upcoming plans.</p>
      </header>
      {!error && (bookings.length > 0 || filter !== 'all') && (
        <div className="booking-filter-bar">
          <div className="booking-filter-options" role="group" aria-label="Filter bookings">
            {bookingFilters.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
            ))}
          </div>
          <p role="status">{loading ? 'Updating bookings…' : `${visible.length} ${visible.length === 1 ? 'booking' : 'bookings'}`}</p>
        </div>
      )}
      {error ? <ListError message={error} onRetry={onRetry} /> : loading ? <LoadingState /> : bookings.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><Ticket size={24} aria-hidden="true" /></span>
          <h2>Your next night is waiting</h2>
          <p>You haven’t booked any tickets yet.</p>
          <button className="button button-dark" onClick={onExplore}>Explore events <ArrowRight size={17} aria-hidden="true" /></button>
        </div>
      ) : ordered.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><History size={24} aria-hidden="true" /></span>
          <h2>No {filter} bookings</h2>
          <button className="button button-outline" onClick={() => setFilter('all')}>Show all bookings</button>
        </div>
      ) : (
        <div className="booking-list">
          {ordered.map((booking) => {
            const { event } = booking;
            const canCancel = bookingGroup(booking, now) === 'upcoming';
            return (
              <article className="booking-card" key={booking.id}>
                <div className="booking-art"><img src={eventImage(event)} alt="" loading="lazy" /></div>
                <div className="booking-body">
                  <div className="booking-card-heading">
                    <h2>{event.name}</h2>
                    <span className={`booking-status ${booking.status}`}>{booking.status}</span>
                    {bookingGroup(booking, now) === 'past' && <span className="booking-status booking-past">Past event</span>}
                    {event.kind === 'movie' && <span className="booking-listing-type"><Film size={13} aria-hidden="true" /> Movie screening</span>}
                  </div>
                  <div className="booking-meta">
                    <span><CalendarDays size={16} aria-hidden="true" /> <time dateTime={event.dateTime}>{eventDate(event.dateTime)}</time></span>
                    <span><MapPin size={16} aria-hidden="true" /> {event.venue}</span>
                    <span><Ticket size={16} aria-hidden="true" /> {remaining(booking.tickets)}</span>
                  </div>
                  {booking.selection && <p className="booking-allocation">{bookingSelectionText(booking)}</p>}
                  {booking.payment && (
                    <p className="booking-test-payment">
                      Test payment {testPaymentAmount(booking.payment.amountMinor)} · {paymentMethodLabel(booking.payment.method)}
                    </p>
                  )}
                  <p className="booking-reference">
                    <History size={15} aria-hidden="true" /> Booked {bookingDate(booking.bookedAt)}
                    <span aria-hidden="true">·</span>
                    <span className="booking-ref-id">Ref {bookingReference(booking.id)}</span>
                  </p>
                  {event.isDeleted && <p className="booking-reference">The organiser removed this event.</p>}
                </div>
                <div className="booking-side">
                  <div className="booking-price"><span>Booking total</span><strong>{money(booking.totalPrice)}</strong></div>
                  <div className="booking-actions">
                      <button className="button button-outline booking-calendar" onClick={() => downloadReservation(booking)}>
                        <Download size={16} aria-hidden="true" /> Download reservation
                      </button>
                      {canCancel && !event.isDeleted && (
                        <button className="button button-outline booking-calendar" onClick={() => downloadCalendar(booking)}>
                          <CalendarPlus size={16} aria-hidden="true" /> Add to calendar
                        </button>
                      )}
                      {canCancel && <button className="text-button cancel-button" onClick={() => onCancel(booking)}>Cancel booking</button>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface ManagePageProps {
  events: TicketEvent[];
  now: number;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onCreate: () => void;
  onEdit: (event: TicketEvent) => void;
  onAddSeats: (event: TicketEvent) => void;
  onDelete: (event: TicketEvent) => void;
}

const statusLabels = {
  'on-sale': 'On sale',
  'sold-out': 'Sold out',
  started: 'Started',
};
type ListingStatus = keyof typeof statusLabels;

export function ManagePage({
  events, now, loading, error, onRetry, onCreate, onEdit, onAddSeats, onDelete,
}: ManagePageProps) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<EventKind | ''>('');
  const [status, setStatus] = useState<ListingStatus | ''>('');
  const query = search.trim().toLowerCase();
  const hasFilters = Boolean(query || kind || status);
  const listings = events.map((event) => {
    const listingStatus: ListingStatus = Date.parse(event.dateTime) <= now
      ? 'started'
      : event.seatsAvailable > 0 ? 'on-sale' : 'sold-out';
    return { event, listingStatus };
  });
  const upcoming = listings.filter(({ listingStatus }) => listingStatus !== 'started');
  const availableSeats = upcoming.reduce((total, { event }) => total + event.seatsAvailable, 0);
  const soldOut = upcoming.filter(({ listingStatus }) => listingStatus === 'sold-out').length;
  const matches = listings.filter(({ event, listingStatus }) =>
    (!kind || event.kind === kind) && (!status || listingStatus === status) &&
    [event.name, event.eventCode, event.venue].some((value) => value.toLowerCase().includes(query)),
  );

  function clearFilters() {
    setSearch('');
    setKind('');
    setStatus('');
  }

  return (
    <section className="subpage admin-workspace" aria-labelledby="manage-title">
      <header className="subpage-header manage-header">
        <div>
          <div className="eyebrow"><span /> Admin</div>
          <h1 id="manage-title">Manage events</h1>
          <p>View live events and screenings, update listings, and manage available seats.</p>
        </div>
        <button className="button button-lime" onClick={onCreate}><Plus size={19} aria-hidden="true" /> Create event</button>
      </header>
      {error ? <ListError message={error} onRetry={onRetry} /> : loading ? <LoadingState /> : events.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><LayoutList size={24} aria-hidden="true" /></span>
          <h2>No events yet</h2><p>Create an event to add it to the lineup.</p>
        </div>
      ) : (
        <>
          <dl className="admin-summary" aria-label="Upcoming inventory summary">
            <div>
              <dt><CalendarDays size={17} aria-hidden="true" /> Upcoming listings</dt>
              <dd>{upcoming.length.toLocaleString('en-US')}</dd>
            </div>
            <div>
              <dt><Ticket size={17} aria-hidden="true" /> Available seats</dt>
              <dd>{availableSeats.toLocaleString('en-US')}</dd>
            </div>
            <div>
              <dt><CircleAlert size={17} aria-hidden="true" /> Sold-out listings</dt>
              <dd>{soldOut.toLocaleString('en-US')}</dd>
            </div>
          </dl>
          <section className="admin-list" aria-labelledby="admin-inventory-title">
            <div className="admin-list-title">
              <h2 id="admin-inventory-title">Event inventory</h2>
              <span role="status">{matches.length} of {events.length} listings</span>
            </div>
            <form className="admin-filters" role="search" aria-label="Filter event inventory" onSubmit={(event) => event.preventDefault()}>
              <label className="field admin-search-field">
                Search listings
                <span className="admin-search">
                  <Search size={17} aria-hidden="true" />
                  <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Name, venue, or code" />
                </span>
              </label>
              <label className="field">
                Listing type
                <select value={kind} onChange={(event) => setKind(event.currentTarget.value as EventKind | '')}>
                  <option value="">All types</option>
                  <option value="live">Live events</option>
                  <option value="movie">Movie screenings</option>
                </select>
              </label>
              <label className="field">
                Status
                <select value={status} onChange={(event) => setStatus(event.currentTarget.value as ListingStatus | '')}>
                  <option value="">All statuses</option>
                  {Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              <button className="text-button admin-clear-filters" type="button" onClick={clearFilters} disabled={!hasFilters}>Clear filters</button>
            </form>
            {matches.length === 0 ? (
              <div className="admin-empty-results">
                <Search size={24} aria-hidden="true" />
                <h3>No matching listings</h3>
                <p>Change the search or filters to see more results.</p>
              </div>
            ) : (
              <ul aria-label="Event listings">
                {matches.map(({ event, listingStatus }) => (
                  <li className="admin-row" key={event.id}>
                    <img src={eventImage(event)} alt="" loading="lazy" />
                    <div className="admin-event-name">
                      <div className="admin-listing-labels">
                        <span className="admin-kind">{event.kind === 'movie' ? 'Movie screening' : 'Live event'}</span>
                        <span className={`admin-status admin-status-${listingStatus}`}>{statusLabels[listingStatus]}</span>
                      </div>
                      <h3>{event.name}</h3>
                      <p className="admin-listing-meta">
                        <time dateTime={event.dateTime}>{eventDate(event.dateTime)}</time>
                        <span>{event.venue}</span>
                        <span>{event.eventCode}</span>
                      </p>
                    </div>
                    <div className="admin-inventory">
                      <div><strong>{event.seatsAvailable.toLocaleString('en-US')}</strong><span> available</span></div>
                      <span>{money(event.ticketPrice)} {event.kind === 'movie' ? 'per ticket' : 'base price'}</span>
                    </div>
                    <div className="admin-actions">
                      <button className="button button-outline" onClick={() => onEdit(event)} aria-label={`Edit ${event.name}`}>
                        <Pencil size={15} aria-hidden="true" /> Edit
                      </button>
                      <button className="button button-outline" onClick={() => onAddSeats(event)} aria-label={`Add seats to ${event.name}`}>
                        <Plus size={16} aria-hidden="true" /> Add seats
                      </button>
                      <button className="icon-button button-delete" onClick={() => onDelete(event)} aria-label={`Remove ${event.name}`} title="Remove listing">
                        <Trash2 size={17} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
