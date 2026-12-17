# Redrive

**A self-hosted webhook inbox that never loses an event.** Redrive gives every integration a unique URL. It captures each incoming webhook byte-for-byte, verifies its signature, and forwards it to your services. It retries failures with backoff and lets you inspect and **redrive** any delivery later.

Built with the MERN stack (MongoDB, Express, React, Node.js) for the Frigga Cloud Software Developer Intern assessment.

![Inbox](docs/screenshots/inbox.png)

## The problem

Webhooks such as payment events, Git pushes, and order updates are fire-and-forget. If your service is down, slow, or has a bug when one arrives, the event is often gone. It can also be hard to tell whether it arrived, whether the signature was valid, or why processing failed.

Redrive sits between providers and your services:

```
Provider ──► Redrive /in/:token ──► store raw bytes + verify signature ──► queue ──► your service(s)
                                                                               │
                                              retry with backoff ◄── failure ──┘
                                              dead-letter + one-click redrive when retries run out
```

## Features

| Area | What works |
|---|---|
| **Capture** | Unique ingest URL per source, exact raw-byte storage (up to 256 KB), headers, and source IP. Any method (`POST`, `PUT`, …) is accepted. |
| **Verification** | HMAC-SHA256 (GitHub-style `x-hub-signature-256`) and [Standard Webhooks](https://www.standardwebhooks.com/) with timestamp tolerance. Invalid signatures are stored for inspection but **never forwarded**. |
| **Deduplication** | An optional provider delivery-ID header (for example `x-github-delivery`) marks repeats as duplicates without creating new deliveries. |
| **Delivery engine** | MongoDB-backed queue with atomic claims, expiring leases, exponential backoff with jitter, bounded attempts, a dead-letter state, and recovery of interrupted fan-out. |
| **Recovery** | Redrive a single delivery, all deliveries for an event, or every dead delivery for a destination. You can also retry now or cancel. |
| **Destinations** | Fan-out to multiple targets, outbound Standard Webhooks signing, timeouts, no redirect following, pause/resume, and auto-pause after repeated failures. |
| **Live UI** | Overview, Inbox, event detail with an attempt timeline, Needs Attention, and source/destination management. Updates arrive through Server-Sent Events, with polling as a fallback. |
| **Built-in simulator** | **Send test webhook**, **Tampered signature**, and **Duplicate delivery** buttons send real signed HTTP requests through the public ingest URL. |
| **Security** | Single owner account, bcrypt password, HTTP-only `SameSite=Strict` JWT cookie, Helmet headers, rate limits, Zod validation, consistent error shape with request IDs, and SSRF guard on destinations. |

## Technologies

- **MongoDB** with **Mongoose 9**: data storage, the job queue, TTL retention, and partial unique indexes for idempotency
- **Express 5** on **Node.js 24**: REST API, raw-body ingestion, delivery worker, and SSE stream
- **React 18**, **React Router 7**, **TanStack Query 5**, and **Vite 8**: single-page UI
- **Zod 4** validation, **Pino** logging, **Helmet**, and **express-rate-limit**
- **Vitest**, **Supertest**, and **mongodb-memory-server** for tests; **ESLint** and **GitHub Actions** CI

## Architecture

```mermaid
flowchart LR
  P[Webhook provider<br/>GitHub, Stripe, curl…] -->|POST /in/:token| I[Ingest route<br/>raw bytes, signature, dedupe]
  I --> E[(events)]
  I --> D[(deliveries)]
  W[Delivery worker<br/>atomic claim + lease] --> D
  W -->|signed POST| R[Your service]
  R -->|2xx / 5xx / timeout| W
  W -->|backoff or dead-letter| D
  UI[React app] <-->|REST + cookie| A[Express API]
  A --> E & D
  A -->|SSE change events| UI
```

```
client/            React app (pages, API wrapper, styles, component tests)
server/src/
  app.js           Middleware, error handler, health check, route mounting
  modules/         ingest.js (public /in/:token) and routes.js (authenticated /api)
  engine/          claim.js (atomic lease), worker.js (retry/backoff/dead-letter), sender.js (outbound HTTP)
  lib/             signatures, backoff, URL guard, validation, sample webhooks, event bus
  models/          Mongoose schemas and indexes
  scripts/         seed, reset, temporary-memory demo
server/test/       unit and integration tests
tools/receiver/    local demo destination, sender, and traffic generator
scripts/setup.js   one-command .env generator
docs/              architecture, API reference, decisions, screenshots, Code0 records
```

More detail is in [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md), and [docs/decisions.md](docs/decisions.md).

## Setup and installation

> **New to the project? Follow [HOW-TO-RUN.md](HOW-TO-RUN.md).** It walks from installing Node.js to watching webhooks arrive live, with troubleshooting. **To understand every page and design decision, read [docs/PROJECT-GUIDE.md](docs/PROJECT-GUIDE.md).**

**Requirements:** Node.js **20.19 or newer** (24 recommended) and npm. Docker is not required.

```bash
git clone https://github.com/PARZIVALPRIME/Redrive.git
cd Redrive
npm install
```

## Running the application

### Option A — zero configuration (recommended for a quick look)

```bash
npm run dev:memory
```

This starts a temporary MongoDB server, seeds demo data, and runs the API (`:4000`), web app (`:5173`), and local demo receiver (`:4100`). The first run downloads the MongoDB binary once.

Open **http://localhost:5173** and sign in with the email and password printed in the terminal. Without a `.env` file, those are `owner@example.com` / `redrive-local-demo-password`. Data is discarded when you press Ctrl+C.

### Option B — persistent MongoDB (local or Atlas)

```bash
npm run setup                     # creates .env with generated secrets and prints your sign-in password
# For MongoDB Atlas, configure its URI (and allow this computer in Network Access):
#   npm run setup -- --force --mongo "mongodb+srv://USER:PASSWORD@cluster.example.mongodb.net/redrive"
npm run seed                      # first run only; clears Redrive collections and loads demo data
npm run dev
```

For Atlas, add your current IP under **Network Access → IP Access List**. If the API cannot reach MongoDB, it exits with a message explaining what to check. A `MONGODB_URI` set in the shell or system environment takes precedence over the value in `.env`. For a database-free run, use Option A instead of `seed` and `dev`.

`npm run setup` sets `ALLOW_PRIVATE_DESTINATIONS=true` so the bundled `localhost` receiver works. **Set it to `false` for anything internet-facing.**

## Demo walkthrough (about 3 minutes)

1. **Overview**: show the 24-hour stats and destinations.
2. **Inbox → Send test webhook**: a real signed request goes to the ingest URL. The new row highlights and appears without a refresh.
3. **Open the event**: it has two destinations. **Local app** succeeds immediately. **Flaky service** returns 503, then 503, then 200. Watch the attempt timeline update live as the backoff retries run.
4. **Sources → Git host → Tampered signature**: the event is stored with signature **failed** (HTTP 401) and is never forwarded.
5. **Duplicate delivery**: the same provider delivery ID is sent twice. The second request is marked **duplicate** and creates no deliveries.
6. **Needs attention**: redrive a dead-lettered delivery and watch it succeed.
7. **Catch webhooks from anything**: copy the **Catch-all** URL and post to it:
   ```bash
   curl -X POST "http://localhost:5173/in/<token>" -H "content-type: application/json" -d "{\"hello\":\"world\"}"
   ```
8. **Continuous traffic**: in a second terminal, run `npm run demo:traffic`. It sends a realistic mix of signed, unsigned, tampered, and duplicate webhooks until stopped.

To show retries exhausting and redrive, run `npm run receiver:mode -- fail`, send a webhook, wait for it to become **dead**, run `npm run receiver:mode -- ok`, then click **Redrive**.

### Receiving real webhooks from GitHub or another provider

Providers need a public HTTPS URL. Expose the API port with a tunnel, for example `ngrok http 4000` or `cloudflared tunnel --url http://localhost:4000`:

1. In Redrive, create a source with **HMAC SHA-256** and a secret you choose. Set the deduplication header to `x-github-delivery`.
2. In GitHub, go to **Repository → Settings → Webhooks → Add webhook**. Set **Payload URL** to `https://<tunnel-host>/in/<token>`, **Content type** to `application/json`, and **Secret** to the same secret.
3. Push a commit or click **Redeliver** in GitHub; the event appears live in the Inbox.

A tunnel exposes the whole API port, but management routes still require sign-in. Change the default owner password first, and stop the tunnel after the demo.

## Screenshots

| Overview | Event detail (live retries) |
|---|---|
| ![Overview](docs/screenshots/overview.png) | ![Event detail](docs/screenshots/event-detail.png) |
| **Needs attention** | **Sources & simulator** |
| ![Needs attention](docs/screenshots/needs-attention.png) | ![Sources](docs/screenshots/sources.png) |

## Testing

```bash
npm test         # server unit + integration tests, client component tests
npm run lint
npm run build
```

Integration tests use a throwaway in-memory MongoDB and real HTTP. They cover:

- byte-exact capture and the automatic delivery
- authentication and cookie flags
- invalid signatures that are stored but not forwarded
- duplicate detection
- two concurrent claimers never taking the same job
- expired-lease reclaim and rejection of stale-owner writes
- fan-out crash recovery
- dead-letter redrive
- fail-then-succeed retries
- the owner-visible ingest URL
- the simulator's signed, tampered, and duplicate paths

CI runs the same checks on every push.

## AI development experience: Code0

> **To be completed by the author.** The assessment requires 3–5 real development activities using the [Code0 VS Code extension](https://marketplace.visualstudio.com/items?itemName=frigga.code0). Record each one in [docs/codezero/](docs/codezero/), then summarise them here. Include the prompt, how Code0 helped, what you checked yourself with tests, requests, or code reading, and the outcome.

| # | Task | How Code0 helped | What I verified independently | Outcome |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |

## Known limitations

- **Delivery is at least once.** A receiver may see the same `webhook-id` twice after a crash or lost lease and should deduplicate on it. Exactly-once delivery is not claimed.
- It is designed for a single owner on a local or trusted host, not as a hardened multi-tenant public service.
- Destination URLs are checked against private and loopback ranges on save and send, but DNS rebinding between check and connect is not fully prevented. Use egress controls in a real deployment.
- Secrets are excluded from API reads but are **not encrypted at rest** in MongoDB.
- The worker runs inside the API process. Claim/lease logic is atomic and tested with concurrent claimers, but multi-process deployments have not been load-tested.
- Delivery order and per-destination rate limits are not guaranteed.
- MongoDB TTL cleanup after 30 days is asynchronous, so it is not an exact deletion deadline.
- The demo receiver keeps its duplicate-ID memory in RAM; it is only a test fixture.
