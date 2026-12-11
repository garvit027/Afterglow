# Afterglow

Afterglow books **live events and movie screenings**. Guests can compare listings, choose a live venue section or numbered cinema seats, review a price from the server, and finish with a UPI or card test payment. My Bookings separates upcoming, past, and cancelled reservations and offers offline records and calendar downloads. Admins can search and filter inventory, publish or edit listings, preview the effect of adding seats, and remove listings from discovery.

**On your radar** is a curated movie watchlist featuring Avengers: Doomsday, Dune: Part Three, Ramayana: Rise of a Legend, and King. Open **Details** for studio stills, posters, and character artwork, or play the official video from the card. King uses Red Chillies Entertainment’s title reveal. Saved picks stay in your browser. [Disney](https://movies.disney.com/avengers-doomsday) · [Warner Bros.](https://www.dunemovie.com/gallery/) · [Sony Pictures](https://ramayanariseofalegend.com/synopsis/) · [Prime Focus Studios](https://www.primefocusstudios.com/news/rama-unveiled) · [Red Chillies Entertainment](https://www.redchillies.com/movies/king)

The trailer player loads from YouTube on request. Each preview includes a direct link to the official upload and a link to the film site for visitors whose browser blocks embedded media. [Marvel Entertainment](https://www.youtube.com/watch?v=Wb8Tq_HD4E8) · [Warner Bros.](https://www.youtube.com/watch?v=uJqaGLmZpGo) · [World of Ramayana](https://www.youtube.com/watch?v=1zip1rNaNYs) · [Red Chillies Entertainment](https://www.youtube.com/watch?v=Uu2QK9Z9X5E)

The app uses React, Tailwind CSS, and Vite on the frontend, and TypeScript, Express, and file-backed SQLite on the backend. Each booking records its confirmed total and selected section or seat numbers. The API checks availability and records the booking in a single transaction. Cancelling a booking returns its inventory.

## From discovery to reservation

1. Search by name, venue, category, or code. Apply date and price filters, remove them individually, and sort the results. Open a live event's details to see its schedule, venue, and starting price.
2. Choose a live section and ticket quantity, or select a movie showtime and numbered seats. The stage or screen marker gives the map its orientation. On the cinema map, arrow keys move between available seats and Space or Enter toggles a choice.
3. Select **Review booking** to check the schedule, seat or section allocation, price per ticket, and total. The quote expires after five minutes or when the event starts, whichever comes first. Afterglow asks for another review if the price, schedule, or availability changes before payment.
4. Select **Continue to payment** to set aside the exact seats or section tickets for five minutes, or until the event starts. Choose UPI or card and complete a test payment. The hold becomes a reservation after payment is verified. An expired, cancelled, or declined hold releases its tickets. The local simulator lets you choose approval or decline without entering payment details.
5. Download the reservation record or calendar entry from confirmation or **My Bookings**. Cancel eligible reservations before the event begins. Their records stay in history and their tickets become available again.

The demo maps are schematic layouts generated from each listing's inventory. Live tickets admit the guest to a section. Cinema tickets reserve individual seats for the chosen showtime. The protected catalog shows the current listings and inventory after sign-in.

## Run locally

You need **Node.js 24 or later** and its bundled npm. Use `nvm use` if you manage Node with nvm.

```sh
npm run setup
node -e 'console.log("JWT_SECRET=" + require("node:crypto").randomBytes(32).toString("hex"))' > server/.env
npm run seed
npm run dev
```

Open [Afterglow](http://127.0.0.1:5173). Vite proxies `/api` to Express on port 3000. The API health check is at [`/api/health`](http://127.0.0.1:3000/api/health). SQLite creates `server/data/afterglow.sqlite` on first use. To start without demo data, skip the seed command.

The seed command adds six live events and six screenings across three films, dated relative to the day it runs. It also creates the demo accounts below. Run it again on an earlier installation to add the screenings while preserving existing bookings and seat counts. The sign-in dialog includes shortcuts for both accounts.

| Role | Email | Password |
| --- | --- | --- |
| Guest | `guest@afterglow.test` | `AfterglowGuest123!` |
| Admin | `admin@afterglow.test` | `AfterglowAdmin123!` |

Use the demo credentials only with a local demo database. Public registration always creates a guest account.

### Enable Google sign-in

1. Create a **Web application** OAuth client in Google Cloud and configure its consent screen. Add your Google account as a test user if the consent screen is in testing mode. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)
2. Register the exact authorized redirect URI. For the built local app, use `http://127.0.0.1:3000/api/auth/oauth/google/callback`. For Vite development, use `http://127.0.0.1:5173/api/auth/oauth/google/callback`.
3. Add these values to `server/.env` alongside the existing `JWT_SECRET`. Use the URI that matches the frontend origin you open, and restart the API.

   ```dotenv
   GOOGLE_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your-web-client-secret
   GOOGLE_REDIRECT_URI=http://127.0.0.1:3000/api/auth/oauth/google/callback
   ```

The sign-in dialog shows Google when the provider is configured. Google accounts receive the customer role. If a password account already uses the same email address, sign in with your password. For deployment use an HTTPS callback on your app’s public origin and keep the client secret on the server. [Google OAuth web server flow](https://developers.google.com/identity/protocols/oauth2/web-server)

### Test UPI and card payments

The default local gateway simulates UPI and card payments. Choose the method and approve or decline the test outcome. Checkout uses **₹85 per $1 as a fixed demo rate** to show the INR payment amount alongside the USD catalog total.

To use Razorpay's hosted sandbox, generate a Test Mode key pair in the merchant dashboard, enable automatic capture for the test integration, and add the credentials to `server/.env`. Restart the API. The key ID must start with `rzp_test_`. Keep the secret in the server environment. [Razorpay Standard Checkout setup](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/)

```dotenv
RAZORPAY_KEY_ID=rzp_test_yourtestkey
RAZORPAY_KEY_SECRET=your_test_secret
```

At hosted checkout, use `success@razorpay` or `failure@razorpay` for test UPI or select a card from Razorpay's published test card list. Razorpay requires an order total of at least ₹1. Afterglow verifies the callback and captured amount through the gateway. Late captures leave the hold expired. Use the Test Mode dashboard to inspect any late test transaction. [Razorpay test UPI and card details](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/#2-test-integration) · [Orders API](https://razorpay.com/docs/api/orders/create/)

### Run the services separately

Run `npm --prefix server run dev` and `npm --prefix web run dev` in separate terminals. Use `server/.env` or process environment variables to set `JWT_SECRET`, `DATABASE_PATH`, `HOST`, and `PORT`. Set `API_PROXY_TARGET` for the Vite process when changing the API address.

### Build and preview

```sh
npm run build
npm --prefix server start
```

Open [the production build](http://127.0.0.1:3000). Express serves the built frontend and the API from the same origin. A deployed instance needs a writable persistent volume for its SQLite database.

## Assessment links

- [Architecture and requirement traceability](docs/architecture.md)
- [OpenAPI 3.1 contract](docs/openapi.yaml)
- [Test report](docs/test-report.md)
- [Codex chat history](prompts/)

## Verify

```sh
npm run check
npm test
npm run test:coverage
npx playwright install chromium
npm run test:e2e
```

The API tests create temporary SQLite files and cover the booking rules over HTTP. The browser tests start both services on separate ports with a freshly seeded temporary database. To use a locally installed Chromium-family browser, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its executable path.

Git history records failing backend specifications before their corresponding implementations. Run `git log --reverse --format='%h %s'` to see the sequence. The final test report includes the results and coverage from the verified revision.

## Screenshots

### Live event discovery

![Afterglow event catalog on desktop](docs/screenshots/catalog.webp)

![Upcoming events sorted by price with an applied price filter](docs/screenshots/discovery-filters.webp)

![Neon Nights event details with venue, schedule, and starting price](docs/screenshots/event-details.webp)

### Movies and showtimes

![Afterglow cinema home and personalised movie watchlist](docs/screenshots/movies.webp)

![Film preview with an official movie still, trailer control, and featured cast](docs/screenshots/film-preview.webp)

![Grouped screenings with selectable showtimes](docs/screenshots/showtimes.webp)

### Checkout and booking management

![Live event venue sections with the Front Row selected](docs/screenshots/live-sections.webp)

![Movie showtime seat map with occupied and selected seats](docs/screenshots/movie-seats.webp)

![Checkout review with selected live section, price, and reservation total](docs/screenshots/checkout-review.webp)

![Test UPI checkout with a five-minute payment hold and INR total](docs/screenshots/test-payment.webp)

![Booking confirmation with test payment and reservation references](docs/screenshots/confirmation.webp)

![My Bookings filtered to upcoming reservations](docs/screenshots/booking-history.webp)

<img src="docs/screenshots/mobile-seats.webp" width="390" alt="Movie showtime seat map on a phone"> <img src="docs/screenshots/mobile-payment.webp" width="390" alt="Movie seats held for a test card payment on a phone">

### Admin inventory

![Afterglow admin event management](docs/screenshots/admin.webp)

![Admin seat addition with a preview of current and projected availability](docs/screenshots/admin-seats.webp)

### Mobile discovery

<img src="docs/screenshots/mobile.webp" width="390" alt="Afterglow catalog on a phone">

## My AI Usage

OpenAI Codex assisted with the assessment in a primary chat and delegated work sessions for the API, frontend, technical specifications, Google sign-in, and movie screenings. Codex turned the brief into test cases, wrote and revised the implementation, drafted the OpenAPI contract, and drove browser verification. The Git co-author trailers mark AI-assisted commits. The original conversation messages are retained in [`prompts/`](prompts/) with local path and personal information redaction.

OpenAI ImageGen generated the live-event and fictional screening artwork shipped with the demo, including the concert and theatre hero images. Codex sourced the film previews from the studios’ public promotional pages and verified official video and image URLs. The chat records include the earlier watchlist art exploration.

### Workflow reflection

AI made it faster to explore the UI and turn the assessment requirements into test cases. The checkout iterations used tests to pin down what happens when inventory or price changes during review, a confirmation response is lost, or a payment finishes after the hold expires. Browser checks against a real SQLite-backed server also exposed a focus restoration issue that was missed during code inspection. The history and test report make those decisions and results reproducible.
