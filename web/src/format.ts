import { catalogModes, defaultKind } from './catalogModes';
import type { Booking, TicketEvent } from './api';

const wholeMoneyFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const decimalMoneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const eventDateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const bookingDateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric',
});

export const money = (price: number) => (Number.isInteger(price) ? wholeMoneyFormat : decimalMoneyFormat).format(price);
export const eventDate = (iso: string) => eventDateFormat.format(new Date(iso));
export const bookingDate = (iso: string) => bookingDateFormat.format(new Date(iso));
export const bookingTotal = (price: number, tickets: number) => Math.round(price * 100) * tickets / 100;
export const remaining = (quantity: number) => `${quantity} ticket${quantity === 1 ? '' : 's'}`;

const artKeys = ['hero', 'neon', 'fields', 'court', 'stage', 'future', 'bass', 'cinema-hero', 'lighthouse', 'orbit', 'last-train'];
export const categoryLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function eventImage(event: TicketEvent) {
  const imageKey = event.imageKey?.replace(/\.webp$/, '');
  if (imageKey && artKeys.includes(imageKey)) return `/images/${imageKey}.webp`;
  const mode = catalogModes[event.kind ?? defaultKind];
  const category = mode.categories.find(({ value }) => value === event.category.toLowerCase());
  return `/images/${category?.image ?? mode.fallbackImage}.webp`;
}

export function movieRuntime(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours}h` : '', remainder ? `${remainder}m` : ''].filter(Boolean).join(' ');
}

export function localInputDate(iso: string) {
  const date = new Date(iso);
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

export function bookingReference(id: string) {
  return String(id).toUpperCase();
}

export function bookingSelectionText(booking: Booking) {
  const selection = booking.selection;
  if (!selection) return '';
  return selection.kind === 'live' ? `Section: ${selection.sectionName}` : `Seats: ${selection.seatIds.join(', ')}`;
}

export function downloadCalendar(booking: Booking) {
  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const calendarTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, '');

  const selection = bookingSelectionText(booking);
  const runtime = booking.event.runtimeMinutes;
  const endTime = runtime
    ? calendarTime(new Date(Date.parse(booking.event.dateTime) + runtime * 60_000).toISOString())
    : undefined;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Afterglow//Event Tickets//EN',
    'BEGIN:VEVENT',
    `UID:${escape(String(booking.id))}@afterglow`,
    `DTSTAMP:${calendarTime(booking.bookedAt)}`,
    `DTSTART:${calendarTime(booking.event.dateTime)}`,
    ...(endTime ? [`DTEND:${endTime}`] : []),
    `SUMMARY:${escape(booking.event.name)}`,
    `LOCATION:${escape(booking.event.venue)}`,
    `DESCRIPTION:${escape(`Afterglow booking ${bookingReference(booking.id)}. ${remaining(booking.tickets)} reserved.${selection ? ` ${selection}.` : ''}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  const blob = new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: 'afterglow-event.ics',
  });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
