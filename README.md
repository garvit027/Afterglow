# Afterglow

Afterglow books **live events and movie screenings**. For a live event, guests choose a venue section and ticket count. For a movie, they choose a cinema showtime and numbered seats. Both support calendar downloads and booking history. Admins can publish and edit listings, add seats, and remove listings from discovery.

**On your radar** is a curated movie watchlist featuring Avengers: Doomsday, Dune: Part Three, Ramayana: Rise of a Legend, and King. Open **Details** for studio stills, posters, and character artwork, or play the official video from the card. King uses Red Chillies Entertainment’s title reveal. Saved picks stay in your browser. [Disney](https://movies.disney.com/avengers-doomsday) · [Warner Bros.](https://www.dunemovie.com/gallery/) · [Sony Pictures](https://ramayanariseofalegend.com/synopsis/) · [Prime Focus Studios](https://www.primefocusstudios.com/news/rama-unveiled) · [Red Chillies Entertainment](https://www.redchillies.com/movies/king)

The trailer player loads from YouTube on request. Each preview includes a direct link to the official upload and a link to the film site for visitors whose browser blocks embedded media. [Marvel Entertainment](https://www.youtube.com/watch?v=Wb8Tq_HD4E8) · [Warner Bros.](https://www.youtube.com/watch?v=uJqaGLmZpGo) · [World of Ramayana](https://www.youtube.com/watch?v=1zip1rNaNYs) · [Red Chillies Entertainment](https://www.youtube.com/watch?v=Uu2QK9Z9X5E)

The app uses React, Tailwind CSS, and Vite on the frontend, and TypeScript, Express, and file-backed SQLite on the backend. Each booking records its confirmed total and selected section or seat numbers. The API checks availability and records the booking in a single transaction. Cancelling a booking returns its inventory.

## Choose a section or seat

- For a live event, use the venue map or section list to compare prices and availability, then choose a ticket quantity. The demo sections use open seating within the selected area.
- For a movie, choose a showtime and tap the seats you want. The screen marker gives their orientation. The seat map distinguishes recommended, occupied, and selected seats.
- The map shows availability when it loads. Confirmation checks the selection again and refreshes the map if another customer booked it first. Confirmation and **My Bookings** display the reserved section or seat numbers.

The demo maps are schematic layouts generated from each listing’s inventory.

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

### Movies and showtimes

![Afterglow cinema home and personalised movie watchlist](docs/screenshots/movies.webp)

![Film preview with an official movie still, trailer control, and featured cast](docs/screenshots/film-preview.webp)

![Grouped screenings with selectable showtimes](docs/screenshots/showtimes.webp)

### Checkout and booking management

![Live event venue sections with the Front Row selected](docs/screenshots/live-sections.webp)

![Movie showtime seat map with occupied and selected seats](docs/screenshots/movie-seats.webp)

<img src="docs/screenshots/mobile-seats.webp" width="390" alt="Movie showtime seat map on a phone">

![Afterglow confirmation with booking details and calendar download](docs/screenshots/confirmation.webp)

### Admin inventory

![Afterglow admin event management](docs/screenshots/admin.webp)

### Mobile discovery

<img src="docs/screenshots/mobile.webp" width="390" alt="Afterglow catalog on a phone">

## My AI Usage

OpenAI Codex assisted with the assessment in a primary chat and delegated work sessions for the API, frontend, technical specifications, Google sign-in, and movie screenings. Codex turned the brief into test cases, wrote and revised the implementation, drafted the OpenAPI contract, and drove browser verification. The Git co-author trailers mark AI-assisted commits. The original conversation messages are retained in [`prompts/`](prompts/) with local path and personal information redaction.

OpenAI ImageGen generated the live-event and fictional screening artwork shipped with the demo, including the concert and theatre hero images. Codex sourced the film previews from the studios’ public promotional pages and verified official video and image URLs. The chat records include the earlier watchlist art exploration.

### Workflow reflection

AI made it faster to explore the UI and draft a thorough set of requirements and tests. The most important verification came from running the system against a real SQLite file and checking the browser flows. Writing the booking constraints as test cases first made the expected behavior concrete for race conditions, repeated cancellation, and event price changes. The history and tests show the decisions behind the implementation and give the reviewer a reproducible way to check them.
