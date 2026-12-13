import { catalogModes, defaultKind } from './catalogModes';
import type { Booking, TicketEvent } from './api';

const wholeMoneyFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const decimalMoneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const testAmountFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const testPaymentAmount = (amountMinor: number) => testAmountFormat.format(amountMinor / 100);
export const paymentMethodLabel = (method: NonNullable<Booking['payment']>['method']) => method === 'upi' ? 'UPI' : 'Card';
const eventDateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const bookingDateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric',
});
const reservationDateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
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

function downloadFile(content: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadReservation(booking: Booking) {
  const { event, payment } = booking;
  const reference = bookingReference(booking.id);
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const details = [
    ['Status', categoryLabel(booking.status)],
    ['When', reservationDateFormat.format(new Date(event.dateTime))],
    ['Where', event.venue],
    ['Tickets', remaining(booking.tickets)],
    ...(booking.selection ? [['Allocation', bookingSelectionText(booking)]] : []),
    ['Reservation total', money(booking.totalPrice)],
    ...(payment ? [
      ['Test payment', `${testPaymentAmount(payment.amountMinor)} · ${paymentMethodLabel(payment.method)}`],
      ['Payment reference', payment.reference],
    ] : []),
    ['Booking reference', reference],
  ];
  const rows = details.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('\n');
  const archiveNotice = event.isDeleted ? '<p>The organiser has removed this listing from discovery.</p>' : '';
  const paymentNotice = payment
    ? (payment.provider === 'simulator'
      ? 'Test payment through the local simulator. Real charge ₹0.'
      : 'Archived test payment. Real charge ₹0.')
    : 'Demo reservation. No payment was collected.';
  const content = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Afterglow reservation · ${escape(event.name)}</title>
<style>
  body { margin: 0; padding: 24px; background: #f5f1f8; color: #27182f; font: 1rem/1.5 system-ui, sans-serif; }
  main { max-width: 620px; margin: 24px auto; padding: clamp(16px, 4vw, 34px); background: #fff; border: 1px solid #dad1df; border-radius: 16px; }
  h1 { font-size: clamp(1.7rem, 5vw, 2.6rem); line-height: 1.1; margin: 10px 0 20px; }
  header { color: #633f76; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
  dl div { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 4px 16px; padding: 8px 0; border-bottom: 1px solid #eae2ee; }
  dt { color: #63566b; } dd { margin: 0; overflow-wrap: anywhere; font-weight: 650; }
  p { color: #63566b; font-size: .875rem; }
  @media print { body { padding: 0; background: #fff; } main { margin: 0; } }
</style></head><body><main>
<header>Afterglow reservation</header><h1>${escape(event.name)}</h1><dl>${rows}</dl>
${archiveNotice}<p>${paymentNotice} Check My Bookings for the current reservation status.</p>
</main></body></html>`;
  downloadFile(content, 'text/html;charset=utf-8', `afterglow-${reference}.html`);
}

export function downloadCalendar(booking: Booking) {
  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\r\n|[\r\n]/g, '\\n').replace(/[,;]/g, '\\$&');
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
  downloadFile(`${lines.join('\r\n')}\r\n`, 'text/calendar;charset=utf-8', 'afterglow-event.ics');
}
