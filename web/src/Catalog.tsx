import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUpRight, CalendarDays, Clock, MapPin, Search, SlidersHorizontal, Ticket, X,
} from 'lucide-react';
import { emptyFilters } from './api';
import type { EventKind, Filters, TicketEvent } from './api';
import { catalogModes, quickCategories } from './catalogModes';
import { Modal } from './Dialogs';
import { categoryLabel, eventDate, eventImage, money, movieRuntime, remaining } from './format';
import './discovery.css';

interface HeroProps {
  kind: EventKind;
  spotlight?: TicketEvent;
  onExplore: () => void;
  onBook: (event: TicketEvent) => void;
}

export function Hero({ kind, spotlight, onExplore, onBook }: HeroProps) {
  const mode = catalogModes[kind];
  return (
    <section className={`hero hero-${kind}`} aria-labelledby="hero-title">
      <img className="hero-image" src={`/images/${mode.heroImage}.webp`} alt="" fetchPriority="high" />
      <div className="hero-copy">
        <div className="hero-eyebrow"><span />{mode.eyebrow}</div>
        <h1 id="hero-title">{mode.headline[0]}<br /><em>{mode.headline[1]}</em></h1>
        <p>{mode.introduction}</p>
        <button className="button button-lime hero-cta" onClick={onExplore}>
          {mode.browse} <ArrowDown size={17} aria-hidden="true" />
        </button>
      </div>
      {spotlight && (
        <button className="spotlight" onClick={() => onBook(spotlight)}>
          <span className="spotlight-icon"><mode.SpotlightIcon size={23} aria-hidden="true" /></span>
          <span className="spotlight-copy">
            <span className="spotlight-label">{mode.spotlight}</span>
            <strong>{spotlight.name}</strong>
            <span className="spotlight-date">{eventDate(spotlight.dateTime)}</span>
          </span>
          <ArrowUpRight className="spotlight-arrow" size={19} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

function filterCount(filters: Filters, categories: ReturnType<typeof quickCategories>) {
  const customCategory = !categories.some(({ value }) => value === filters.category.trim().toLowerCase());
  return [filters.venue, filters.from, filters.to, filters.minPrice, filters.maxPrice, customCategory]
    .filter(Boolean).length;
}

type CatalogOrder = 'soonest' | 'price' | 'name';

function orderEvents(events: TicketEvent[], order: CatalogOrder) {
  const startsFirst = (a: TicketEvent, b: TicketEvent) => Date.parse(a.dateTime) - Date.parse(b.dateTime);
  return [...events].sort((a, b) => {
    if (order === 'price') return a.ticketPrice - b.ticketPrice || startsFirst(a, b);
    if (order === 'name') return a.name.localeCompare(b.name) || startsFirst(a, b);
    return startsFirst(a, b);
  });
}

function activeFilterLabels(filters: Filters, kind: EventKind): [keyof Filters, string][] {
  const labels: Record<keyof Filters, string> = {
    q: 'Search', venue: kind === 'movie' ? 'Cinema' : 'Venue', category: 'Category',
    from: 'From', to: 'Through', minPrice: 'At least', maxPrice: 'Up to',
  };
  return (Object.keys(labels) as (keyof Filters)[]).filter((key) => filters[key].trim()).map((key) => {
    const value = key === 'minPrice' || key === 'maxPrice' ? money(Number(filters[key])) : filters[key].trim();
    return [key, `${labels[key]} ${value}`];
  });
}

interface SearchToolsProps {
  kind: EventKind;
  filters: Filters;
  onChange: (filters: Filters) => void;
}

function SearchTools({ kind, filters, onChange }: SearchToolsProps) {
  const mode = catalogModes[kind];
  const categories = quickCategories(kind);
  const [showFilters, setShowFilters] = useState(false);
  const [draft, setDraft] = useState(filters);
  const [validation, setValidation] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);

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

  const activeCount = filterCount(filters, categories);
  const active = activeFilterLabels(filters, kind);

  function removeFilter(field: keyof Filters) {
    setField(field, '');
    onChange({ ...filters, [field]: '' });
    searchInput.current?.focus({ preventScroll: true });
  }

  return (
    <div className="search-tools">
      <form onSubmit={apply} role="search" aria-label={`Search ${mode.label.toLowerCase()}`}>
        <div className="search-row">
          <div className="search-input">
            <Search size={20} aria-hidden="true" />
            <label className="sr-only" htmlFor="event-search">{mode.searchLabel}</label>
            <input
              id="event-search"
              ref={searchInput}
              type="search"
              value={draft.q}
              onChange={(event) => setField('q', event.target.value)}
              placeholder={mode.placeholder}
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
          <label className="field">{kind === 'movie' ? 'Cinema' : 'Venue'}
            <input value={draft.venue} onChange={(event) => setField('venue', event.target.value)} placeholder={kind === 'movie' ? 'Any cinema' : 'Any venue'} />
          </label>
          <label className="field">{mode.filterLabel}
            <input value={draft.category} list="filter-category-options" onChange={(event) => setField('category', event.target.value)} placeholder={kind === 'movie' ? 'Any genre' : 'Any category'} />
          </label>
          <datalist id="filter-category-options">
            {mode.categories.map(({ value }) => <option key={value} value={categoryLabel(value)} />)}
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
        <div className="category-list" aria-label={`${mode.label} categories`}>
          {categories.map(({ value, label, Icon }) => (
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
        {active.length > 0 && <button className="text-button category-clear" onClick={clear}>Clear search</button>}
      </div>
      {active.length > 0 && (
        <ul className="applied-filters" aria-label="Applied filters">
          {active.map(([field, label]) => (
            <li key={field}>
              <button type="button" aria-label={`Remove filter ${label}`} onClick={() => removeFilter(field)}>
                {label} <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface CardProps {
  event: TicketEvent;
  onBook: (event: TicketEvent) => void;
  onDetails: (event: TicketEvent) => void;
  now: number;
  preview: boolean;
}

function EventCard({ event, onBook, onDetails, now, preview }: CardProps) {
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
        <button className="text-button listing-details-link" aria-label={`Event details: ${event.name}`} onClick={() => onDetails(event)}>
          Event details <ArrowUpRight size={13} aria-hidden="true" />
        </button>
        <div className="event-card-bottom">
          <div><span>From </span><strong>{money(event.ticketPrice)}</strong></div>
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

function EventDetails({ event, now, preview, onClose, onBook }: Omit<CardProps, 'onDetails'> & { onClose: () => void }) {
  const started = Date.parse(event.dateTime) <= now;
  return (
    <Modal title={event.name} onClose={onClose} wide className="listing-details">
      <img className="listing-detail-image" src={eventImage(event)} alt="" />
      <dl className="listing-detail-facts">
        <div><dt><CalendarDays size={17} aria-hidden="true" /> When</dt><dd><time dateTime={event.dateTime}>{eventDate(event.dateTime)}</time></dd></div>
        <div><dt><MapPin size={17} aria-hidden="true" /> Where</dt><dd>{event.venue}</dd></div>
        <div><dt><Ticket size={17} aria-hidden="true" /> Tickets</dt><dd>From {money(event.ticketPrice)} per ticket</dd></div>
      </dl>
      {event.description && <p className="listing-detail-description">{event.description}</p>}
      <div className="listing-detail-action">
        <div>
          <strong>{started ? 'Event started' : !event.seatsAvailable ? 'Sold out' : 'Section admission'}</strong>
          {!started && event.seatsAvailable > 0 && <p>{preview ? 'Sign in to see current availability and choose a section.' : `${remaining(event.seatsAvailable)} available across venue sections.`}</p>}
        </div>
        <button className="button button-lime" disabled={started || !event.seatsAvailable} onClick={() => onBook(event)}>
          Choose tickets <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </Modal>
  );
}

function groupScreenings(events: TicketEvent[]) {
  const groups = new Map<string, TicketEvent[]>();
  for (const event of events) {
    const key = event.titleCode ? `title:${event.titleCode}` : `screening:${event.id}`;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  for (const group of groups.values()) group.sort((left, right) => Date.parse(left.dateTime) - Date.parse(right.dateTime));
  return [...groups];
}

function MovieCard({
  screenings, now, preview, onBook,
}: Omit<CardProps, 'event' | 'onDetails'> & { screenings: TicketEvent[] }) {
  const [selectedId, setSelectedId] = useState<string>();
  const available = (show: TicketEvent) => show.seatsAvailable > 0 && Date.parse(show.dateTime) > now;
  const selected = screenings.find((show) => show.id === selectedId)
    ?? screenings.find(available)
    ?? screenings[0];
  const hasStarted = Date.parse(selected.dateTime) <= now;

  return (
    <article className="event-card movie-card">
      <div className="event-art">
        <img src={eventImage(selected)} alt="" loading="lazy" />
        <div className="event-art-tags">
          <span className="art-category">{categoryLabel(selected.category)}</span>
          {selected.runtimeMinutes && <span className="art-state movie-runtime">
            <Clock size={12} aria-hidden="true" /> {movieRuntime(selected.runtimeMinutes)}
          </span>}
        </div>
      </div>
      <div className="event-body">
        <h3>{selected.name}</h3>
        {selected.description && <p className="movie-description">{selected.description}</p>}
        <div className="movie-showtimes" role="group" aria-label={`Showtimes for ${selected.name}`}>
          <span className="movie-showtimes-label">Showtimes</span>
          <div className="showtime-options">
            {screenings.map((show) => {
              const started = Date.parse(show.dateTime) <= now;
              const status = started ? 'Started' : show.seatsAvailable === 0 ? 'Sold out' : '';
              return (
                <button
                  key={show.id}
                  className="showtime-option"
                  aria-pressed={show.id === selected.id}
                  onClick={() => setSelectedId(show.id)}
                >
                  <span className="showtime-time">
                    <time dateTime={show.dateTime}>{eventDate(show.dateTime)}</time>
                    {status ? <small>{status}</small> : show.id !== selected.id && <span className="showtime-price">{money(show.ticketPrice)}</span>}
                  </span>
                  <span className="showtime-venue">{show.venue}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="event-card-bottom">
          <div>
            <strong>{money(selected.ticketPrice)}</strong><span> / ticket</span>
            {!preview && available(selected) && selected.seatsAvailable <= 12 && <span className="showtime-low">{selected.seatsAvailable} seats left</span>}
          </div>
          <button
            className="button button-card"
            disabled={!available(selected)}
            onClick={() => onBook(selected)}
            aria-label={`${hasStarted ? 'Screening started' : available(selected) ? 'Book screening' : 'Sold out'}: ${selected.name}`}
          >
            {hasStarted ? 'Screening started' : available(selected) ? 'Book screening' : 'Sold out'}
            {available(selected) && <ArrowUpRight size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </article>
  );
}

interface CatalogProps {
  kind: EventKind;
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
  kind, events, filters, now, preview, loading, error, searchReset, onSearch, onRetry, onBook, onSignIn,
}: CatalogProps) {
  const mode = catalogModes[kind];
  const [order, setOrder] = useState<CatalogOrder>('soonest');
  const [detailsId, setDetailsId] = useState<string>();
  const ordered = orderEvents(events, order);
  const groups = kind === 'movie' ? groupScreenings(ordered) : [];
  const detailEvent = events.find((event) => event.id === detailsId);
  const resultCount = `${events.length} ${preview ? 'sample ' : ''}${mode.result}${events.length === 1 ? '' : 's'}`;
  const results = kind === 'movie' && groups.length > 0
    ? `${groups.length} ${groups.length === 1 ? 'movie' : 'movies'} · ${resultCount}`
    : resultCount;
  return (
    <section id="events" className={`catalog catalog-${kind}`} aria-labelledby="events-title">
      <div className="section-header">
        <div>
          <span className="eyebrow"><span /> {mode.label}</span>
          <h2 id="events-title" tabIndex={-1}>{mode.heading}</h2>
        </div>
        {preview && (
          <button className="text-button catalog-signin" onClick={onSignIn}>
            Sign in for live availability <ArrowRight size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <SearchTools kind={kind} filters={filters} onChange={onSearch} key={searchReset} />
      <div className="catalog-result-bar">
        <div className="results-label" role="status">
          {loading ? `Finding ${mode.result}s…` : error ? '' : results}
        </div>
        {!error && events.length > 1 && (
          <label className="catalog-order">
            Sort by
            <select value={order} onChange={(event) => setOrder(event.target.value as CatalogOrder)}>
              <option value="soonest">Soonest</option>
              <option value="price">Lowest price</option>
              <option value="name">Name</option>
            </select>
          </label>
        )}
      </div>
      <div aria-busy={loading}>
        {error ? (
          <div className="empty-state">
            <span className="empty-icon"><Ticket size={25} aria-hidden="true" /></span>
            <h3>{kind === 'movie' ? 'Screenings' : 'Events'} are temporarily unavailable</h3>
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
            <h3>No {mode.result}s found</h3>
            <p>Try another search or clear your filters.</p>
            <button className="button button-dark" onClick={() => onSearch(emptyFilters)}>Clear filters</button>
          </div>
        ) : (
          <div className="event-grid">
            {kind === 'movie'
              ? groups.map(([id, screenings]) => <MovieCard key={id} screenings={screenings} onBook={onBook} now={now} preview={preview} />)
              : ordered.map((event) => (
                <EventCard key={event.id} event={event} onBook={onBook} onDetails={(item) => setDetailsId(item.id)} now={now} preview={preview} />
              ))}
          </div>
        )}
      </div>
      {detailEvent && (
        <EventDetails
          event={detailEvent} now={now} preview={preview} onClose={() => setDetailsId(undefined)}
          onBook={(event) => { setDetailsId(undefined); onBook(event); }}
        />
      )}
    </section>
  );
}
