import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUpRight, AudioLines, CalendarDays, Drama, Grid2X2,
  MapPin, Mic2, Search, SlidersHorizontal, Ticket, Trophy,
} from 'lucide-react';
import { emptyFilters } from './api';
import type { Filters, TicketEvent } from './api';
import { categories, categoryLabel, eventDate, eventImage, money } from './format';

interface HeroProps {
  spotlight?: TicketEvent;
  onExplore: () => void;
  onBook: (event: TicketEvent) => void;
}

export function Hero({ spotlight, onExplore, onBook }: HeroProps) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <img className="hero-image" src="/images/hero.webp" alt="" fetchPriority="high" />
      <div className="hero-copy">
        <div className="hero-eyebrow"><span /> The live events guide</div>
        <h1 id="hero-title">Go where the<br /><em>good is.</em></h1>
        <p>Find your next night out. From front rows to floodlights, book the events you’ll still talk about tomorrow.</p>
        <button className="button button-lime hero-cta" onClick={onExplore}>
          Explore events <ArrowDown size={17} aria-hidden="true" />
        </button>
      </div>
      {spotlight && (
        <button className="spotlight" onClick={() => onBook(spotlight)}>
          <span className="spotlight-icon"><AudioLines size={23} aria-hidden="true" /></span>
          <span className="spotlight-copy">
            <span className="spotlight-label">In the spotlight</span>
            <strong>{spotlight.name}</strong>
          </span>
          <ArrowUpRight className="spotlight-arrow" size={19} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

const quickCategories = [
  { value: '', label: 'All events', Icon: Grid2X2 },
  { value: 'concert', label: 'Concerts', Icon: AudioLines },
  { value: 'sports', label: 'Sports', Icon: Trophy },
  { value: 'theatre', label: 'Theatre', Icon: Drama },
  { value: 'conference', label: 'Conferences', Icon: Mic2 },
];

function filterCount(filters: Filters) {
  const customCategory = !quickCategories.some(({ value }) => value === filters.category.trim().toLowerCase());
  return [filters.venue, filters.from, filters.to, filters.minPrice, filters.maxPrice, customCategory]
    .filter(Boolean).length;
}

interface SearchToolsProps {
  filters: Filters;
  onChange: (filters: Filters) => void;
}

function SearchTools({ filters, onChange }: SearchToolsProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [draft, setDraft] = useState(filters);
  const [validation, setValidation] = useState('');

  function setField(field: keyof Filters, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setValidation('');
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setValidation('The end date should be on or after the start date.');
      return;
    }
    if (draft.minPrice && draft.maxPrice && Number(draft.minPrice) > Number(draft.maxPrice)) {
      setValidation('Maximum price should be at least the minimum price.');
      return;
    }
    onChange(draft);
    setShowFilters(false);
  }

  function clear() {
    setDraft(emptyFilters);
    setValidation('');
    onChange(emptyFilters);
  }

  const activeCount = filterCount(filters);
  const hasCriteria = Object.values(filters).some((value) => value.trim());

  return (
    <div className="search-tools">
      <form onSubmit={apply} role="search" aria-label="Search events">
        <div className="search-row">
          <div className="search-input">
            <Search size={20} aria-hidden="true" />
            <label className="sr-only" htmlFor="event-search">Search by event, venue, or category</label>
            <input
              id="event-search"
              type="search"
              value={draft.q}
              onChange={(event) => setField('q', event.target.value)}
              placeholder="Search events or venues"
            />
            <button className="button button-dark search-submit" type="submit">Search</button>
          </div>
          <button
            className={`button button-outline filter-toggle${showFilters ? ' is-open' : ''}`}
            type="button"
            aria-expanded={showFilters}
            aria-controls="advanced-filters"
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal size={17} aria-hidden="true" /> Filters
            {activeCount > 0 && <span className="filter-count">{activeCount}</span>}
          </button>
        </div>
        <div className="advanced-filters" id="advanced-filters" hidden={!showFilters}>
          <label className="field">Venue
            <input value={draft.venue} onChange={(event) => setField('venue', event.target.value)} placeholder="Any venue" />
          </label>
          <label className="field">Event category
            <input value={draft.category} list="filter-category-options" onChange={(event) => setField('category', event.target.value)} placeholder="Any category" />
          </label>
          <datalist id="filter-category-options">
            {categories.map(({ value }) => <option key={value} value={categoryLabel(value)} />)}
          </datalist>
          <label className="field">From
            <input type="date" value={draft.from} onChange={(event) => setField('from', event.target.value)} />
          </label>
          <label className="field">Through
            <input type="date" value={draft.to} onChange={(event) => setField('to', event.target.value)} />
          </label>
          <label className="field">Minimum price
            <input type="number" min="0" step="0.01" placeholder="0.00" value={draft.minPrice} onChange={(event) => setField('minPrice', event.target.value)} />
          </label>
          <label className="field">Maximum price
            <input type="number" min="0" step="0.01" placeholder="Any" value={draft.maxPrice} onChange={(event) => setField('maxPrice', event.target.value)} />
          </label>
          {validation && <p role="alert" className="form-error filter-error">{validation}</p>}
          <div className="filter-actions">
            <button type="button" className="text-button" onClick={clear}>Clear all</button>
            <button type="submit" className="button button-dark">Apply filters</button>
          </div>
        </div>
      </form>
      <div className="category-row">
        <div className="category-list" aria-label="Event categories">
          {quickCategories.map(({ value, label, Icon }) => (
            <button
              key={value}
              className="category-pill"
              aria-pressed={filters.category.trim().toLowerCase() === value}
              onClick={() => {
                setField('category', value);
                onChange({ ...filters, category: value });
              }}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        {hasCriteria && <button className="text-button category-clear" onClick={clear}>Clear search</button>}
      </div>
    </div>
  );
}

interface CardProps {
  event: TicketEvent;
  onBook: (event: TicketEvent) => void;
  now: number;
  preview: boolean;
}

function EventCard({ event, onBook, now, preview }: CardProps) {
  const hasStarted = Date.parse(event.dateTime) <= now;
  const unavailable = event.seatsAvailable <= 0 || hasStarted;
  return (
    <article className="event-card">
      <div className="event-art">
        <img src={eventImage(event)} alt="" loading="lazy" />
        <div className="event-art-tags">
          <span className="art-category">{categoryLabel(event.category)}</span>
          {unavailable && <span className="art-state">{hasStarted ? 'Started' : 'Sold out'}</span>}
          {!preview && !unavailable && event.seatsAvailable <= 12 && (
            <span className="art-state art-state-low">{event.seatsAvailable} left</span>
          )}
        </div>
      </div>
      <div className="event-body">
        <p className="event-date"><CalendarDays size={15} aria-hidden="true" /> {eventDate(event.dateTime)}</p>
        <h3>{event.name}</h3>
        <p className="event-venue"><MapPin size={16} aria-hidden="true" /> {event.venue}</p>
        <div className="event-card-bottom">
          <div><strong>{money(event.ticketPrice)}</strong><span> / ticket</span></div>
          <button
            className="button button-card"
            onClick={() => onBook(event)}
            disabled={unavailable}
            aria-label={`${hasStarted ? 'Event started' : unavailable ? 'Sold out' : 'Book tickets'}: ${event.name}`}
          >
            {hasStarted ? 'Event started' : unavailable ? 'Sold out' : 'Book tickets'}
            {!unavailable && <ArrowUpRight size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </article>
  );
}

interface CatalogProps {
  events: TicketEvent[];
  filters: Filters;
  now: number;
  preview: boolean;
  loading: boolean;
  error: string;
  searchReset: number;
  onSearch: (filters: Filters) => void;
  onRetry: () => void;
  onBook: (event: TicketEvent) => void;
  onSignIn: () => void;
}

export function Catalog({
  events, filters, now, preview, loading, error, searchReset, onSearch, onRetry, onBook, onSignIn,
}: CatalogProps) {
  return (
    <section id="events" className="catalog" aria-labelledby="events-title">
      <div className="section-header">
        <div>
          <span className="eyebrow"><span /> Discover</span>
          <h2 id="events-title" tabIndex={-1}>Upcoming events</h2>
        </div>
        {preview && (
          <button className="text-button catalog-signin" onClick={onSignIn}>
            Sign in for live availability <ArrowRight size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <SearchTools filters={filters} onChange={onSearch} key={searchReset} />
      <div className="results-label" role="status">
        {loading ? 'Finding events…' : error ? '' : `${events.length} ${preview ? 'sample ' : ''}event${events.length === 1 ? '' : 's'}`}
      </div>
      <div aria-busy={loading}>
        {error ? (
          <div className="empty-state">
            <span className="empty-icon"><Ticket size={25} aria-hidden="true" /></span>
            <h3>Events are temporarily unavailable</h3>
            <p role="alert">{error}</p>
            <button className="button button-dark" onClick={onRetry}>Try again</button>
          </div>
        ) : loading && events.length === 0 ? (
          <div className="event-grid" aria-hidden="true">
            {[0, 1, 2].map((item) => <div className="event-skeleton" key={item} />)}
          </div>
        ) : events.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon"><Search size={25} aria-hidden="true" /></span>
            <h3>No events found</h3>
            <p>Try another search or clear your filters.</p>
            <button className="button button-dark" onClick={() => onSearch(emptyFilters)}>Clear filters</button>
          </div>
        ) : (
          <div className="event-grid">
            {events.map((event) => <EventCard key={event.id} event={event} onBook={onBook} now={now} preview={preview} />)}
          </div>
        )}
      </div>
    </section>
  );
}
