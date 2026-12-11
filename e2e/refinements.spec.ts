import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('compares live events and removes one applied filter at a time', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Venue', { exact: true }).fill('Brooklyn');
  await page.getByLabel('Maximum price').fill('50');
  await page.getByRole('button', { name: 'Apply filters' }).click();

  const filters = page.getByRole('list', { name: 'Applied filters' });
  await filters.getByRole('button', { name: 'Remove filter Venue Brooklyn' }).click();
  await expect(filters.getByRole('button', { name: 'Remove filter Up to $50' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Center Court Showdown' })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('price');
  const titles = await page.getByRole('region', { name: 'Upcoming events' }).locator('article h3').allTextContents();
  expect(titles.indexOf('Center Court Showdown')).toBeLessThan(titles.indexOf('Neon Nights'));

  const detailsButton = page.getByRole('button', { name: 'Event details: Neon Nights' });
  await detailsButton.click();
  const details = page.getByRole('dialog', { name: 'Neon Nights' });
  await expect(details.getByText('Brooklyn Steel, Brooklyn')).toBeVisible();
  await expect(details.getByText('From $48 per ticket')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detailsButton).toBeFocused();
  await detailsButton.click();
  await details.getByRole('button', { name: 'Choose tickets' }).click();
  await expect(page.getByRole('dialog').getByText('Neon Nights', { exact: true })).toBeVisible();
});

test('filters reservation history and downloads a complete offline booking record', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'guest@afterglow.test', password: 'AfterglowGuest123!' },
  });
  await expect(login).toBeOK();
  const { token } = await login.json();
  const headers = { Authorization: `Bearer ${token}` };
  const search = await request.get('/api/events/search?q=LAST-TRAIN-WEST-01', { headers });
  const { events: [event] } = await search.json();
  const response = await request.post(`/api/events/${event.id}/book`, { headers, data: { tickets: 1, seatIds: ['A1'] } });
  expect(response.status()).toBe(201);
  const { booking } = await response.json();
  const reference = booking.id.toUpperCase();

  await page.goto('/#bookings');
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.getByRole('button', { name: 'Try demo as guest' }).click();
  const filterBar = page.getByRole('group', { name: 'Filter bookings' });
  await filterBar.getByRole('button', { name: 'Upcoming' }).click();
  const card = page.getByRole('article').filter({ hasText: reference });
  await expect(card.getByText('Seats: A1')).toBeVisible();
  const downloadable = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download reservation' }).click();
  const download = await downloadable;
  expect(download.suggestedFilename()).toBe(`afterglow-${reference}.html`);
  const html = await readFile(await download.path(), 'utf8');
  expect(html).toContain('Last Train West');
  expect(html).toContain('Seats: A1');
  expect(html).toContain('No payment was collected.');

  await card.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, cancel booking' }).click();
  await expect(card).toHaveCount(0);
  await filterBar.getByRole('button', { name: 'Cancelled' }).click();
  await expect(card.getByText('cancelled', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Add to calendar' })).toHaveCount(0);
});
