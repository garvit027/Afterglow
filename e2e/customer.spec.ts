import { expect, test } from '@playwright/test';

test('registers, filters the live catalog, and signs back in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  const auth = page.getByRole('dialog');
  await auth.getByRole('button', { name: 'Create account', exact: true }).click();
  await auth.getByLabel('Name', { exact: true }).fill('Morgan Parker');
  await auth.getByLabel('Email', { exact: true }).fill('morgan@afterglow.test');
  await auth.locator('input[name="password"]').fill('MorganPreview2026!');
  await auth.getByRole('button', { name: 'Create account', exact: true }).last().click();

  await expect(auth).toBeHidden();
  await expect(page.getByText('Morgan Parker', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Venue', { exact: true }).fill('Barclays');
  await page.getByLabel('Maximum price').fill('40');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('heading', { name: 'Center Court Showdown' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Golden Fields Festival' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await auth.getByLabel('Email', { exact: true }).fill('morgan@afterglow.test');
  await auth.locator('input[name="password"]').fill('MorganPreview2026!');
  await auth.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await expect(auth).toBeHidden();
  await expect(page.getByText('Morgan Parker', { exact: true })).toBeVisible();
});

test('books two tickets, downloads a calendar event, and cancels after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Book tickets: Neon Nights' }).click();
  await page.getByRole('button', { name: 'Try demo as guest' }).click();

  const checkout = page.getByRole('dialog');
  await expect(checkout.getByText('Neon Nights', { exact: true })).toBeVisible();
  await checkout.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(checkout.getByLabel('Booking total')).toHaveText('$96');
  await checkout.getByRole('button', { name: 'Review booking' }).click();
  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByText('Test checkout', { exact: true })).toBeVisible();
  await expect(review.getByLabel('Booking total')).toHaveText('$96');
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('dialog', { name: 'Test payment' }).getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByRole('heading', { name: 'Booking confirmed' })).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/\.ics$/);

  await page.getByRole('button', { name: 'View my bookings' }).click();
  await page.reload();
  const booking = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Neon Nights', exact: true }) });
  await expect(booking).toBeVisible();
  await booking.getByRole('button', { name: 'Cancel booking', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, cancel booking' }).click();
  await expect(booking.getByText('cancelled', { exact: true })).toBeVisible();
  await expect(booking.getByRole('button', { name: 'Cancel booking', exact: true })).toHaveCount(0);
});

test('renders a usable phone layout and disables unavailable tickets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sold out: Future Forms Summit' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Book tickets: Neon Nights' })).toBeEnabled();

  const width = await page.locator('html').evaluate((element) => ({
    scroll: element.scrollWidth,
    viewport: element.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.viewport);
});
