# Assessment test report

Verified on December 12, 2026 with Node.js 24.14.1, npm 11.11.0, Playwright 1.64.0, and headless Chrome.

## Backend

- `npm test` and `npm run test:coverage` passed 69 backend tests. The persistence and concurrent-writer cases use temporary file-backed SQLite databases.
- The API modules exercised by the suite reached **97.59% line**, **94.90% branch**, and **97.27% function** coverage.
- The suite verifies registration, password storage, JWT enforcement, role checks, search filters, unique event codes, booking price snapshots, persistence across reconnects, competing inventory writes, rollback on failed writes, cancellation ownership and timing, and exact seat restoration.
- The typed catalog cases verify kind filtering, movie metadata, independent showtime inventory, and migration of existing bookings. The seed command inserted two accounts and twelve listings into a fresh database. A second run added zero accounts and zero listings. Seeding the earlier local database added six screenings.
- The layout cases verify section prices and capacity, unique numbered seats across competing reservations, exact seat and section restoration, compatibility with quantity-only bookings, cancellation and rollback, and pagination for a one-million-seat listing.
- Checkout cases cover server-priced quotes, ownership and listing scope, exact expiry, changed totals and event details, competing seat claims, concurrent confirmation, replay after cancellation or archive, cleanup, and rollback when redemption fails.
- Payment hold cases verify exact inventory protection and release, a five-minute deadline, concurrent confirmation, a frozen amount after admin edits, persisted test payment details, and free reservations.
- Razorpay tests inject provider responses for order recovery, signed callbacks, capture verification, amount and method mismatches, two-phase verification crossing the deadline, and capture recovery after a lost callback. Hosted merchant transactions require a Razorpay Test Mode key pair.
- A separate deterministic check ran 400 mixed booking, cancellation, and inventory and price edit operations to verify inventory totals and stable reservation selections.
- The OAuth suite verifies the authorization URL and PKCE parameters, cookie binding, state, nonce, grant expiry and single use, verified email requirements, and safe handling of an existing account with the same email.
- The compiled server passed API health, demo login, and listing checks. Node 24 reports an experimental warning when loading its built-in SQLite module.

## Browser

`npm run test:e2e` passed 18 tests against a separately seeded API and a real Chromium browser.

- Registration, venue and price filtering, sign-out, and sign-in through the form.
- Two-ticket booking, the displayed total, calendar file download, persisted history after reload, and cancellation.
- Admin inventory filters, event creation, seat projection and validation, a customer booking during an admin edit, removal, and cancellation of the retained booking.
- Phone-width rendering without horizontal overflow, and disabled booking for a sold-out event.
- Selection and booking of numbered seats for a specific movie showtime, the seats in booking history, the calendar end time, and independent Live Events and Movies catalogs.
- Google authorization return to the intended movie checkout with a mocked consent flow.
- Admin publication of a movie with runtime, title code, venue, and price.
- Saving and removing curated movie picks, retaining them across reloads, and filtering to saved picks.
- Opening studio stills and cast details before the third-party player loads, selecting another character image, and restoring keyboard focus after closing the preview.
- Opening King's official title reveal and retaining the direct studio and video links when embedded media is blocked.
- Selecting Front Row on the live venue map, reserving two tickets at the section price, and retaining the section in booking history.
- Recovering from a competing reservation on a phone, disabling the newly occupied seat, and completing the booking with another seat.
- Editing a quote before payment, recovering from a lost confirmation response against the same hold, and downloading an offline record.
- Requiring a fresh review when an administrator changes the price after checkout review.
- Sorting events, removing one applied filter, opening listing details, and restoring keyboard focus after closing the dialog.
- Filtering upcoming and cancelled reservations and downloading a record with the exact numbered seats.
- Recovering a movie seat hold after reload, protecting it from a competing booking, and saving the card test receipt in history and in the download.
- Releasing a declined UPI hold on a phone and reserving the same seat with a fresh test payment.

An earlier Chromium smoke check used a mock consent page on a different origin to verify OAuth cookies and exchange. Live Google sign-in requires a configured Google OAuth client. The previous studio-media check decoded all four card images and loaded each official video to a playable state in Chromium. This revision was visually inspected in Chrome, including test payment at widths of 320, 390, 768, and 1280 pixels. A separate Chrome test used a Razorpay checkout stub to verify the modal, card selection, proof forwarding, and pending-payment retry. See the [screenshots](screenshots/).

## Build and contract

- `npm run check` passed TypeScript checks for both services.
- `npm run build` compiled the API and produced the Vite production frontend.
- The [OpenAPI contract](openapi.yaml) passed OpenAPI 3.1 schema and reference validation across 25 operations. The payment update checked 28 responses from the running API across nine operations. The earlier seating revision checked 67 responses across its 19 operations.

## Test-first history

| Area | Failing specifications | Passing implementation |
| --- | --- | --- |
| Authentication | `6ec7ecf` | `73b581c` |
| Event catalog | `17d8088` | `148261c` |
| Booking and cancellation | `68f7b78` | `3da6e70` |
| Movie screenings | `6980cec` | `96a19ed` |
| Google sign-in | `4789418` | `a755015` |
| Venue sections and cinema seats | `79301d1` | `5458ca2` |
| Checkout quotes and retry safety | `f0b58e9` | `51103fe` |
| Test payment holds | `c3083ed` | `e06dfc3` |

After the booking tests passed, reservations, cancellations, and admin additions were refactored to share the inventory write. The API suite and coverage were rerun afterward.

The [backend test sources](../server/test/) and [browser test sources](../e2e/) are included in the repository.
