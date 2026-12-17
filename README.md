# Redrive

**A self-hosted webhook inbox that never loses an event.** Redrive gives every integration a unique URL. It captures each incoming webhook byte-for-byte, verifies its signature, and forwards it to your services. It retries failures with backoff and lets you inspect and **redrive** any delivery later.

Built with the MERN stack (MongoDB, Express, React, Node.js) for the Frigga Cloud Software Developer Intern assessment.

> **Start here:** [SETUP.md](SETUP.md) (keys and step-by-step setup) · [Interview Handbook](docs/INTERVIEW-HANDBOOK.md) ([PDF](docs/Redrive-Interview-Handbook.pdf)) (how everything works)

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
| **Live public endpoint** | Optional ngrok tunnel exposing only `/in/...`, automatic GitHub webhook registration for real repository events, and automatic background traffic. A demo needs no clicks. |
| **Security** | Single owner account, bcrypt password, HTTP-only `SameSite=Strict` JWT cookie, Helmet headers, rate limits, Zod validation, consistent error shape with request IDs, and SSRF guard on destinations. |

## Technologies

- **MongoDB** with **Mongoose 9**: data storage, the job queue, TTL retention, and partial unique indexes for idempotency
- **Express 5** on **Node.js 24**: REST API, raw-body ingestion, delivery worker, and SSE stream
- **React 18**, **React Router 7**, **TanStack Query 5**, and **Vite 8**: single-page UI
- **Zod 4** validation, **Pino** logging, **Helmet**, and **express-rate-limit**
- **@ngrok/ngrok** SDK for the public webhook URL and the **GitHub REST API** for automatic webhook registration
- **Vitest**, **Supertest**, and **mongodb-memory-server** for tests; **ESLint** and **GitHub Actions** CI

