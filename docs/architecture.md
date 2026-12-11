# Architecture and acceptance criteria

Afterglow is a React single-page application backed by an Express REST API. The browser handles discovery, booking forms, and event management. The API authorizes requests, validates input, and applies inventory changes to SQLite. The local database stores accounts, events, and booking history across restarts.

## Identity and access

- Registration creates a customer account. Administrator accounts are provisioned on the server.
- Passwords are salted and hashed with scrypt. Sign-in uses the normalized email address and returns an HS256 JWT with an eight-hour expiration. The browser sends it as an `Authorization: Bearer` header on protected routes.
- Signed-in customers and administrators can discover events and book tickets. The API checks the current account for each protected request and requires administrator access for event creation, updates, deletion, and seat additions.
- Booking history is scoped to the signed-in account. Cancellation requires booking ownership, including when the caller is an administrator.

Google sign-in uses authorization code flow with PKCE, a browser-bound state challenge, and ID-token nonce verification. The provider verifies the ID token server-side and uses the Google subject as the external identifier. An identity record maps the provider and subject to an Afterglow account. Existing password accounts continue to use their password, including when a Google profile has a matching email. The callback returns to the app with a short-lived, single-use exchange cookie. Completing the exchange issues the same Afterglow session used by password sign-in. [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)

The provider interface owns authorization redirects and code verification. The exchange and account lookup are shared so another provider can be added without a separate booking-account model.

## Events and search

An event has a generated ID, a unique event code, a name, a venue, a category, a starting instant, a ticket price, and an available-seat count. Optional description and artwork fields enrich the event display. The API stores starting instants in UTC, and the browser displays them in the viewer's time zone.

The event row represents one bookable occurrence. A live event and a movie screening share inventory and cancellation rules. A movie screening can carry its runtime and a `titleCode` shared by its other showtimes. The movie catalog groups by this code while keeping each showtime's venue, price, and availability independent. Rows from earlier versions receive the `live` kind during database initialization.

The cinema watchlist uses a typed catalog of credited studio imagery, cast details, and official video IDs, with saved film IDs stored locally in the browser. Film details open on a still. A Watch action loads the privacy-enhanced YouTube player and closing the preview removes it. Each film includes direct source links for when external media is unavailable. Bookable showtimes and seat counts come from SQLite.

Discovery shows events that start in the future, ordered by start time. Sold-out events remain visible so users can see why booking is unavailable. Search combines supplied filters, with case-insensitive text matching and inclusive date and price bounds. The API interprets date-only bounds in UTC. The form sends the start or end of the selected day in the viewer's time zone as an explicit instant. Administrators can include past events in the management view.

Event deletion removes the event from discovery and prevents new bookings. Existing booking records and their event association are retained. The event's code remains reserved, and owners can still cancel eligible bookings before the event starts.

## Inventory and booking

1. Booking requires a positive whole ticket count. Within one database transaction, the API checks the event start and current availability, subtracts the requested seats, and writes a confirmed booking.
2. Each booking records its owner, event, ticket count, total price, timestamp, and status. Money calculations use integer cents, and the recorded total is preserved when the event price changes.
3. Cancellation requires a confirmed booking owned by the caller and an event that still starts in the future. One transaction marks the booking cancelled and restores exactly its ticket count. A second attempt leaves the booking and inventory unchanged.
4. The administrator's **Add seats** action increments current availability. Setting availability through an event update assigns a new current count. The API caps the sum of available seats and seats on confirmed bookings at one million, leaving enough capacity for every eligible cancellation.
5. SQLite enforces event-code uniqueness and foreign keys. Inventory writes acquire the SQLite writer lock with `BEGIN IMMEDIATE` before reading availability, so competing requests cannot reserve the same seats. The browser updates availability from the API response and displays a recoverable error when a request is rejected.

### Venue sections and cinema seats

The layout endpoint returns a schematic for each listing. A live event offers Standing Floor, Front Row, and Balcony. The floor uses the listing price, with premiums of 35% for Front Row and 15% for Balcony, subject to the ticket-price limit. Each section tracks its available capacity. A screening presents ten numbered seats per full row, with seat IDs scoped to the individual showtime. The API returns up to eight rows at a time.

