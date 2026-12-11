import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('edits a review and safely resolves an interrupted payment using the same hold', async ({ page }) => {
  const attempts: { path: string; status: number; bookingId: string }[] = [];
  await page.route('**/api/payment-holds/*/confirm', async (route) => {
    const { pathname } = new URL(route.request().url());
    const response = await route.fetch();
    const { booking } = await response.json();
    attempts.push({ path: pathname, status: response.status(), bookingId: booking.id });
    if (attempts.length === 1) await route.abort('failed');
    else await route.fulfill({ response });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#discover');
  await page.getByRole('button', { name: 'Book tickets: Neon Nights' }).click();

  const auth = page.getByRole('dialog');
  await auth.getByRole('button', { name: 'Create account', exact: true }).click();
  await auth.getByLabel('Name', { exact: true }).fill('Avery Review');
  await auth.getByLabel('Email', { exact: true }).fill('avery-review@afterglow.test');
  await auth.locator('input[name="password"]').fill('AveryReview2026!');
  await auth.getByRole('button', { name: 'Create account', exact: true }).last().click();

  const selection = page.getByRole('dialog', { name: 'Choose tickets' });
  await selection.getByRole('button', { name: 'Select Front Row', exact: true }).click();
  await selection.getByRole('button', { name: 'Increase quantity' }).click();
  await selection.getByRole('button', { name: 'Review booking' }).click();

  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByRole('heading', { name: 'Review booking' })).toBeFocused();
  await expect(review.getByText('Front Row', { exact: true })).toBeVisible();
  await expect(review.getByLabel('Booking total')).toHaveText('$129.60');
  await expect(review.getByText('Test checkout', { exact: true })).toBeVisible();
  expect(await review.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  expect(attempts).toHaveLength(0);

  await review.getByRole('button', { name: 'Edit selection' }).click();
  await expect(selection.getByRole('button', { name: 'Select Front Row', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(selection.getByLabel('Ticket quantity')).toHaveValue('2');
  await selection.getByRole('button', { name: 'Decrease quantity' }).click();
  await selection.getByRole('button', { name: 'Review booking' }).click();
  await expect(review.getByLabel('Booking total')).toHaveText('$64.80');

  await review.getByRole('button', { name: 'Continue to payment' }).click();
  const payment = page.getByRole('dialog', { name: 'Test payment' });
  await payment.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(payment.getByRole('alert')).toContainText('Retry to check the same hold safely');
  await expect(payment.getByRole('button', { name: 'Simulate successful payment' })).toHaveCount(0);
  await payment.getByRole('button', { name: 'Retry payment confirmation' }).click();

  const confirmation = page.getByRole('dialog', { name: 'Booking confirmed' });
  await expect(confirmation.getByText('$64.80', { exact: true })).toBeVisible();
  expect(attempts.map(({ status }) => status)).toEqual([200, 200]);
  expect(attempts[1].path).toBe(attempts[0].path);
  expect(attempts[1].bookingId).toBe(attempts[0].bookingId);

  const download = page.waitForEvent('download');
  await confirmation.getByRole('button', { name: 'Download reservation' }).click();
  const receipt = await download;
  const html = await readFile(await receipt.path(), 'utf8');
  expect(html).toContain('Neon Nights');
  expect(html).toContain('Front Row');
  expect(html).toContain('$64.80');
});

test('requires a fresh review when an administrator changes the quoted price', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'admin@afterglow.test', password: 'AfterglowAdmin123!' },
  });
  await expect(login).toBeOK();
  const { token } = await login.json();
  const headers = { Authorization: `Bearer ${token}` };
  const created = await request.post('/api/events', {
    headers,
    data: {
      name: 'Sunset Brass', eventCode: 'SUNSET-BRASS', venue: 'Studio Seven', category: 'Concert',
      dateTime: new Date(Date.now() + 86_400_000).toISOString(), ticketPrice: 20, seatsAvailable: 16,
    },
  });
  expect(created.status()).toBe(201);
  const { event } = await created.json();

  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Try demo as guest' }).click();
  await page.getByRole('button', { name: 'Book tickets: Sunset Brass' }).click();
  const selection = page.getByRole('dialog', { name: 'Choose tickets' });
  await selection.getByRole('button', { name: 'Review booking' }).click();
  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByLabel('Booking total')).toHaveText('$20');

  const updated = await request.put(`/api/events/${event.id}`, { headers, data: { ticketPrice: 28 } });
  await expect(updated).toBeOK();
  const stale = page.waitForResponse((response) => response.url().endsWith('/payment-holds'));
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  expect((await stale).status()).toBe(409);
  await expect(selection.getByRole('alert')).toContainText('The ticket price changed');
  await expect(selection.getByLabel('Booking total')).toHaveText('$28');
  await expect(page.getByRole('heading', { name: 'Booking confirmed' })).toHaveCount(0);

  await selection.getByRole('button', { name: 'Review booking' }).click();
  await expect(review.getByLabel('Booking total')).toHaveText('$28');
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('dialog', { name: 'Test payment' }).getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByRole('dialog', { name: 'Booking confirmed' }).getByText('$28', { exact: true })).toBeVisible();
});
