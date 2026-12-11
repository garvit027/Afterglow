import { expect, test } from '@playwright/test';

test('creates, opens more seats, edits, and removes an event as admin', async ({ page, request, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Try demo as admin' }).click();
  await page.getByRole('link', { name: 'Manage events' }).click();

  await page.getByRole('button', { name: /new event|create event/i }).click();
  const create = page.getByRole('dialog', { name: 'Create event' });
  await create.getByLabel('Event name').fill('Twilight Quartet');
  await create.getByLabel('Event code').fill('TWILIGHT-QUARTET');
  await create.getByLabel('Venue').fill('Studio Seven');
  await create.getByLabel('Category').fill('Concert');
  await create.getByLabel('Event date and time').fill(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 16));
  await create.getByLabel('Ticket price (USD)').fill('19.50');
  await create.getByLabel('Seats available').fill('16');
  await create.getByRole('button', { name: 'Create event' }).click();

  const row = page.getByRole('listitem').filter({ hasText: 'Twilight Quartet' });
  await expect(row).toBeVisible();
  const inventory = page.getByRole('region', { name: 'Event inventory' });
  const listingSearch = inventory.getByRole('searchbox', { name: 'Search listings' });
  await listingSearch.fill('studio seven');
  await expect(inventory.getByRole('status')).toContainText('1 of ');
  await expect(row.getByText('Live event', { exact: true })).toBeVisible();
  await expect(row.getByText('On sale', { exact: true })).toBeVisible();
  await inventory.getByRole('combobox', { name: 'Status', exact: true }).selectOption('sold-out');
  await expect(inventory.getByRole('heading', { name: 'No matching listings' })).toBeVisible();
  await inventory.getByRole('button', { name: 'Clear filters' }).click();
  await expect(listingSearch).toBeEmpty();
  await inventory.getByRole('combobox', { name: 'Listing type', exact: true }).selectOption('movie');
  await expect(row).toHaveCount(0);
  await inventory.getByRole('button', { name: 'Clear filters' }).click();
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: /add seats/i }).click();

  const seats = page.getByRole('dialog', { name: 'Add seats' });
  const addSeats = seats.getByRole('button', { name: 'Add seats' });
  await expect(addSeats).toBeDisabled();
  await seats.getByLabel('Seats to add').fill('1.5');
  await expect(addSeats).toBeDisabled();
  await seats.getByLabel('Seats to add').fill('1000000');
  await expect(addSeats).toBeDisabled();
  await seats.getByLabel('Seats to add').fill('7');
  await expect(seats.getByLabel('Projected seats available')).toHaveText('23');
  await addSeats.click();
  await expect(row.getByText('23', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: /edit/i }).click();
  const edit = page.getByRole('dialog', { name: 'Edit event' });
  const login = await request.post('/api/auth/login', {
    data: { email: 'guest@afterglow.test', password: 'AfterglowGuest123!' },
  });
  await expect(login).toBeOK();
  const { token } = await login.json();
  const headers = { Authorization: `Bearer ${token}` };
  const search = await request.get('/api/events/search?q=TWILIGHT-QUARTET', { headers });
  await expect(search).toBeOK();
  const { events: [event] } = await search.json();
  expect(event.seatsAvailable).toBe(23);
  const book = await request.post(`/api/events/${event.id}/book`, { headers, data: { tickets: 2 } });
  await expect(book).toBeOK();

  await edit.getByLabel('Event name').fill('Twilight Quartet Live');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(row.getByText('Twilight Quartet Live', { exact: true })).toBeVisible();
  await expect(row.getByText('21', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: /delete|remove/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: /delete|remove/i }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: 'NEON-NIGHTS' })).toBeVisible();
  await expect(row).toHaveCount(0);

  const customer = await context.newPage();
  await customer.goto('/#bookings');
  await customer.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await customer.getByRole('button', { name: 'Try demo as guest' }).click();

  const archived = customer.getByRole('article').filter({ hasText: 'Twilight Quartet Live' });
  await expect(archived).toBeVisible();
  await archived.getByRole('button', { name: 'Cancel booking', exact: true }).click();
  await customer.getByRole('button', { name: 'Yes, cancel booking' }).click();
  await expect(archived.getByText('cancelled', { exact: true })).toBeVisible();
});
