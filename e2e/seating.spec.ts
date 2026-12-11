import { expect, test } from '@playwright/test';

test('uses a chosen live section for the quoted price and reservation', async ({ page }) => {
  await page.goto('/#discover');
  await page.getByRole('button', { name: 'Book tickets: Neon Nights' }).click();
  await page.getByRole('button', { name: 'Try demo as guest' }).click();

  const checkout = page.getByRole('dialog', { name: 'Choose tickets' });
  const front = checkout.getByRole('button', { name: 'Select Front Row', exact: true });
  await front.click();
  await checkout.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(checkout.getByLabel('Booking total')).toHaveText('$129.60');

  await checkout.getByRole('button', { name: 'Review booking' }).click();
  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByText('Front Row', { exact: true })).toBeVisible();
  await expect(review.getByLabel('Booking total')).toHaveText('$129.60');
  const booked = page.waitForResponse((response) => response.url().endsWith('/confirm') && response.ok());
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('dialog', { name: 'Test payment' }).getByRole('button', { name: 'Simulate successful payment' }).click();
  const bookingResponse = await booked;
  const { booking } = await bookingResponse.json();
  expect(booking.selection).toEqual({ kind: 'live', sectionId: 'front', sectionName: 'Front Row' });
  expect(booking.totalPrice).toBe(129.60);
  await expect(page.getByRole('dialog', { name: 'Booking confirmed' }).getByText(/Section: Front Row/)).toBeVisible();
});

test('refreshes the phone seat map when another customer books the selected seat', async ({ page, request }) => {
  const signup = await request.post('/api/auth/register', {
    data: { name: 'Riley Seats', email: 'riley-seats@afterglow.test', password: 'SeatPreview2026!' },
  });
  await expect(signup).toBeOK();
  const { token } = await signup.json();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#movies');
  await page.getByRole('button', { name: 'Book screening: Orbit of Silence' }).click();
  const layout = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/layout') && response.ok());
  await page.getByRole('button', { name: 'Try demo as guest' }).click();
  const layoutResponse = await layout;
  const eventPath = new URL(layoutResponse.url()).pathname.replace(/\/layout$/, '');

  const checkout = page.getByRole('dialog', { name: 'Choose tickets' });
  const firstSeat = checkout.getByRole('button', { name: 'Seat A1', exact: true });
  await firstSeat.click();
  await checkout.getByRole('button', { name: 'Review booking' }).click();
  const review = page.getByRole('dialog', { name: 'Review booking' });
  await expect(review.getByText('A1', { exact: true })).toBeVisible();

  const reservation = await request.post(`${eventPath}/book`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { tickets: 1, seatIds: ['A1'] },
  });
  await expect(reservation).toBeOK();

  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(checkout.getByRole('alert')).toContainText('Some selected seats are no longer available');
  await expect(checkout.getByRole('heading', { name: 'Choose tickets' })).toBeFocused();
  await expect(firstSeat).toBeDisabled();
  await expect(checkout.getByRole('button', { name: 'Review booking' })).toBeDisabled();
  const fitsPhone = await page.locator('html').evaluate((root) => root.scrollWidth === root.clientWidth);
  expect(fitsPhone).toBe(true);

  await checkout.getByRole('button', { name: 'Seat A2', exact: true }).click();
  await checkout.getByRole('button', { name: 'Review booking' }).click();
  await review.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('dialog', { name: 'Test payment' }).getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByRole('dialog', { name: 'Booking confirmed' }).getByText(/Seats: A2/)).toBeVisible();
});
