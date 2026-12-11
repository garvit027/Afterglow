import demoEvents from '../../server/data/demo-events.json';
import { localDateBoundary } from './api';
import { defaultKind } from './catalogModes';
import type { EventKind, Filters, TicketEvent } from './api';

type DemoEvent = Omit<TicketEvent, 'id' | 'dateTime' | 'kind'> & {
  daysFromToday: number;
  hourUtc: number;
  kind?: string;
};

const previewEvents: TicketEvent[] = (demoEvents as DemoEvent[]).map(({ daysFromToday, hourUtc, kind, ...event }) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return { ...event, kind: kind === 'movie' ? 'movie' : defaultKind, id: event.eventCode, dateTime: date.toISOString() };
});

export function filterPreview(kind: EventKind, filters: Filters) {
  const contains = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const from = filters.from ? localDateBoundary(filters.from) : '';
  const to = filters.to ? localDateBoundary(filters.to, true) : '';

  return previewEvents.filter((event) =>
    event.kind === kind &&
    (!filters.q || [event.name, event.venue, event.category, event.eventCode].some((value) => contains(value, filters.q))) &&
    (!filters.venue || contains(event.venue, filters.venue)) &&
    (!filters.category || event.category.toLowerCase() === filters.category.trim().toLowerCase()) &&
    (!from || event.dateTime >= from) &&
    (!to || event.dateTime <= to) &&
    (!filters.minPrice || event.ticketPrice >= Number(filters.minPrice)) &&
    (!filters.maxPrice || event.ticketPrice <= Number(filters.maxPrice)),
  );
}
