# Redrive — complete project guide (for understanding and interviews)

This document explains what Redrive is, why it exists, every screen, every backend part, how data moves through the system, and the engineering decisions behind it. Read it top to bottom once, then use the [interview questions](#12-interview-questions-and-answers) section to practise.

---

## 1. The project in one minute

**Problem.** A *webhook* is an HTTP request that one system sends to another when something happens. For example, Stripe calls your server when a payment succeeds, or GitHub calls it when someone pushes code. Webhooks are *fire-and-forget*. If your server is down, slow, or buggy at that moment, the event can be lost. It is also hard to answer basic questions: *Did it arrive? Was it really from Stripe? Why did my service reject it? Can I send it again?*

**Solution.** Redrive is a **self-hosted webhook inbox** that sits between providers and your services:

1. It gives each provider a **unique URL** to send webhooks to.
2. It **stores every request exactly as received**: headers and raw bytes.
3. It **verifies the signature**, proving the request really came from the provider and was not modified.
4. It **forwards** the event to one or more of your services (*destinations*).
5. If a destination fails, it **retries automatically with exponential backoff**.
6. If retries run out, the delivery goes to **Needs attention** (a *dead-letter* state). You can fix the problem and **redrive** it with one click.
7. The UI **updates live** while all of this happens.

**One sentence for the interview:** *"Redrive is a MERN webhook inbox: it captures webhooks byte-for-byte, verifies their signatures, and delivers them reliably through a MongoDB-backed retry queue, with a live dashboard to inspect and redrive failures."*

---

## 2. Vocabulary

| Term | Meaning in Redrive |
|---|---|
| **Source** | Where webhooks come from, such as "GitHub" or "Stripe". Each source has a secret **ingest URL** (`/in/<token>`), an optional signature scheme and secret, and an optional deduplication header. |
| **Event** | One captured incoming request: method, headers, exact body bytes, signature verdict, and receive time. |
| **Destination** | Where Redrive forwards a source's events, such as your app's URL. It has its own retry policy, timeout, and signing secret. |
| **Delivery** | One job: "send event *E* to destination *D*." It has a status, an attempt count, and an attempt history. One event with two destinations creates two deliveries. |
| **Attempt** | One HTTP try of a delivery, recording its status code, duration, error, and response snippet. |
| **Redrive** | Create a *new* delivery for an event that already failed or was cancelled, and send it again. |
| **Dead / dead-letter** | A delivery that used all its attempts without success. It waits for a human in **Needs attention**. |
| **Signature (HMAC)** | A hash of the body computed with a shared secret. If the hash matches, the sender knew the secret and the body was not changed. |
| **Idempotency / deduplication** | Processing the same thing twice has the same effect as once. Providers sometimes resend; Redrive recognises repeats. |
| **Lease** | A time-limited lock a worker holds on a job while processing it. If the worker crashes, the lease expires and another worker can take over. |
| **Backoff** | Waiting longer between each retry so a struggling service is not overwhelmed. |
| **SSE** | Server-Sent Events: a long-lived HTTP connection the server uses to push "something changed" messages to the browser. |

---

## 3. How it maps to MERN

| Letter | Technology | What it does in Redrive |
|---|---|---|
| **M** | **MongoDB** with Mongoose | Stores users, sources, destinations, events, and deliveries. **It is also the job queue**: the worker claims deliveries straight from the `deliveries` collection. |
| **E** | **Express 5** | REST API (`/api/...`), the public webhook endpoint (`/in/:token`), the live update stream (`/api/stream`), and the health check (`/healthz`). |
| **R** | **React 18** | The single-page dashboard: Overview, Inbox, Event detail, Needs attention, and Sources & destinations. |
| **N** | **Node.js 24** | Runs Express *and* the background delivery worker in the same process. It also uses built-in `fetch` for outbound HTTP and `crypto` for HMAC. |

Supporting libraries:

- **Zod**: request validation.
- **TanStack Query**: server state in React.
- **React Router**: page routing.
- **Vite**: frontend dev server and build.
- **Helmet**: security headers.
- **express-rate-limit**: rate limiting.
- **bcryptjs**: password hashing.
- **jsonwebtoken**: session token.
- **Pino**: logging.
- **Vitest**, **Supertest**, and **mongodb-memory-server**: tests.

---

## 4. What runs when you start it

`npm run dev:local`, `npm run dev:memory`, and `npm run dev` start **three processes**:

```
 Browser ──► http://localhost:5173  (Vite dev server: serves React, proxies /api and /in/ to :4000)
                     │
                     ▼
            http://localhost:4000  (Express API + delivery worker, one Node process)
                     │                         │
                     ▼                         ▼ forwards webhooks to
            MongoDB :27017              http://localhost:4100  (demo receiver = "your service")
```

| Process | Port | Code |
|---|---|---|
| React app (Vite) | 5173 | `client/` |
| API + worker | 4000 | `server/src/` |
| Demo receiver | 4100 | `tools/receiver/src/server.js` |
| MongoDB | 27017 locally, or Atlas | Started by the script, or remote |

**Database modes:**

| Command | Database | Data after restart? | When to use |
|---|---|---|---|
| `npm run dev:local` | A **real MongoDB server** started on this laptop, with data in `.data/mongodb` | **Kept** | Normal use and demos. No Docker, Atlas, or install needed. |
| `npm run dev:memory` | Real MongoDB with a temporary folder | Wiped | Quick throwaway demo |
| `npm run dev` | Whatever `MONGODB_URI` in `.env` points to, such as Atlas | Kept | When the network allows Atlas |

The `mongodb-memory-server` package downloads the official `mongod` binary once and runs it. Despite the package name, `dev:local` gives it a real data directory, so it is a normal, persistent MongoDB server.

> **Why Atlas failed on the company laptop:** a corporate security agent (Netskope) inspects encrypted traffic. Two of the three Atlas servers connected, but the third was rejected during the TLS handshake (`ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`). A MongoDB replica set needs its primary to write, so the connection fails. That is a network policy, not an application bug; `dev:local` avoids the dependency entirely.

### 4.1 Going live on the internet (ngrok, GitHub, and automatic traffic) `[server/src/public/]`

Webhook providers such as GitHub cannot call `localhost`. When `.env` has the optional settings, `startPublicAccess()` runs right after the API starts:

```
 GitHub / anyone on the internet
          │  HTTPS
          ▼
  https://xxxx.ngrok-free.app ──ngrok tunnel──► 127.0.0.1:4001   ingest-only Express app (only /in/... and /)
                                                       │  same ingest code, same MongoDB
  http://localhost:5173 (dashboard, private) ──► 127.0.0.1:4000   full API (never tunnelled)
```

1. **Ingest-only server + ngrok** (`NGROK_AUTHTOKEN`): `createApp({ ingestOnly: true })` builds an Express app with **only** the webhook route. It listens on port 4001, and the **ngrok Node SDK** (`@ngrok/ngrok`, in-process, with no separate install) publishes it on a public HTTPS URL. *Interview point:* "I didn't tunnel the whole API. Only the endpoint providers need is public, so the dashboard and management API aren't exposed to the internet." A test proves that `/api/*` returns 404 on the public app.
2. **GitHub auto-registration** (`GITHUB_TOKEN`, `GITHUB_REPO`): it creates a source `GitHub · owner/repo` with a random HMAC secret. Then it calls the GitHub REST API to delete stale hooks from earlier runs and `POST /repos/{repo}/hooks` with the public URL and secret. GitHub immediately sends a **`ping`** event; after that, every push, star, issue, or pull request arrives signed. On shutdown, the hook is deleted.
3. **Automatic traffic** (`DEMO_TRAFFIC_SECONDS`): a timer sends realistic sample webhooks, mostly valid with some tampered and duplicate ones, to sources that have destinations. When the tunnel is up, they go **through the public URL**, so each one makes a real round trip over the internet. GitHub's source is excluded so it only contains genuine GitHub events.
4. **Status:** each feature reports to `publicState`, exposed through `GET /api/system` and pushed over SSE as `system.updated`. The Overview's **Live webhook endpoint** panel and the sidebar's **Public endpoint online** dot read it. If any part fails, such as a wrong token, missing permission, or blocked network, the app **keeps running locally** and the panel shows why.

**Event types:** `lib/eventType.js` labels every event from provider headers, such as `x-github-event` plus the payload's `action`, giving `issues.opened`. It falls back to a JSON `type` field, so the Inbox shows `push`, `star.created`, or `payment.succeeded` instead of `POST /`.

---

## 5. Every page explained

Sign in at `http://localhost:5173`. The **sidebar** has links to every page and, at the bottom, a **"Live updates on"** dot. Green means the browser holds an open SSE connection to `/api/stream`. If it drops, the pages fall back to polling.

### 5.1 Sign-in page (`/login`)

- **What you see:** email and password fields.
- **What happens:** `POST /api/auth/login` checks the password against a **bcrypt hash** in the `users` collection. On success, the server sets a cookie named `redrive_session` containing a **JWT** signed with `JWT_SECRET` and valid for one day.
- **Security details:**
  - The cookie is **HttpOnly**, so JavaScript cannot read it and an XSS attack cannot steal it.
  - It is **SameSite=Strict**, so other websites cannot make your browser send it, which blocks CSRF.
  - Login is rate-limited to **5 attempts per 15 minutes**.
- **Why one user:** Redrive is a self-hosted, single-owner tool. The owner account comes from `OWNER_EMAIL` and `OWNER_PASSWORD` in `.env` when the database is seeded.

### 5.2 Overview (`/overview`)

The "health at a glance" page for the **last 24 hours**:

- **Events captured:** how many webhooks arrived.
- **Delivered:** deliveries in the `succeeded` state.
- **Retrying:** deliveries that failed and are waiting for their next attempt.
- **Needs attention:** deliveries that are `dead` because they used every attempt.
- **Incoming events chart:** events per hour, computed by MongoDB with `$dateTrunc` in an aggregation pipeline.
- **Destinations:** each destination and whether it is enabled or paused. A destination can pause itself after repeated failures.
- **Live webhook endpoint panel** (top): the public ngrok URL, GitHub webhook status, and how many automatic webhooks were sent. It comes from `GET /api/system`; see section 4.1.

Data comes from `GET /api/stats/overview`. The page refreshes on every live update and every 10 seconds.

### 5.3 Inbox (`/inbox`)

The list of **every captured webhook**, newest first.

| Column | Meaning |
|---|---|
| **Event** | HTTP method, path, short ID, and a purple **duplicate** badge if this was a repeat. |
| **Source** | Which source URL received it. |
| **Signature** | **verified** (green): the signature matched. **failed** (red): wrong or missing, so the event is stored but never forwarded. **not configured** (amber): the source does not check signatures. |
| **Delivery** | Combined status of the event's deliveries plus the count, such as `succeeded · 2` or `retrying · 2`. **No delivery** means the event was a duplicate, had a failed signature, or its source has no destinations. |
| **Received** | When it arrived. |

**Controls:**

- **Source** and **Signature** filters: they are kept in the URL, so a filtered view can be bookmarked or shared.
- **Send test webhook:** asks the server to send a *real* signed HTTP request to the source's public URL. It goes through exactly the same code path as GitHub or Stripe would.
- **New rows** flash blue for a few seconds when they arrive live.

The data comes from `GET /api/events`, which uses **cursor pagination**. Instead of "page 3", the API returns a `nextCursor` encoding the last item's time and ID, which stays correct while new events keep arriving.

### 5.4 Event detail (`/events/:id`)

Click any Inbox row. This page is where you **debug a webhook**.

- **Left panel: Request**
  - Every **header** exactly as received.
  - The **body**, pretty-printed if it is JSON.
  - The signature verdict, with the reason if it failed, such as "Signature mismatch."
  - **Copy payload** copies the body.
- **Right panel: Deliveries.** There is one card per destination, each with an **attempt timeline** showing the attempt number, outcome, HTTP status, time, and duration. Example from the seeded *Flaky service*:

  ```
  #1  http error  503   12:53:39 · 24 ms
  #2  http error  503   12:53:42 ·  2 ms   ← waited ~2 s (backoff)
  #3  success     200   12:53:46 ·  3 ms   ← waited ~4 s (doubled)
  ```

  This updates **live**: open it right after **Send test webhook** and watch the attempts appear.
- **Actions:**
  - **Redrive all:** creates a new delivery to every enabled destination. It is hidden for failed signatures, because unverified data must never be forwarded.
  - **Redrive:** shown on `dead` or `cancelled` deliveries.
  - **Retry now:** shown on `retrying` deliveries; it skips the remaining backoff wait.
  - **Cancel:** stops a pending or retrying delivery.

### 5.5 Needs attention (`/attention`)

The **recovery queue**. It lists deliveries that are `dead` (out of attempts) or `retrying`, grouped by destination.

- **Redrive dead (max 100):** bulk-redrives that destination's dead deliveries, typically after you fix the broken service.
- **Redrive** on a single row redrives just that one.
- It refreshes every 5 seconds and on live updates.

**Typical story:** *"Our order service was down for an hour. Every webhook in that hour ended up here. We deployed the fix and clicked **Redrive dead**; nothing was lost."*

### 5.6 Sources & destinations (`/sources`)

The **configuration** page.

**Sources:**

- **New source:** choose a name, signature scheme, secret, and deduplication header.
  - **HMAC SHA-256 (hex)** is GitHub-style: header `x-hub-signature-256: sha256=<hex>`.
  - **Standard Webhooks** is the open standard: headers `webhook-id`, `webhook-timestamp`, and `webhook-signature`. It also rejects requests older than the tolerance window (default 5 minutes) to prevent **replay attacks**.
  - **No verification** accepts anything.
  - **Deduplication header** names the provider's unique delivery-ID header, such as `x-github-delivery`. Repeats with the same value are marked **duplicate**.
- **Copy URL:** copies the full ingest URL to give to the provider.
- **Simulator buttons**, each sending a real HTTP request:
  - **Signed webhook / Test webhook:** a valid request, which becomes `verified` and is delivered.
  - **Tampered signature:** the body is changed after signing. It returns HTTP **401** and is stored with a `failed` signature but **not forwarded**.
  - **Duplicate delivery:** the same request is sent twice. The first returns **202**; the second returns **200** with `duplicate: true` and creates no deliveries.
- **Edit / Disable / Delete:** sources with events cannot be deleted, to protect history; disable them instead.

**Destinations** (click a source to expand it):

- **Add destination:** set the URL, max attempts, base delay, timeout, and auto-pause threshold. Its **signing secret is shown once**, like an API key, because later API reads never return it.
- **Pause / Resume:** while paused, deliveries wait instead of failing.
- **Send test:** sends a test event to just this destination.
- **Delete:** cancels the destination's pending deliveries.

**Seeded demo data:**

| Source | Signature | Destinations |
|---|---|---|
| Git host (sample) | HMAC SHA-256 | *Local app* (always succeeds) and *Flaky service* (fails twice, then succeeds, to show retries) |
| Payments (sample) | Standard Webhooks | none (to show capture without forwarding) |
| Catch-all (no signature) | none | *Local app (catch-all)*. Use this for plain `curl`. |

---

## 6. The life of one webhook (the most important section)

Follow one request from provider to destination. Code locations are in brackets.

### Step 1 — It arrives `[server/src/app.js, server/src/modules/ingest.js]`

The provider sends `POST /in/9a5f…`. Express parses the body as a **raw Buffer**, not JSON (`express.raw`, limited to **256 KB**). Raw bytes are essential: an HMAC is computed over exact bytes, and re-serialising JSON changes spacing and key order, which would break every signature.

### Step 2 — Find the source

The token is looked up. If no enabled source matches, the response is **404**. The ingest route is rate-limited to 120 requests per minute.

### Step 3 — Verify the signature `[server/src/lib/signatures.js]`

Redrive recomputes `HMAC-SHA256(secret, body)` and compares it with the header using **`crypto.timingSafeEqual`**. A normal `===` stops at the first differing character, so response timing can leak how much of a guessed signature was correct. A constant-time comparison does not. Standard Webhooks also checks that the timestamp is within the tolerance window.

### Step 4 — Deduplicate

If the source has a dedupe header and an event with the same value exists, the new request is stored with `duplicateOf` pointing to the original. It returns **200 `{duplicate: true}`** and creates no deliveries. A **unique partial index** on `(sourceId, dedupeKey)` makes this correct even when two identical requests arrive at the same instant; the second insert fails with error `11000`, which the code handles as a duplicate.

### Step 5 — Store the event

The event is saved with its headers, raw bytes, and signature verdict. **Even failed signatures are stored**, so you can investigate attacks or misconfiguration. They return **401** and stop here.

### Step 6 — Fan out

For each enabled destination, a **delivery** is inserted with status `pending`. A unique index on `(eventId, destinationId)` for automatic deliveries ensures fan-out can never create the same job twice. The provider immediately gets **202 Accepted**. Redrive never makes the provider wait for your service.

### Step 7 — The worker claims the job `[server/src/engine/claim.js]`

The worker polls every 500 ms and processes up to 5 jobs in parallel. It claims a job with **one atomic MongoDB operation**:

```js
Delivery.findOneAndUpdate(
  { $or: [ { status: { $in: ['pending','retrying'] }, nextAttemptAt: { $lte: now } },   // due jobs
           { status: 'in_progress', lockedUntil: { $lte: now } } ] },                 // expired leases
  { $set: { status: 'in_progress', lockedBy: workerId, lockedUntil: now + 45s }, $inc: { attemptCount: 1 } },
  { sort: { nextAttemptAt: 1, createdAt: 1 } }
)
```

`findOneAndUpdate` finds and modifies a document in a single step, so **two workers can never claim the same job**. A test proves this with two concurrent claimers and 20 jobs. The **45-second lease** means that if the worker crashes mid-send, the job is not stuck forever; once the lease expires, any worker reclaims it.

### Step 8 — Send it `[server/src/engine/sender.js]`

- It forwards the **original bytes** and headers. Hop-by-hop headers and sensitive headers such as `cookie`, `authorization`, and `host` are dropped.
- It adds **outbound signature headers**, so your service can verify the request came from Redrive: `webhook-id` (the delivery ID), `webhook-timestamp`, and `webhook-signature` (a Standard Webhooks HMAC using the destination's secret). It also adds `x-redrive-attempt`.
- **Timeout:** 10 s by default, using `AbortController`.
- **`redirect: 'manual'`:** a redirect is not followed, because following it could send data somewhere unintended.
- **SSRF guard** `[server/src/lib/urlGuard.js]`: before sending, the destination's hostname is resolved, and private, loopback, or link-local addresses are blocked. Otherwise someone could make Redrive call internal services such as `127.0.0.1` or cloud metadata at `169.254.169.254`. Local demos turn this off with `ALLOW_PRIVATE_DESTINATIONS=true`.

### Step 9 — Record the result `[server/src/engine/worker.js]`

The result is written with a filter that includes `lockedBy: workerId`. If this worker lost its lease and another worker took over, the update matches nothing, so a **stale worker cannot overwrite a newer result**. A test covers this too.

- **2xx response:** the delivery becomes `succeeded`.
- **Failure, with attempts left:** it becomes `retrying`, and `nextAttemptAt` is set to now plus the backoff delay.
- **Failure, with no attempts left:** it becomes `dead` and appears in Needs attention.
- Each try is appended to the `attempts` array.
- Consecutive failures increase the destination's `failureStreak`. When the streak reaches `autoPauseAfter` (default 10), the destination is **auto-paused** to stop hammering a broken service.

### Step 10 — Backoff `[server/src/lib/backoff.js]`

```
delay = min(maxDelay, baseDelay × 2^(failureNumber − 1)) × random(0.8 … 1.2)
```

With a base of 2 s, waits are about 2 s, 4 s, 8 s, 16 s, and so on, up to the cap. The ±20% **jitter** stops many failed jobs from retrying at exactly the same moment, which is known as a *thundering herd*.

### Step 11 — The UI updates live `[server/src/lib/eventBus.js, routes.js /stream, client useLiveUpdates]`

Every change calls `publish('event.created' | 'delivery.updated', …)` on an in-process event emitter. The `/api/stream` SSE endpoint writes each message to every connected browser. React receives it and tells TanStack Query to refetch the affected data. Polling every 5–10 seconds is a fallback if SSE disconnects.

### Recovery sweep

If the server crashed *after* saving an event but *before* inserting its deliveries, that event would never be delivered. Every 30 seconds, `recoverUnfannedEvents()` uses an aggregation with `$lookup` to find valid events that have enabled destinations but no deliveries, and creates the missing deliveries. The unique index makes this safe to repeat.

### Delivery guarantee: *at least once*

Suppose your service received the request and returned 200, but Redrive crashed before saving "succeeded." After the lease expires, it will send the request again. So Redrive guarantees **at least once**, not exactly once. Exactly-once delivery over a network is not achievable in general. The fix is standard: your service should **deduplicate using the `webhook-id` header**, which stays the same across retries of one delivery.

---

## 7. Data model (MongoDB collections)

| Collection | Key fields | Important indexes |
|---|---|---|
| `users` | email, passwordHash (bcrypt, hidden by default) | unique email |
| `sources` | name, **token** (hidden), enabled, verification `{scheme, secret (hidden), toleranceSec}`, dedupeHeader | unique token, unique name |
| `destinations` | sourceId, name, url, enabled, **signingSecret** (hidden), retry `{maxAttempts, baseDelayMs, maxDelayMs}`, timeoutMs, autoPauseAfter, failureStreak | (sourceId, name) unique |
| `events` | sourceId, receivedAt, method, path, headers[], **body (Buffer)**, bodySize, contentType, ip, signature `{status, reason}`, dedupeKey (hidden), duplicateOf | (sourceId, receivedAt, _id) for listing; **partial unique** (sourceId, dedupeKey); **TTL 30 days** |
| `deliveries` | eventId, sourceId, destinationId, trigger (`auto`/`redrive`/`test`), redriveOf, **status**, attemptCount, maxAttempts, nextAttemptAt, lockedBy, lockedUntil, **attempts[]**, completedAt | (status, nextAttemptAt, createdAt) for the worker; **partial unique** (eventId, destinationId) for auto; **TTL 30 days** |

**Design decisions to mention:**

- **Attempts are embedded** inside the delivery rather than stored in a separate collection. There are at most 10 attempts, and they are always read together with their delivery. That is the textbook case for embedding in MongoDB.
- **Secrets use `select: false`**, so they are never loaded unless code explicitly asks for them. API responses therefore cannot leak them by accident.
- **TTL indexes** make MongoDB delete events and deliveries automatically after 30 days, which keeps storage bounded.
- **Delivery statuses:** `pending → in_progress → succeeded`; `pending → in_progress → retrying → in_progress → …`; then `dead` when attempts run out. `cancelled` happens when a user cancels a delivery or deletes its destination.

---

## 8. Backend code map

```
server/src/
├── server.js            Entry for `npm run dev`: connects to MONGODB_URI, starts the worker and HTTP server, graceful shutdown
├── app.js               Builds the Express app: request IDs, logging, Helmet, /healthz, /in (raw body), /api (JSON), central error handler
├── config/env.js        Loads .env and validates every setting with Zod; fails fast with a clear message
├── models/index.js      Mongoose schemas and indexes (section 7)
├── middleware/auth.js   JWT cookie create/clear/verify (requireAuth)
├── modules/
│   ├── ingest.js        Public /in/:token: raw capture, signature check, dedupe, fan-out (section 6, steps 1–6)
│   └── routes.js        Authenticated /api: auth, sources, destinations, simulate, events, deliveries, redrive, stats, SSE stream
├── engine/
│   ├── claim.js         Atomic claim with lease (step 7)
│   ├── sender.js        Outbound HTTP: signing, timeout, no redirects, SSRF check (step 8)
│   └── worker.js        Poll loop, result recording, backoff, dead-letter, auto-pause, recovery sweep (steps 9–10)
├── lib/
│   ├── signatures.js    HMAC and Standard Webhooks verify and sign (timing-safe)
│   ├── backoff.js       Exponential backoff with jitter
│   ├── urlGuard.js      Blocks private, loopback, and link-local destination addresses
│   ├── validate.js      Zod validation middleware → 400 VALIDATION_FAILED
│   ├── errors.js        AppError(status, code, message, details)
│   ├── asyncRoute.js    Forwards async errors to the error handler
│   ├── bytes.js         Converts MongoDB Binary back to a Buffer
│   ├── eventBus.js      In-process publish/subscribe for live updates
│   ├── eventType.js     Labels events (push, issues.opened, payment.succeeded) from headers or body
│   └── sampleWebhooks.js Realistic payloads plus correct signatures for the simulator and traffic tool
├── public/              Optional internet features (section 4.1)
│   ├── index.js         startPublicAccess(): ingest-only server, ngrok tunnel, GitHub hook, auto traffic; stop() undoes all
│   ├── github.js        Creates the GitHub source and registers or removes the repository webhook through the GitHub REST API
│   ├── traffic.js       Sends automatic sample webhooks every N seconds
│   └── state.js         Status shown at GET /api/system (no secrets)
└── scripts/
    ├── seed.js          Wipes Redrive collections, creates owner, sources, destinations, and 40 sample events
    ├── reset.js         Clears collections
    └── dev-memory.js    Starts a local MongoDB (temporary, or persistent with --persist), seeds, and runs the API
```

**Error handling.** Every error becomes the same JSON shape:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [{ "path": "url", "message": "…" }], "requestId": "…" } }
```

The `requestId` also appears in the server logs and the `x-request-id` header, so a user-visible error can be traced to a log line. Unexpected errors return a generic 500 message, so internal details never leak.

**API summary:** see [api.md](api.md). Main routes are:

- `/api/auth/*`
- `/api/sources`, `/api/sources/:id/simulate`, and `/api/sources/:id/destinations`
- `/api/destinations/:id`
- `/api/events` and `/api/events/:id`, plus `/redrive`
- `/api/deliveries`, plus `/redrive`, `/retry-now`, and `/cancel`
- `/api/stats/overview`
- `/api/stream`

---

## 9. Frontend code map

```
client/src/
├── main.jsx      Mounts React with the router and TanStack Query client
├── api.js        fetch wrapper: sends the cookie, parses the error shape into ApiError, keeps nextCursor
├── App.jsx       All pages and components (section 5), plus useLiveUpdates (SSE) and useSimulate
├── styles.css    Responsive layout (desktop sidebar → mobile top nav)
└── App.test.jsx  Component tests (sign-in flow, empty Inbox)
```

**Why TanStack Query:** it caches server data and avoids duplicate requests. It also handles loading and error states, and invalidating a query key refetches exactly the affected data. The live-update hook simply invalidates `events`, `event`, `deliveries`, `stats`, and `sources` when SSE says something changed.

**Vite proxy** (`client/vite.config.js`): in development, the browser only talks to `:5173`. Vite forwards `/api` and `/in/` to `:4000`, so there are no CORS issues and the SameSite cookie works.

---

## 10. Demo tools

| Command | What it does |
|---|---|
| `npm run demo:send` | Sends one correctly signed webhook to the Git host source. Add `-- --tamper` for a bad signature. |
| `npm run demo:traffic` | Keeps sending a realistic mix of signed, unsigned, tampered, and duplicate webhooks every 3 s. Use `--interval 1` or `--count 20` to change it. |
| `npm run receiver:mode -- fail` | The demo receiver returns 503 to everything, which is useful for showing retries reaching **dead**. |
| `npm run receiver:mode -- ok` | The receiver is healthy again. Then click **Redrive**. |
| `npm run receiver:mode -- slow` | Waits 12 s, longer than the 10 s timeout, to show timeout handling. |

The demo receiver `[tools/receiver/src/server.js]` behaves like a real consumer. It **verifies Redrive's outbound signature** and rejects bad ones with 401. It also **deduplicates by `webhook-id`**. Its `/hooks/flaky` path fails attempts 1–2 on purpose.

---

## 11. Testing

`npm test` runs 30 tests:

- **Unit tests:**
  - signature verification for both schemes, including tampering and an expired timestamp
  - backoff growth, cap, and jitter range
  - the URL guard blocking non-HTTP, private, loopback, and `localhost` destinations
  - event-type detection
  - GitHub webhook registration against a **fake GitHub API**, covering stale-hook cleanup, the correct payload, and a clear permission error
  - the automatic traffic mix
- **Integration tests:** they use a real temporary MongoDB, the real Express app through Supertest, and a real local HTTP receiver. They cover:
  - byte-exact capture
  - authentication and cookie flags
  - an invalid signature being stored but not forwarded
  - duplicates
  - **two concurrent claimers never taking the same job**
  - **expired lease reclaim and stale-worker write rejection**
  - crash recovery sweep
  - dead-letter redrive
  - **fail-then-succeed retry**
  - ingest URL visibility
  - the simulator's three modes
  - event-type labelling
  - **the public ingest-only app refusing `/api` routes**
  - **automatic traffic arriving with no clicks**

`npm run lint` runs ESLint, and `npm run build` creates the production React build. GitHub Actions CI runs audit, lint, tests, and build on every push.

---

## 12. Interview questions and answers

**Q: Why did you build this?**
Webhooks are critical, such as payment confirmations, but they are fire-and-forget. I wanted a tool that ensures none are lost, proves they are authentic, and makes failures easy to see and recover. It is a real problem with real engineering challenges: integrity, concurrency, retries, and security.

**Q: Why store the raw body instead of parsing JSON?**
Signatures are computed over exact bytes. Parsing and re-serialising JSON changes whitespace and key order, so verification would fail. Raw storage also means you can forward and inspect exactly what the provider sent, even when the body is not JSON.

**Q: How does signature verification work?**
The provider and I share a secret. The provider sends `HMAC-SHA256(secret, body)` in a header. I recompute it over the raw bytes and compare with `timingSafeEqual` to avoid timing attacks. Standard Webhooks also signs a timestamp, and I reject old requests to prevent replays.

**Q: Why use MongoDB as a queue instead of Redis, RabbitMQ, or Kafka?**
One fewer moving part for a self-hosted tool. Events and their delivery jobs live in the same database, so there is no consistency gap between "saved the event" and "queued the job." `findOneAndUpdate` gives atomic claims, and indexes on `(status, nextAttemptAt)` make polling cheap. At very high throughput, a dedicated broker would be better; that is a scaling trade-off I would mention.

**Q: How do you stop two workers from processing the same job?**
The claim is a single atomic `findOneAndUpdate` that changes status to `in_progress` and sets `lockedBy`. MongoDB guarantees only one caller matches and modifies a given document. A test runs two claimers in parallel over 20 jobs and asserts 20 unique claims.

**Q: What if the worker crashes mid-delivery?**
The claim includes a 45-second lease (`lockedUntil`). After it expires, the job matches the claim query again and another worker takes it. When the original worker wakes up, its result write includes `lockedBy: myId`, which no longer matches, so it cannot overwrite the new result.

**Q: Is delivery exactly once?**
No, it is at least once, and I say that honestly. If the receiver processed a request but the result was not saved, the request will be retried. Exactly-once delivery is not possible over an unreliable network without cooperation from the receiver. I provide a stable `webhook-id`, so receivers can deduplicate. That combination is *effectively once*.

**Q: Explain exponential backoff and jitter.**
Each retry waits twice as long as the previous one, up to a cap, so a struggling service gets room to recover. Jitter adds ±20% randomness, so thousands of failed jobs don't all retry at the same instant.

**Q: How do you handle duplicates?**
There are two layers. **Incoming:** if the provider's delivery ID was already seen, the request is marked duplicate and creates no deliveries. A unique partial index makes this race-safe. **Internal:** a unique index on `(eventId, destinationId)` for automatic deliveries means fan-out, even when replayed by the recovery sweep, never creates duplicate jobs.

**Q: What is SSRF and how do you prevent it?**
Server-side request forgery means tricking the server into calling an address the attacker could not reach, such as `127.0.0.1`, internal services, or cloud metadata. Destination URLs are user input, so I resolve the hostname and block private, loopback, and link-local ranges when the destination is saved *and* again before each send. I also don't follow redirects. The remaining gap is DNS rebinding between the check and the connection, which I document as a known limitation.

**Q: How does authentication work and why cookies instead of localStorage?**
bcrypt-hashed password, then a JWT in an **HttpOnly, SameSite=Strict** cookie. HttpOnly means injected JavaScript cannot read the token. SameSite=Strict means other sites cannot make the browser send it, which blocks CSRF. Tokens in localStorage are readable by any script on the page.

**Q: How are live updates implemented and why SSE instead of WebSockets?**
The server only needs to push "something changed" messages; the browser never streams data back. SSE is one-way, plain HTTP, reconnects automatically, and passes through the Vite proxy. WebSockets would add complexity with no benefit here. Polling is a fallback.

**Q: How do you validate input and handle errors?**
Zod schemas validate every request body and query. Failures become `400 VALIDATION_FAILED` with per-field details. All errors go through one Express error handler that returns a consistent JSON shape with a `requestId`, which also appears in logs and response headers. Internal errors return a generic message so nothing sensitive leaks.

**Q: How would you scale it?**

- Run several worker processes. The atomic claims and leases already support this.
- Move the worker out of the API process.
- Replace the in-process event bus with Redis pub/sub or MongoDB change streams so SSE works across servers.
- Add per-destination rate limits and ordering if needed.
- Encrypt secrets at rest.
- Use a dedicated broker at very high volume.

**Q: What are the known limitations?**

- Delivery is at least once.
- It is built for a single owner.
- Secrets are hidden from APIs but not encrypted at rest.
- DNS rebinding is not fully prevented.
- Delivery order is not guaranteed.
- The worker runs in the API process.
- TTL deletion is approximate.

**Q: What was the hardest bug?**
Choose one you can explain well:

- *Bodies came back from MongoDB `.lean()` as BSON `Binary`, not a Node `Buffer`, so signatures broke.* I added `bytes.js` to convert them.
- *Express 5 made `req.query` read-only.* I stored validated query data in `req.validatedQuery` instead.
- *The Vite proxy rule `/in` also matched `/inbox`.* Refreshing the Inbox hit the API and returned 404, so I changed the rule to `/in/`.
- *The ingest URL was masked by the API*, so **Copy URL** copied a useless link. I fixed it and added a test.

**Q: How did you use AI tools?**
Answer from your own **Code0** sessions recorded in `docs/codezero/`. Describe what you asked, what it produced, how you **verified it** with tests, requests, or code reading, and what you changed. The assessment cares most about that verification.

---

## 13. Five-minute live demo script (no clicking needed)

Before the interview, set `NGROK_AUTHTOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`, and `DEMO_TRAFFIC_SECONDS=10` in `.env`. Run `npm run dev:local`, sign in, and keep the GitHub repository open on your phone.

1. **Overview:** "The Live webhook endpoint panel shows Redrive is public through ngrok, but only the webhook endpoint is exposed; this dashboard is private. A GitHub webhook is registered automatically, and sample traffic is flowing through the public URL."
2. **Inbox:** "Watch: new webhooks keep arriving by themselves, labelled by type, through Server-Sent Events. Some are verified, one failed its signature, and one is a duplicate."
3. **Your phone → star the repository** (or commit a small README change): "That's a real GitHub event. `star.created` just arrived, verified with the HMAC secret Redrive registered."
4. **Open an event with two destinations:** "These are the exact headers and body. Local app succeeded immediately. Flaky service returned 503, then 503, then 200, with exponential backoff, and the timeline updated live."
5. **Open a failed-signature event:** "It was rejected with 401 and stored for forensics, but never forwarded."
6. **Open a duplicate:** "Same provider delivery ID, so it is marked duplicate and creates no deliveries. That's idempotency."
7. **Needs attention → Redrive:** "These exhausted their retries. After fixing the service, one click resends them."
8. **Close with:** "Delivery is at least once with a stable webhook ID for deduplication; claims are atomic with leases; there are 30 tests, including concurrency, crash recovery, and the public endpoint exposing only webhooks."

**If the network blocks ngrok**, the panel says so and the app keeps working locally. Automatic traffic still runs through the local API, so the demo continues.
