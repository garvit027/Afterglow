import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('books a selected movie showtime and keeps live events in their own catalog', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Movies', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Upcoming screenings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Neon Nights', exact: true })).toHaveCount(0);

  const title = 'The Last Lighthouse';
  const movie = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(movie).toHaveCount(1);
  const showtimes = movie.locator('button[aria-pressed]');
  await expect(showtimes).toHaveCount(2);
  await showtimes.last().click();
  await expect(showtimes.last()).toHaveAttribute('aria-pressed', 'true');

  await movie.getByRole('button', { name: `Book screening: ${title}` }).click();
  const auth = page.getByRole('dialog');
  await expect(auth.getByRole('button', { name: /(?:continue|sign in) with google/i })).toHaveCount(0);
  await auth.getByRole('button', { name: 'Try demo as guest' }).click();

  const checkout = page.getByRole('dialog');
  await expect(checkout.getByText(title, { exact: true })).toBeVisible();
  await expect(checkout.getByRole('button', { name: 'Review booking' })).toBeDisabled();
  const firstSeat = checkout.getByRole('button', { name: 'Seat A1', exact: true });
  const secondSeat = checkout.getByRole('button', { name: 'Seat A2', exact: true });
  await firstSeat.click();
  await firstSeat.press('ArrowRight');
  await expect(secondSeat).toBeFocused();
  await page.keyboard.press('Space');
  await checkout.getByRole('button', { name: 'Review booking' }).click();
  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByText('A1, A2', { exact: true })).toBeVisible();
  const booked = page.waitForResponse((response) => response.url().endsWith('/confirm') && response.ok());
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('dialog', { name: 'Test payment' }).getByRole('button', { name: 'Simulate successful payment' }).click();
  const bookingResponse = await booked;
  const result = await bookingResponse.json();
  expect(result.booking.event.eventCode).toBe('LAST-LIGHTHOUSE-02');
  expect(result.booking.selection).toEqual({ kind: 'movie', seatIds: ['A1', 'A2'] });
  await expect(page.getByRole('heading', { name: 'Booking confirmed' })).toBeVisible();

  const calendarDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  const calendar = await calendarDownload;
  const calendarText = await readFile(await calendar.path(), 'utf8');
  const end = new Date(Date.parse(result.booking.event.dateTime) + 108 * 60_000);
  expect(calendarText).toContain(`DTEND:${end.toISOString().replace(/[-:]|\.\d{3}/g, '')}`);

  await page.getByRole('button', { name: 'View my bookings' }).click();

  const booking = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(booking).toBeVisible();
  await expect(booking.getByText(/Seats: A1, A2/)).toBeVisible();
  await booking.getByRole('button', { name: 'Cancel booking', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, cancel booking' }).click();
  await expect(booking.getByText('cancelled', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Live Events', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Upcoming events' })).toBeVisible();
  await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
});

test('offers enabled Google sign-in and resumes checkout after the redirect', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'guest@afterglow.test', password: 'AfterglowGuest123!' },
  });
  await expect(login).toBeOK();
  const session = await login.json();

  // Leave Google's hosted consent screen to the provider. Exercise the app's redirect and exchange boundary.
  await page.route('**/api/auth/providers', (route) =>
    route.fulfill({ json: { providers: [{ id: 'google', name: 'Google' }] } }),
  );
  await page.route('**/api/auth/oauth/google', (route) =>
    route.fulfill({ status: 302, headers: { Location: '/#oauth' } }),
  );
  await page.route('**/api/auth/oauth/exchange', (route) =>
    route.fulfill({ json: session }),
  );

  await page.goto('/#movies');
  await page.getByRole('button', { name: 'Book screening: Orbit of Silence' }).click();
  const exchange = page.waitForRequest((request) => request.url().endsWith('/api/auth/oauth/exchange') && request.method() === 'POST');
  await page.getByRole('dialog').getByRole('button', { name: /(?:continue|sign in) with google/i }).click();
  expect((await exchange).postDataJSON()).toEqual({});

  const checkout = page.getByRole('dialog');
  await expect(checkout.getByText('Orbit of Silence', { exact: true })).toBeVisible();
  await expect(checkout.getByRole('button', { name: 'Review booking' })).toBeDisabled();
  await checkout.getByRole('button', { name: 'Seat A1', exact: true }).click();
  await expect(checkout.getByRole('button', { name: 'Review booking' })).toBeEnabled();
  await expect(page).toHaveURL(/#movies$/);
});

