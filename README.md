# Afterglow

Afterglow is a full-stack event discovery and ticket booking app. Attendees can find upcoming events, reserve tickets, download a calendar entry, and manage bookings. Admins can publish and edit events, add seats, and remove events from the catalog.

The app uses React, Tailwind CSS, and Vite on the frontend, and TypeScript, Express, and file-backed SQLite on the backend. Tickets are reserved in an SQL transaction so competing bookings cannot oversell an event. Each booking keeps the total charged at reservation time.

## Run locally

You need **Node.js 24 or later** and its bundled npm. Use `nvm use` if you manage Node with nvm.

```sh
npm run setup
node -e 'console.log("JWT_SECRET=" + require("node:crypto").randomBytes(32).toString("hex"))' > server/.env
npm run seed
npm run dev
```

Open [Afterglow](http://127.0.0.1:5173). Vite proxies `/api` to Express on port 3000. The API health check is at [`/api/health`](http://127.0.0.1:3000/api/health). SQLite creates `server/data/afterglow.sqlite` on first use. To start without demo data, skip the seed command.

The seed command adds six events dated relative to the day it runs and creates the demo accounts below for a local walkthrough. Repeat runs preserve existing bookings and seat counts. The sign-in dialog includes shortcuts for both accounts.

| Role | Email | Password |
| --- | --- | --- |
| Guest | `guest@afterglow.test` | `AfterglowGuest123!` |
| Admin | `admin@afterglow.test` | `AfterglowAdmin123!` |

Use the demo credentials only with a local demo database. Public registration always creates a guest account.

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

### Event discovery

![Afterglow event catalog on desktop](docs/screenshots/catalog.webp)

### Checkout and booking management

![Afterglow confirmation with booking details and calendar download](docs/screenshots/confirmation.webp)

### Admin inventory

![Afterglow admin event management](docs/screenshots/admin.webp)

### Mobile discovery

<img src="docs/screenshots/mobile.webp" width="390" alt="Afterglow catalog on a phone">

## My AI Usage

OpenAI Codex assisted with the assessment in a primary chat and three delegated work sessions for the API, frontend, and technical specifications. Codex turned the brief into test cases, wrote and revised the implementation, drafted the OpenAPI contract, and drove browser verification. The Git co-author trailers mark AI-assisted commits. The original conversation messages are retained in [`prompts/`](prompts/) with local path and personal information redaction.

OpenAI ImageGen generated the original event artwork built into the demo. One prompt asked for a panoramic violet-lit concert with low-light space for the headline. The other requested a six-photo editorial contact sheet depicting a synthwave set, outdoor festival, basketball game, stage performance, design talk, and drum-and-bass session. The resulting visuals were prepared as optimized WebP assets in [`web/public/images/`](web/public/images/).

### Workflow reflection

AI made it faster to explore the UI and draft a thorough set of requirements and tests. The most important verification came from running the system against a real SQLite file and checking the browser flows. Writing the booking constraints as test cases first made the expected behavior concrete for race conditions, repeated cancellation, and event price changes. The history and tests show the decisions behind the implementation and give the reviewer a reproducible way to check them.
