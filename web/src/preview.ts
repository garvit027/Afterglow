import demoEvents from '../../server/data/demo-events.json';
import { localDateBoundary } from './api';
import type { Filters, TicketEvent } from './api';

export const previewEvents: TicketEvent[] = demoEvents.map(({ daysFromToday, hourUtc, ...event }) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return { ...event, id: event.eventCode, dateTime: date.toISOString() };
});

export function filterPreview(filters: Filters) {
  const contains = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const from = filters.from ? localDateBoundary(filters.from) : '';
  const to = filters.to ? localDateBoundary(filters.to, true) : '';

  return previewEvents.filter((event) =>
    (!filters.q || [event.name, event.venue, event.category].some((value) => contains(value, filters.q))) &&
    (!filters.venue || contains(event.venue, filters.venue)) &&
    (!filters.category || event.category.toLowerCase() === filters.category.trim().toLowerCase()) &&
    (!from || event.dateTime >= from) &&
    (!to || event.dateTime <= to) &&
    (!filters.minPrice || event.ticketPrice >= Number(filters.minPrice)) &&
    (!filters.maxPrice || event.ticketPrice <= Number(filters.maxPrice)),
  );
}
