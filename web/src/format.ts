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

export const categories = [
  { value: 'concert', label: 'Concerts', image: 'neon' },
  { value: 'conference', label: 'Conferences', image: 'future' },
  { value: 'sports', label: 'Sports', image: 'court' },
  { value: 'theatre', label: 'Theatre', image: 'stage' },
  { value: 'festival', label: 'Festivals', image: 'fields' },
  { value: 'comedy', label: 'Comedy', image: 'stage' },
  { value: 'other', label: 'Other', image: 'bass' },
];

const artKeys = ['hero', 'neon', 'fields', 'court', 'stage', 'future', 'bass'];
export const categoryLabel = (value: string) => {
  if (value.toLowerCase() === 'sports') return 'Sports';
  return value.charAt(0).toUpperCase() + value.slice(1);
};

export function eventImage(event: TicketEvent) {
  const imageKey = event.imageKey?.replace(/\.webp$/, '');
  if (imageKey && artKeys.includes(imageKey)) return `/images/${imageKey}.webp`;
  const category = categories.find(({ value }) => value === event.category.toLowerCase());
  return `/images/${category?.image ?? 'bass'}.webp`;
}

export function localInputDate(iso: string) {
  const date = new Date(iso);
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

export function bookingReference(id: string) {
  return String(id).toUpperCase();
}

export function downloadCalendar(booking: Booking) {
  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const calendarTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, '');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Afterglow//Event Tickets//EN',
    'BEGIN:VEVENT',
    `UID:${escape(String(booking.id))}@afterglow`,
    `DTSTAMP:${calendarTime(booking.bookedAt)}`,
    `DTSTART:${calendarTime(booking.event.dateTime)}`,
    `SUMMARY:${escape(booking.event.name)}`,
    `LOCATION:${escape(booking.event.venue)}`,
    `DESCRIPTION:${escape(`Afterglow booking ${bookingReference(booking.id)}. ${remaining(booking.tickets)} reserved.`)}`,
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
