import {
  ArrowRight, CalendarDays, CalendarPlus, CircleAlert, Film, History, LayoutList, LockKeyhole,
  MapPin, Pencil, Plus, Ticket, Trash2,
} from 'lucide-react';
import type { Booking, TicketEvent } from './api';
import { bookingDate, bookingReference, bookingSelectionText, downloadCalendar, eventDate, eventImage, money, remaining } from './format';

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

export function BookingsPage({
  bookings, now, loading, error, onExplore, onRetry, onCancel,
}: BookingsPageProps) {
  return (
    <section className="subpage" aria-labelledby="bookings-title">
      <header className="subpage-header">
        <div className="eyebrow"><span /> Your tickets</div>
        <h1 id="bookings-title">My bookings</h1>
        <p>Find your tickets and manage upcoming plans.</p>
      </header>
      {error ? <ListError message={error} onRetry={onRetry} /> : loading ? <LoadingState /> : bookings.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><Ticket size={24} aria-hidden="true" /></span>
          <h2>Your next night is waiting</h2>
          <p>You haven’t booked any tickets yet.</p>
          <button className="button button-dark" onClick={onExplore}>Explore events <ArrowRight size={17} aria-hidden="true" /></button>
        </div>
      ) : (
        <div className="booking-list">
          {bookings.map((booking) => {
            const { event } = booking;
            const canCancel = booking.status === 'confirmed' && Date.parse(event.dateTime) > now;
            return (
              <article className="booking-card" key={booking.id}>
                <div className="booking-art"><img src={eventImage(event)} alt="" loading="lazy" /></div>
                <div className="booking-body">
                  <div className="booking-card-heading">
                    <h2>{event.name}</h2>
                    <span className={`booking-status ${booking.status}`}>{booking.status}</span>
                    {event.kind === 'movie' && <span className="booking-listing-type"><Film size={13} aria-hidden="true" /> Movie screening</span>}
                  </div>
                  <div className="booking-meta">
                    <span><CalendarDays size={16} aria-hidden="true" /> {eventDate(event.dateTime)}</span>
                    <span><MapPin size={16} aria-hidden="true" /> {event.venue}</span>
                    <span><Ticket size={16} aria-hidden="true" /> {remaining(booking.tickets)}</span>
                  </div>
                  {booking.selection && <p className="booking-allocation">{bookingSelectionText(booking)}</p>}
                  <p className="booking-reference">
                    <History size={15} aria-hidden="true" /> Booked {bookingDate(booking.bookedAt)}
                    <span aria-hidden="true">·</span>
                    <span className="booking-ref-id">Ref {bookingReference(booking.id)}</span>
                  </p>
                  {event.isDeleted && <p className="booking-reference">The organiser removed this event.</p>}
                </div>
                <div className="booking-side">
                  <div className="booking-price"><span>Booking total</span><strong>{money(booking.totalPrice)}</strong></div>
                  {canCancel && (
                    <div className="booking-actions">
                      {!event.isDeleted && (
                        <button className="button button-outline booking-calendar" onClick={() => downloadCalendar(booking)}>
                          <CalendarPlus size={16} aria-hidden="true" /> Add to calendar
                        </button>
                      )}
                      <button className="text-button cancel-button" onClick={() => onCancel(booking)}>Cancel booking</button>
                    </div>
                  )}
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

export function ManagePage({
  events, now, loading, error, onRetry, onCreate, onEdit, onAddSeats, onDelete,
}: ManagePageProps) {
  return (
    <section className="subpage" aria-labelledby="manage-title">
      <header className="subpage-header manage-header">
        <div>
          <div className="eyebrow"><span /> Admin</div>
          <h1 id="manage-title">Manage events</h1>
          <p>Create events and manage ticket availability.</p>
        </div>
        <button className="button button-lime" onClick={onCreate}><Plus size={19} aria-hidden="true" /> Create event</button>
      </header>
      {error ? <ListError message={error} onRetry={onRetry} /> : loading ? <LoadingState /> : events.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon"><LayoutList size={24} aria-hidden="true" /></span>
          <h2>No events yet</h2><p>Create an event to add it to the lineup.</p>
        </div>
      ) : (
        <div className="admin-list">
          <div className="admin-list-title"><h2>Event inventory</h2><span>{events.length} total</span></div>
          <ul>
            {events.map((event) => (
              <li className="admin-row" key={event.id}>
                <img src={eventImage(event)} alt="" loading="lazy" />
                <div className="admin-event-name">
                  <h3>{event.name}</h3>
                  <span>{event.kind === 'movie' && 'Screening · '}{event.eventCode} · {eventDate(event.dateTime)}{Date.parse(event.dateTime) <= now ? ' · Past event' : ''}</span>
                </div>
                <div className="admin-inventory">
                  <strong>{event.seatsAvailable}</strong><span> seats</span>
                </div>
                <div className="admin-actions">
                  <button className="button button-outline" onClick={() => onEdit(event)} aria-label={`Edit ${event.name}`}>
                    <Pencil size={15} aria-hidden="true" /> Edit
                  </button>
                  <button className="button button-outline" onClick={() => onAddSeats(event)} aria-label={`Add seats to ${event.name}`}>
                    <Plus size={16} aria-hidden="true" /> Seats
                  </button>
                  <button className="icon-button button-delete" onClick={() => onDelete(event)} aria-label={`Delete ${event.name}`} title="Delete event">
                    <Trash2 size={17} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
