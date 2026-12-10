# Assessment test report

Verified on December 10, 2026 with Node.js 24.14.1, npm 11.11.0, Playwright 1.64.0, and headless Chrome.

## Backend

- `npm test` and `npm run test:coverage` passed 20 HTTP integration tests. The persistence and concurrent-writer cases use temporary file-backed SQLite databases.
- The API modules exercised by the suite reached **97.83% line**, **95.24% branch**, and **97.14% function** coverage.
- The suite verifies registration, password storage, JWT enforcement, role checks, search filters, unique event codes, booking price snapshots, persistence across reconnects, competing inventory writes, rollback on failed writes, cancellation ownership and timing, and exact seat restoration.
- The seed command inserted two accounts and six events into a fresh database. A second run added zero accounts and zero events.
- The compiled server passed API health, demo login, and listing checks. Node 24 reports an experimental warning when loading its built-in SQLite module.

## Browser

`npm run test:e2e` passed four tests against a separately seeded API and a real Chromium browser.

- Registration, venue and price filtering, sign-out, and sign-in through the form.
- Two-ticket booking, the displayed total, calendar file download, persisted history after reload, and cancellation.
- Admin event creation, seat addition, a customer booking during an admin edit, deletion, and cancellation of the retained booking.
- Phone-width rendering without horizontal overflow, and disabled booking for a sold-out event.

Desktop and mobile screens were inspected in Chrome. See the [screenshots](screenshots/).

## Build and contract

- `npm run check` passed TypeScript checks for both services.
- `npm run build` compiled the API and produced the Vite production frontend.
- The [OpenAPI contract](openapi.yaml) passed OpenAPI 3.1 schema and reference validation. A separate check matched 31 live HTTP responses against the documented success and error schemas across all 14 operations.

## Test-first history

| Area | Failing specifications | Passing implementation |
| --- | --- | --- |
| Authentication | `6ec7ecf` | `73b581c` |
| Event catalog | `17d8088` | `148261c` |
| Booking and cancellation | `68f7b78` | `3da6e70` |

After the booking tests passed, reservations, cancellations, and admin additions were refactored to share the inventory write. The API suite and coverage were rerun afterward.

The [backend test sources](../server/test/) and [browser test sources](../e2e/) are included in the repository.