test('publishes a movie screening from the admin editor', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Try demo as admin' }).click();
  await page.getByRole('link', { name: 'Manage events' }).click();
  await page.getByRole('button', { name: 'Create event', exact: true }).click();

  const editor = page.getByRole('dialog', { name: 'Create event' });
  await editor.getByLabel('Listing type').selectOption('movie');
  await editor.getByLabel('Movie title').fill('A Map of Winter');
  await editor.getByLabel('Screening code').fill('WINTER-MAP-01');
  await editor.getByLabel('Cinema', { exact: true }).fill('Studio Seven Cinema');
  await editor.getByLabel('Genre').fill('Drama');
  await editor.getByLabel('Showtime').fill(new Date(Date.now() + 86400000 * 10).toISOString().slice(0, 16));
  await editor.getByLabel('Ticket price (USD)').fill('17.50');
  await editor.getByLabel('Seats available').fill('42');
  await editor.getByLabel('Runtime (minutes)').fill('95');
  await editor.getByLabel('Title code').fill('WINTER-MAP');
  await editor.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'A Map of Winter' })).toBeVisible();

  await page.getByRole('link', { name: 'Movies', exact: true }).click();
  const movie = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'A Map of Winter' }) });
  await expect(movie.getByText('Studio Seven Cinema', { exact: true })).toBeVisible();
  await expect(movie.getByText('$17.50', { exact: true })).toBeVisible();
  await expect(movie.getByRole('button', { name: 'Book screening: A Map of Winter' })).toBeEnabled();
});

test('saves curated films across reloads without adding bookable showtimes', async ({ page }) => {
  await page.goto('/#movies');
  const radar = page.getByRole('region', { name: 'On your radar' });
  for (const title of ['Avengers: Doomsday', 'Dune: Part Three', 'Ramayana: Rise of a Legend', 'King']) {
    await expect(radar.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
  await expect(radar.getByRole('button', { name: /book/i })).toHaveCount(0);

  await radar.getByRole('button', { name: 'Save Avengers: Doomsday', exact: true }).click();
  await radar.getByRole('button', { name: 'Save King', exact: true }).click();
  await page.reload();
  await radar.getByRole('button', { name: /Saved picks/ }).click();
  await expect(radar.getByRole('heading', { name: 'Dune: Part Three', exact: true })).toHaveCount(0);
  await expect(radar.getByRole('heading', { name: 'Avengers: Doomsday', exact: true })).toBeVisible();
  await expect(radar.getByRole('heading', { name: 'King', exact: true })).toBeVisible();

  await radar.getByRole('button', { name: 'Remove Avengers: Doomsday', exact: true }).click();
  await radar.getByRole('button', { name: 'Remove King', exact: true }).click();
  await expect(radar.getByText('No saved films yet', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Upcoming screenings' })).toBeVisible();
});

test('browses studio character stills and loads the official trailer only when requested', async ({ page }) => {
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Trailer player</title>' }),
  );
  await page.goto('/#movies');
  const details = page.getByRole('button', { name: 'Film details for Dune: Part Three' });
  await details.click();

  const preview = page.getByRole('dialog', { name: 'Dune: Part Three' });
  await expect(preview.locator('iframe')).toHaveCount(0);
  await expect(preview.getByRole('region', { name: 'Featured cast' }).getByText('Zendaya')).toBeVisible();
  const paul = preview.getByRole('region', { name: 'Film stills' }).getByRole('button', { name: /Timothée Chalamet as Paul Atreides/ });
  await paul.click();
  await expect(paul).toHaveAttribute('aria-pressed', 'true');

  await preview.getByRole('button', { name: 'Watch trailer', exact: true }).click();
  await expect(preview.locator('iframe')).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/uJqaGLmZpGo\?/);
  await expect(preview.getByRole('link', { name: /Open official video/ })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=uJqaGLmZpGo');
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(details).toBeFocused();
});

test('keeps the official King title reveal accessible when artwork is unavailable', async ({ page }) => {
  await page.route('https://staticassets.redchillies.com/**', (route) => route.abort());
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) => route.abort());
  await page.goto('/#movies');
  const king = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'King', exact: true }) });
  await expect(king.getByRole('link', { name: /View official images for King/ })).toHaveAttribute('href', 'https://www.redchillies.com/movies/king');
  await king.getByRole('button', { name: 'Watch title reveal for King' }).click();

  const preview = page.getByRole('dialog', { name: 'King', exact: true });
  await expect(preview.locator('iframe')).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/Uu2QK9Z9X5E\?/);
  await expect(preview.getByRole('link', { name: /Open official video/ })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=Uu2QK9Z9X5E');
  await preview.getByRole('button', { name: 'Close film preview' }).click();
  await expect(preview).toHaveCount(0);
});
