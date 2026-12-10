# Assessment test report

Verified on December 10, 2026 with Node.js 24.14.1, npm 11.11.0, Playwright 1.64.0, and headless Chrome.

## Backend

- `npm test` and `npm run test:coverage` passed 29 API tests. The persistence and concurrent-writer cases use temporary file-backed SQLite databases.
- The API modules exercised by the suite reached **96.03% line**, **96.14% branch**, and **95.19% function** coverage.
- The suite verifies registration, password storage, JWT enforcement, role checks, search filters, unique event codes, booking price snapshots, persistence across reconnects, competing inventory writes, rollback on failed writes, cancellation ownership and timing, and exact seat restoration.
- The typed catalog cases verify kind filtering, movie metadata, independent showtime inventory, and migration of existing bookings. The seed command inserted two accounts and twelve listings into a fresh database. A second run added zero accounts and zero listings. Seeding the earlier local database added six screenings.
- The OAuth suite verifies the authorization URL and PKCE parameters, cookie binding, state, nonce, grant expiry and single use, verified email requirements, and safe handling of an existing account with the same email.
- The compiled server passed API health, demo login, and listing checks. Node 24 reports an experimental warning when loading its built-in SQLite module.

## Browser

`npm run test:e2e` passed ten tests against a separately seeded API and a real Chromium browser.

- Registration, venue and price filtering, sign-out, and sign-in through the form.
- Two-ticket booking, the displayed total, calendar file download, persisted history after reload, and cancellation.
- Admin event creation, seat addition, a customer booking during an admin edit, deletion, and cancellation of the retained booking.
- Phone-width rendering without horizontal overflow, and disabled booking for a sold-out event.
- Selection and booking of a specific movie showtime, its calendar end time, and independent Live Events and Movies catalogs.
- Google authorization return to the intended movie checkout with a mocked consent flow.
- Admin publication of a movie with runtime, title code, venue, and price.
- Saving and removing curated movie picks, retaining them across reloads, and filtering to saved picks.
- Opening studio stills and cast details before the third-party player loads, selecting another character image, and restoring keyboard focus after closing the preview.
- Opening King's official title reveal and retaining the direct studio and video links when embedded media is blocked.

A separate Chromium smoke check with the actual frontend and API used a mock consent page on a different origin to verify that OAuth cookies and the exchange work on a browser redirect. Live Google sign-in requires a configured Google OAuth client. The local production build decoded all four studio card images and loaded each official video to a playable state in Chromium. Desktop and mobile screens were inspected in Chrome. See the [screenshots](screenshots/).

## Build and contract

- `npm run check` passed TypeScript checks for both services.
- `npm run build` compiled the API and produced the Vite production frontend.
- The [OpenAPI contract](openapi.yaml) passed OpenAPI 3.1 schema and reference validation. A separate check matched 38 live HTTP responses against the documented schemas across all 18 operations.

## Test-first history

| Area | Failing specifications | Passing implementation |
| --- | --- | --- |
| Authentication | `6ec7ecf` | `73b581c` |
| Event catalog | `17d8088` | `148261c` |
| Booking and cancellation | `68f7b78` | `3da6e70` |
| Movie screenings | `6980cec` | `96a19ed` |
| Google sign-in | `4789418` | `a755015` |

After the booking tests passed, reservations, cancellations, and admin additions were refactored to share the inventory write. The API suite and coverage were rerun afterward.

The [backend test sources](../server/test/) and [browser test sources](../e2e/) are included in the repository.