A full explanation of every tool and why it was chosen is in the [Interview Handbook](docs/INTERVIEW-HANDBOOK.md#5-every-tool-we-used-and-why).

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

> **New to the project? Follow [SETUP.md](SETUP.md).** It explains which keys you need, where to get them, and every step from a fresh laptop to live webhooks. **To understand how everything works, read the [Interview Handbook](docs/INTERVIEW-HANDBOOK.md) ([PDF](docs/Redrive-Interview-Handbook.pdf)).**

**Requirements:** Node.js **20.19 or newer** (24 recommended) and npm. Docker is not required.

```bash
git clone https://github.com/GRahul9989/redrive-webhook-management.git
cd redrive-webhook-management
npm install
```

## Running the application

### Option A — local MongoDB, data kept between runs (recommended)

```bash
npm run setup        # once: creates .env with generated secrets and prints your sign-in password
npm run dev:local
```

This starts a **real MongoDB server** on `127.0.0.1:27017`, with data stored in `.data/mongodb`. It seeds demo data on the first run only, then starts the API (`:4000`), web app (`:5173`), and local demo receiver (`:4100`). Docker, Atlas, and a MongoDB install are not needed; the `mongod` binary is downloaded once. `npm run reset:local` wipes the data and reseeds it.

Open **http://localhost:5173** and sign in with the email and password from `.env`, which are also printed in the terminal. Without a `.env` file, use `owner@example.com` / `redrive-local-demo-password`.

`npm run dev:memory` is the same, but its data is discarded when you press Ctrl+C.

### Option B — MongoDB Atlas or another MongoDB server

```bash
npm run setup -- --force --mongo "mongodb+srv://<user>:<password>@<cluster-host>/redrive"
npm run seed         # first run only; clears Redrive collections and loads demo data
npm run dev
```

Add your current IP under **Network Access → IP Access List** in Atlas. If the API cannot reach MongoDB, it exits with a message explaining what to check. Corporate TLS-inspection software can block Atlas; use Option A in that case.

`npm run setup` sets `ALLOW_PRIVATE_DESTINATIONS=true` so the bundled `localhost` receiver works. **Set it to `false` for anything internet-facing.**

## Live webhooks from the internet (automatic, no clicking)

Add these to `.env` and start the app as usual. Each one is optional and works independently:

| Setting | What it does |
|---|---|
| `NGROK_AUTHTOKEN` (free from [ngrok](https://dashboard.ngrok.com/get-started/your-authtoken)) | Publishes **only the webhook endpoint** (`/in/...`, served by a separate ingest-only server on `INGEST_PORT`) on a public HTTPS URL. The dashboard and API stay on localhost. |
| `NGROK_DOMAIN` | Optional fixed ngrok domain, so the URL is the same every run |
| `GITHUB_TOKEN` + `GITHUB_REPO` | At startup, Redrive registers a webhook on the repository that points to the public URL. GitHub sends a `ping` immediately, then every push, star, issue, and pull request arrives live with a verified signature. The webhook is removed on shutdown. The token needs **Webhooks: Read and write** on that repository. |
| `DEMO_TRAFFIC_SECONDS` | Sends a realistic signed, tampered, or duplicate sample webhook every N seconds through the public URL, or locally without ngrok, so the dashboard stays active during a demo. |

The **Overview** page shows a **Live webhook endpoint** panel with the public URL, GitHub status, and auto-traffic count. **Copy URL** on each source copies the public address. Step-by-step instructions, including how to create each token, are in [SETUP.md](SETUP.md).

## Demo walkthrough (about 3 minutes)

With the settings above, events arrive by themselves. You can narrate instead of clicking:

1. **Overview**: the live endpoint panel shows the public URL and GitHub status, the 24-hour stats, and the events chart growing.
2. **Inbox**: new rows appear and highlight every few seconds. They are labelled by type, such as `push`, `order.created`, `ping`, or `star.created`, and include verified, failed, and duplicate examples.
3. **Real GitHub event**: star or commit to the repository from your phone. The `star.created` or `push` event appears within seconds.
4. **Open an event that has two destinations**: **Local app** succeeds immediately. **Flaky service** returns 503, then 503, then 200, and the attempt timeline updates live as the backoff retries run.
5. **Open a failed signature**: it is stored for inspection, rejected with HTTP 401, and never forwarded.
6. **Needs attention**: redrive a dead-lettered delivery and watch it succeed.

The manual tools still work: the **Send test webhook**, **Tampered signature**, and **Duplicate delivery** buttons; `npm run demo:traffic`; and `curl` to the **Catch-all** source URL. To show retries running out, run `npm run receiver:mode -- fail`, wait for a delivery to become **dead**, run `npm run receiver:mode -- ok`, then click **Redrive**.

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
- event-type labelling
- the ingest-only public app refusing every `/api` route
- automatic background traffic arriving without any clicks

Unit tests also cover GitHub webhook registration against a fake GitHub API, including stale-hook cleanup and permission errors.

CI runs the same checks on every push.

## AI development experience: Code0

I used the Code0 VS Code extension for three read-only codebase analysis activities. For each activity, I reviewed the relevant source files independently and documented the findings. Code0 did not modify the application source code during these activities.

| # | Task | How Code0 helped | What I verified independently | Outcome |
|---|---|---|---|---|
| 1 | Webhook delivery workflow | Traced webhook ingestion, signature verification, event and delivery creation, worker claims, retries, dead-letter handling and redrive. | Inspected `ingest.js`, `worker.js`, `claim.js` and `routes.js`. | Documented the end-to-end workflow and verified how redrive creates linked delivery records. ([Activity 1 evidence](docs/codezero/activity-1-webhook-workflow.md)) |
| 2 | MongoDB database design | Explained the five Mongoose models, embedded schemas, references, validation, indexes and TTL retention. | Inspected `server/src/models/index.js` and checked schema and index definitions. | Documented model relationships, index behavior and TTL limitations. ([Activity 2 evidence](docs/codezero/activity-2-database-design.md)) |
| 3 | API architecture and security | Traced Express route registration, JWT authentication, request validation, error handling and frontend API communication. | Inspected backend middleware, routes, configuration, seed script and `client/src/api.js`. | Documented authentication, validation and frontend/backend integration. ([Activity 3 evidence](docs/codezero/activity-3-api-security-validation.md)) |
## Known limitations

- **Delivery is at least once.** A receiver may see the same `webhook-id` twice after a crash or lost lease and should deduplicate on it. Exactly-once delivery is not claimed.
- It is designed for a single owner on a local or trusted host, not as a hardened multi-tenant public service.
- Destination URLs are checked against private and loopback ranges on save and send, but DNS rebinding between check and connect is not fully prevented. Use egress controls in a real deployment.
- Secrets are excluded from API reads but are **not encrypted at rest** in MongoDB.
- The worker runs inside the API process. Claim/lease logic is atomic and tested with concurrent claimers, but multi-process deployments have not been load-tested.
- Delivery order and per-destination rate limits are not guaranteed.
- MongoDB TTL cleanup after 30 days is asynchronous, so it is not an exact deletion deadline.
- The demo receiver keeps its duplicate-ID memory in RAM; it is only a test fixture.
