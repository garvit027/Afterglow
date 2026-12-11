import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

async function startSeatSelection(page: Page, title: string, seat: string) {
  await page.goto('/#movies');
  await page.getByRole('button', { name: `Book screening: ${title}` }).click();
  await page.getByRole('button', { name: 'Try demo as guest' }).click();
  const tickets = page.getByRole('dialog', { name: 'Choose tickets' });
  await tickets.getByRole('button', { name: `Seat ${seat}`, exact: true }).click();
  return tickets;
}

async function openPayment(page: Page) {
  await page.getByRole('dialog', { name: 'Choose tickets' }).getByRole('button', { name: 'Review booking' }).click();
  const created = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/payment-holds'));
  await page.getByRole('dialog', { name: 'Review booking' }).getByRole('button', { name: 'Continue to payment' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  return { payment: page.getByRole('dialog', { name: 'Test payment' }), hold: (await response.json()).hold };
}

async function otherCustomer(request: APIRequestContext, email: string) {
  const response = await request.post('/api/auth/register', {
    data: { name: 'Seat availability tester', email, password: 'PaymentTests2026!' },
  });
  expect(response.status()).toBe(201);
  const { token } = await response.json();
  return { Authorization: `Bearer ${token}` };
}

async function seatAvailable(request: APIRequestContext, headers: Record<string, string>, eventId: string, seatId: string) {
  const response = await request.get(`/api/events/${eventId}/layout`, { headers });
  await expect(response).toBeOK();
  const { layout } = await response.json();
  return layout.rows.flatMap((row: { seats: { id: string; available: boolean }[] }) => row.seats)
    .find((seat: { id: string }) => seat.id === seatId)?.available;
}

test('holds the exact movie seat during card payment and recovers the hold after reload', async ({ page, request }) => {
  const seat = 'C7';
  const headers = await otherCustomer(request, 'card-seat-check@afterglow.test');
  await startSeatSelection(page, 'Orbit of Silence', seat);
  const started = Date.now();
  const { payment, hold } = await openPayment(page);
  expect(hold.status).toBe('held');
  expect(hold.selection).toEqual({ kind: 'movie', seatIds: [seat] });
  expect(hold.currency).toBe('INR');
  expect(hold.amountMinor).toBe(153_000);
  expect(Date.parse(hold.expiresAt) - started).toBeGreaterThan(295_000);
  expect(Date.parse(hold.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
  await expect(payment).toBeVisible();
  expect(await seatAvailable(request, headers, hold.eventId, seat)).toBe(false);
  const competing = await request.post(`/api/events/${hold.eventId}/book`, { headers, data: { tickets: 1, seatIds: [seat] } });
  expect(competing.status()).toBe(409);

  await page.reload();
  await expect(payment).toBeVisible();
  await payment.getByRole('radio', { name: 'Card', exact: true }).check();
  const confirmed = page.waitForResponse((response) => response.url().endsWith(`/payment-holds/${hold.id}/confirm`));
  await payment.getByRole('button', { name: 'Simulate successful payment' }).click();
  const reservation = await confirmed;
  expect(reservation.ok()).toBe(true);
  const { booking } = await reservation.json();
  expect(booking.selection.seatIds).toEqual([seat]);
  expect(booking.payment).toMatchObject({ method: 'card', amountMinor: 153_000, currency: 'INR' });
  await expect(page.getByRole('heading', { name: 'Booking confirmed' })).toBeVisible();
  expect(await seatAvailable(request, headers, hold.eventId, seat)).toBe(false);

  const download = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download reservation' }).click();
  const record = await readFile(await (await download).path(), 'utf8');
  expect(record).toContain(`₹1,530.00 · Card`);
  expect(record).toContain(booking.payment.reference);
  await page.getByRole('button', { name: 'View my bookings' }).click();
  const entry = page.getByRole('article').filter({ hasText: booking.id.toUpperCase() });
  await expect(entry.getByText('Test payment ₹1,530.00 · Card')).toBeVisible();
});

test('releases a declined UPI hold, then reserves the same seat on a fresh test payment', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seat = 'B7';
  const headers = await otherCustomer(request, 'upi-seat-check@afterglow.test');
  const tickets = await startSeatSelection(page, 'Last Train West', seat);
  const { payment, hold } = await openPayment(page);
  expect(await seatAvailable(request, headers, hold.eventId, seat)).toBe(false);
  await expect(payment.getByRole('radio', { name: 'UPI', exact: true })).toBeChecked();
  expect(await payment.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await payment.getByRole('button', { name: 'Simulate failed payment' }).click();
  await expect(payment.getByRole('button', { name: 'Return to selection' })).toBeVisible();
  expect(await seatAvailable(request, headers, hold.eventId, seat)).toBe(true);

  await payment.getByRole('button', { name: 'Return to selection' }).click();
  const selectedSeat = tickets.getByRole('button', { name: `Seat ${seat}`, exact: true });
  await expect(selectedSeat).toBeEnabled();
  if (await selectedSeat.getAttribute('aria-pressed') !== 'true') await selectedSeat.click();
  const retry = await openPayment(page);
  expect(retry.hold.id).not.toBe(hold.id);
  const confirmed = page.waitForResponse((response) => response.url().endsWith(`/payment-holds/${retry.hold.id}/confirm`));
  await retry.payment.getByRole('button', { name: 'Simulate successful payment' }).click();
  const result = await confirmed;
  expect(result.ok()).toBe(true);
  expect((await result.json()).booking.payment.method).toBe('upi');
  await expect(page.getByRole('heading', { name: 'Booking confirmed' })).toBeVisible();
});
