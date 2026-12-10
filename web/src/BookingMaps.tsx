import { ArrowLeft, ArrowRight, MapPin, Sparkles } from 'lucide-react';
import type { BookingLayout, LiveSection, MovieSeat, SectionId } from './api';
import { money } from './format';

type MovieLayout = Extract<BookingLayout, { kind: 'movie' }>;

const mapOrder: SectionId[] = ['front', 'floor', 'balcony'];
const seatsPerRow = 10;

interface LiveSectionMapProps {
  sections: LiveSection[];
  selected?: SectionId;
  disabled: boolean;
  onSelect: (section: LiveSection) => void;
}

export function LiveSectionMap({ sections, selected, disabled, onSelect }: LiveSectionMapProps) {
  return (
    <section className="booking-picker" aria-labelledby="choose-section-title">
      <div className="picker-heading">
        <h3 id="choose-section-title">Choose a section</h3>
        <p>Select an area to see its ticket price and availability.</p>
      </div>
      <div className="live-picker-grid">
        <div className="live-layout" role="group" aria-label="Venue map">
          <div className="live-stage">Stage</div>
          <div className="live-stage-lights" aria-hidden="true" />
          {mapOrder.map((id) => {
            const section = sections.find((item) => item.id === id);
            if (!section) return null;
            return (
              <button
                key={id}
                type="button"
                className={`live-zone live-zone-${id}`}
                aria-label={`Select ${section.name}`}
                aria-pressed={selected === id}
                disabled={disabled || section.seatsAvailable === 0}
                onClick={() => onSelect(section)}
              >
                <span>{section.name}</span>
                <small>{section.seatsAvailable > 0 ? money(section.ticketPrice) : 'Sold out'}</small>
              </button>
            );
          })}
        </div>
        <div className="live-section-options" role="group" aria-label="Section prices and availability">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className="live-section-option"
              aria-pressed={selected === section.id}
              disabled={disabled || section.seatsAvailable === 0}
              onClick={() => onSelect(section)}
            >
              <span className={`section-color section-color-${section.id}`} aria-hidden="true" />
              <span className="live-section-info">
                <strong>{section.name}</strong>
                {section.description && <small>{section.description}</small>}
                <span>{section.seatsAvailable ? `${section.seatsAvailable} available` : 'Sold out'}</span>
              </span>
              <span className="live-section-price">{money(section.ticketPrice)}<small> / ticket</small></span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

interface MovieSeatMapProps {
  layout: MovieLayout;
  selected: readonly MovieSeat[];
  disabled: boolean;
  onSelect: (seat: MovieSeat) => void;
  onPage: (page: number) => void;
  onClear: () => void;
}

export function MovieSeatMap({ layout, selected, disabled, onSelect, onPage, onClear }: MovieSeatMapProps) {
  const selectedIds = new Set(selected.map(({ id }) => id));
  const seatsHere = layout.rows.flatMap(({ seats }) => seats);
  const candidates = seatsHere.filter((seat) => seat.available && !selectedIds.has(seat.id));
  const suggestion = candidates.find((seat) => seat.recommended) ?? candidates[0];

  return (
    <section className="booking-picker" aria-labelledby="choose-seat-title">
      <div className="picker-heading movie-picker-heading">
        <div>
          <h3 id="choose-seat-title">Choose your seats</h3>
          <p>Pick numbered seats for this showtime.</p>
        </div>
        <button
          type="button"
          className="button button-outline seat-suggestion"
          disabled={disabled || !suggestion}
          onClick={() => suggestion && onSelect(suggestion)}
        >
          <Sparkles size={15} aria-hidden="true" /> Choose best available
        </button>
      </div>
      <div className="movie-layout">
        <div className="seat-screen">Screen</div>
        {layout.rows.length > 0 ? (
          <div className="movie-board" role="group" aria-label="Screening seat map">
            {layout.rows.map((row) => (
              <div className="movie-seat-row" key={row.label} role="group" aria-label={`Row ${row.label}`}>
                <span className="seat-row-label" aria-hidden="true">{row.label}</span>
                {Array.from({ length: seatsPerRow }, (_, index) => {
                  const seat = row.seats.find(({ number }) => number === index + 1);
                  if (!seat) return <span key={index} className="seat-place" aria-hidden="true" />;
                  const pressed = selectedIds.has(seat.id);
                  const state = !seat.available ? 'occupied' : pressed ? 'selected' : seat.recommended ? 'recommended' : 'available';
                  return (
                    <button
                      key={seat.id}
                      type="button"
                      className={`movie-seat movie-seat-${state}`}
                      aria-label={`Seat ${seat.label}`}
                      aria-description={state}
                      aria-pressed={pressed}
                      disabled={disabled || !seat.available}
                      onClick={() => onSelect(seat)}
                    >
                      <span>{seat.number}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ) : <p className="movie-no-seats">No seats are available for this showtime.</p>}
        <ul className="seat-legend" aria-label="Seat status legend">
          {['Available', 'Recommended', 'Occupied', 'Selected'].map((state) => (
            <li key={state}><span className={`movie-seat movie-seat-${state.toLowerCase()}`} aria-hidden="true" /> {state}</li>
          ))}
        </ul>
      </div>
      {layout.pageCount > 1 && (
        <div className="seat-pagination" role="group" aria-label="Seat map pages">
          <button
            type="button" className="button button-outline" disabled={disabled || layout.page <= 1}
            onClick={() => onPage(layout.page - 1)}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Previous rows
          </button>
          <span aria-live="polite">{layout.page} of {layout.pageCount}</span>
          <button
            type="button" className="button button-outline" disabled={disabled || layout.page >= layout.pageCount}
            onClick={() => onPage(layout.page + 1)}
          >
            Next rows <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="seat-selection-summary">
        <p role="status">
          <MapPin size={15} aria-hidden="true" />
          {selected.length ? `Selected: ${selected.map(({ label }) => label).join(', ')}` : 'No seats selected'}
        </p>
        {selected.length > 0 && <button type="button" className="text-button" onClick={onClear} disabled={disabled}>Clear selection</button>}
      </div>
    </section>
  );
}