Choosing a section or seat updates the booking form. The reservation takes effect when the booking transaction commits. The API checks that the selection matches the listing type and rechecks availability inside that transaction. It takes the section or screening price from the current listing data, writes the booking and its selection, and reduces inventory together. A competing reservation can succeed for a seat only once. Stale requests receive a conflict response and can refresh the layout.

The quantity-only API remains available at the listing price and shares the same inventory. Accounting for quantity-only bookings keeps layout availability aligned with the listing total. Eligible cancellations restore the original section capacity or specific seats. The public booking preserves the customer's original selection and price after cancellation. Bookings made before layouts were introduced release their original ticket count through the same API.

Administrators can add seats or set available inventory. Cinema inventory stores unavailable seats as compact ranges, and layout reads materialize a single page under a consistent database snapshot. A reduction marks open positions unavailable and keeps confirmed selections and seat labels intact. Added seats reopen removed positions before extending the map. Changing between live and movie listings is allowed once all confirmed bookings with a section or seat choice have been cancelled. Existing booking history keeps its selection in the format captured at booking.

### Checkout review

After choosing tickets, the browser requests a checkout quote. The API uses the same pricing and availability rules as booking to compute the total in cents and returns the exact selection with a snapshot of the event. The quote belongs to the signed-in account and the individual event or showtime. The review window lasts up to five minutes and ends at the event start if it comes sooner. Quoting leaves inventory available, and checkout requires no payment information.

Confirmation sends the quote ID. The API checks the quote owner, event, deadline, selection, and current total under the SQLite writer lock. A changed name, venue, start time, or listing type requires a new review. A changed price also requires a new review, even if it decreased. When the section or seats have been claimed, the customer can return to the layout and choose again. The booking and redeemed quote link commit together.

If a confirmation response is interrupted, retrying the same quote returns the original booking ID with its current status and event availability, including after cancellation, expiry, or archival. The server retains the redeemed link for replay and clears its temporary quote details. On later quote creation, the server gradually removes unredeemed quotes that expired more than 24 hours earlier. Direct API reservations remain available for callers that supply a quantity and optional selection.

## Acceptance and verification

### Account and authorization

- A user can register, sign in, sign out, and use a valid token to reach protected routes.
- Invalid credentials, expired tokens, and missing tokens are rejected. A customer cannot invoke administrator operations or cancel another user's booking.

### Discovery and event management

- The event catalog works on desktop and mobile and offers text, category, date, and price filters.
- An administrator can create an event, edit its details, add inventory, and remove the event. Creating or updating a duplicate event code fails with a specific error.
- Listing and search omit events that have already started. Booking controls are disabled for sold-out events and events that have started.

### Booking and cancellation

- Choosing a valid ticket quantity displays the expected total, confirms the booking, reduces availability, and adds the booking to **My Bookings**.
- Zero, fractional, excessive, and invalid ticket counts fail without changing inventory. Booking an event at or after its start also fails.
- An eligible booking can be cancelled once. Cancelled bookings remain in the history and release their seats. Another user's cancellation attempt and an attempt after the start leave both records unchanged.
- Pricing remains stable for recorded bookings. Concurrent requests and reopening the SQLite file are covered by backend tests.
- Checkout shows an authoritative total before the customer confirms. Expired quotes, price changes, and unavailable seats cannot create a booking. Replaying a successful confirmation returns the same booking and leaves inventory unchanged.
- A customer can reserve in an available live section at the displayed tier price or select distinct available seats on a cinema map. Confirmation and **My Bookings** show the reserved section or seats.
- The layout reflects competing bookings, quantity-only purchases, and eligible seat releases. A confirmed seat remains occupied after inventory edits. Each screening has independent seat availability, even when it shares a film title with another showtime.

The [OpenAPI contract](openapi.yaml) gives request shapes, response codes, filters, and authorization requirements. The [backend tests](../server/test/) exercise the API and database together. The [README](../README.md) gives local setup and the verification commands.
