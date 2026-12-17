# Redrive — Interview Handbook

*Everything about the project in plain language: what it does, every tool used and why, how each part works, and how to answer interview questions.*

---

## Contents

1. Redrive in one minute
2. A simple analogy
3. Words you must know
4. The big picture: all the moving parts
5. Every tool we used, and why
6. Folder structure: where everything lives
7. Every screen explained
8. The journey of one webhook, step by step
9. The delivery engine in depth
10. Live updates: how the screen changes by itself
11. Going public: ngrok
12. The GitHub token: why we need it and how it works
13. Automatic demo traffic
14. The database design
15. Security: every protection explained
16. Validation and error handling
17. Configuration: the `.env` file
18. How we tested it
19. Running modes and the Atlas story
20. Known limitations and future improvements
21. Five-minute demo script
22. Interview questions and model answers
23. One-page cheat sheet

---

## 1. Redrive in one minute

**What is a webhook?** When something happens in one system, it sends an HTTP request to another system to say so. For example:

- Stripe tells your shop "payment succeeded."
- GitHub tells your server "someone pushed code."

That request is a **webhook**.

**The problem.** Webhooks are *fire-and-forget*. If your server is down, slow, or has a bug at that moment, the event can be lost forever. It is also hard to answer simple questions:

- Did it arrive?
- Was it really from Stripe?
- Why did my app reject it?
- Can I send it again?

**The solution.** Redrive is a **webhook inbox** that sits between providers (GitHub, Stripe, and others) and your applications. It:

1. gives each provider its own secret **URL**
2. **saves every request exactly as it arrived**
3. **checks the signature**, proving the sender is genuine and nothing was changed
4. **forwards** it to your application(s)
5. **retries automatically** with growing waits if your app fails
6. after too many failures, places it in **Needs attention**, where one click (**Redrive**) sends it again
7. shows all of this **live** on a dashboard

> **Say this in the interview:** "Redrive is a MERN webhook inbox. It captures webhooks byte-for-byte, verifies their signatures, and delivers them reliably through a MongoDB-backed retry queue, with a live dashboard to inspect and redrive failures. It can also go live on the internet through ngrok and automatically receive real GitHub events."

---

## 2. A simple analogy

Think of Redrive as an office **mailroom**:

| Mailroom | Redrive |
|---|---|
| Each company sends letters to a private P.O. box number | Each provider sends to its own secret URL `/in/<token>` |
| The clerk photocopies every letter exactly as received | Redrive stores the raw bytes and headers |
| The clerk checks the wax seal to confirm the sender | Redrive checks the HMAC signature |
| Letters with a broken seal go in a quarantine tray and are never delivered | Failed signatures are stored but never forwarded |
| If the same letter arrives twice, the clerk notices the reference number | Duplicates are detected by the provider's delivery ID |
| A courier delivers to each department | The worker forwards to each destination |
| If the department is closed, the courier tries again later, waiting longer each time | Retries with exponential backoff |
| After 5 tries, the letter goes to a "problem" shelf for a manager | Dead-letter → **Needs attention** → **Redrive** |
| A board in the lobby updates as letters move | The live dashboard (Server-Sent Events) |
| A public post box outside the building that only accepts letters | The ngrok public URL that only accepts webhooks |

---

## 3. Words you must know

| Word | Meaning |
|---|---|
| **Webhook** | An HTTP request one system sends to another when an event happens |
| **Provider** | The system sending webhooks: GitHub, Stripe, Shopify |
| **Source** | Redrive's record for one provider. It has a secret URL token, a signature setting, and a duplicate-detection setting. |
| **Ingest URL** | The address a provider sends to: `/in/<token>` |
| **Event** | One captured incoming request: headers, raw body, signature result, time |
| **Destination** | Where Redrive forwards a source's events (your app's URL) |
| **Delivery** | One job: "send event E to destination D." One event with two destinations means two deliveries. |
| **Attempt** | One HTTP try of a delivery |
| **Retry / backoff** | Trying again after a failure, waiting longer each time |
| **Dead / dead-letter** | A delivery that used all its attempts. It waits for a human. |
| **Redrive** | Creating a new delivery so a failed event is sent again |
| **HMAC signature** | A fingerprint of the body made with a shared secret. If it matches, the sender knew the secret and the body was not changed. |
| **Idempotency** | Doing the same thing twice has the same effect as doing it once |
| **Lease** | A time-limited lock a worker holds on a job while working on it |
| **SSE (Server-Sent Events)** | A one-way live channel from server to browser |
| **Tunnel (ngrok)** | A secure path that gives your laptop a public internet address |
| **Token** | A secret string that proves who you are to a service (ngrok, GitHub) |
| **MERN** | MongoDB + Express + React + Node.js |

---

## 4. The big picture: all the moving parts

When you run `npm run dev:local`, these pieces start:

```
 INTERNET
   GitHub (real events) --+
   Auto traffic ----------+--> https://your-name.ngrok-free.app   (ngrok tunnel)
                                          |
 ---------------------------------------- | ------------------  YOUR LAPTOP
                                          v
                            :4001  PUBLIC ingest-only server   (only /in/...)
                                          |  same code, same database
                                          v
   Browser --> :5173 React website --> :4000  PRIVATE API + delivery worker
               (Vite forwards /api           |                    |
                and /in/ to :4000)           v                    v  forwards webhooks
                                      :27017 MongoDB        :4100 demo receiver
                                      (.data/mongodb)       ("your app")
```

| Port | What | Who can reach it |
|---|---|---|
| **5173** | The React website (Vite dev server) | Only you, on your laptop |
| **4000** | The private API, login, and delivery worker | Only you (through the website) |
| **4001** | The public **ingest-only** server: accepts webhooks and nothing else | The internet, through ngrok |
| **4100** | The demo receiver, a pretend "your application" | Only Redrive |
| **27017** | MongoDB | Only Redrive |

**Why two servers (4000 and 4001)?** Only the webhook endpoint needs to be public. Putting the dashboard and API on the internet would be unnecessary risk. Port 4001 runs the **same Express app built with `ingestOnly: true`**, which mounts only the `/in/...` route. A test proves `/api/...` returns 404 there.

---

## 5. Every tool we used, and why

### 5.1 The MERN core

| Tool | What it is | Why we chose it | Where it is used |
|---|---|---|---|
| **MongoDB 8** | A document database that stores JSON-like documents | Flexible documents fit webhooks, whose headers and bodies vary. It supports **atomic updates**, so it can safely act as our **job queue**. TTL indexes auto-delete old data. | All data: `users`, `sources`, `destinations`, `events`, `deliveries` |
| **Mongoose 9** | A Node.js library to define schemas and talk to MongoDB | Adds structure (types, required fields, limits), indexes, and hides secrets with `select: false` | `server/src/models/index.js` and every database call |
| **Express 5** | A minimal web framework for Node.js | Simple routing and middleware. Version 5 forwards errors from `async` handlers automatically. | `server/src/app.js`, `modules/routes.js`, `modules/ingest.js` |
| **React 18** | A UI library that builds screens from components | Component-based screens that re-render when data changes | `client/src/App.jsx` |
| **Node.js 24** | JavaScript runtime for servers | Runs the API and the background worker in one process. It has built-in `fetch`, `crypto`, and streams. | Everything on the server |

### 5.2 Backend libraries

| Tool | What it does | Why / where |
|---|---|---|
| **Zod 4** | Checks incoming data against a schema | Every API body and query is validated. Bad input returns a clear `400 VALIDATION_FAILED` with field details. Also validates `.env` at startup (`config/env.js`). |
| **bcryptjs** | Slow, salted password hashing | Owner passwords are stored as bcrypt hashes, never plain text. "Slow" makes guessing attacks expensive. |
| **jsonwebtoken** | Creates and verifies JWTs (signed tokens) | After login, a JWT signed with `JWT_SECRET` is stored in a cookie. Each request is checked by `middleware/auth.js`. |
| **cookie-parser** | Reads cookies from requests | Reads the `redrive_session` cookie |
| **helmet** | Sets secure HTTP response headers | Protects against clickjacking, MIME sniffing, and similar problems |
| **express-rate-limit** | Limits requests per IP address | Login: 5 attempts per 15 minutes. Webhook ingest: 120 per minute. |
| **pino + pino-http** | Fast structured (JSON) logging | Every request is logged with a **request ID**, which also appears in error responses for tracing |
| **dotenv** | Loads `.env` into `process.env` | Keeps secrets out of code |
| **@ngrok/ngrok** | ngrok's official Node.js library | Opens the public tunnel **inside our Node process**, with no separate ngrok program. Used in `server/src/public/index.js`. |
| **mongodb-memory-server** | Downloads and runs a real `mongod` binary | Powers `dev:local` (persistent, data in `.data/mongodb`), `dev:memory` (temporary), and the integration tests. No Docker or MongoDB install needed. |

### 5.3 Node.js built-in features (no install needed)

| Built-in | Used for |
|---|---|
| `crypto.createHmac` | Computing HMAC-SHA256 signatures (incoming verification and outgoing signing) |
| `crypto.timingSafeEqual` | Comparing signatures in constant time, which prevents timing attacks |
| `crypto.randomBytes` | Generating source tokens, secrets, and passwords |
| `fetch` | Forwarding webhooks to destinations, calling the GitHub API, and sending auto traffic |
| `AbortController` | Stopping a forward that takes longer than the timeout (default 10 s) |
| `dns.lookup` | Resolving destination hostnames to check they are not private addresses (SSRF guard) |
| `EventEmitter` | The in-process "event bus" that tells the live stream something changed |
| `Buffer` | Holding the raw webhook bytes |

### 5.4 Frontend libraries

| Tool | What it does | Why / where |
|---|---|---|
| **Vite 8** | Development server and production bundler | Instant reload during development. Its **proxy** forwards `/api` and `/in/` to port 4000, so the browser talks to one address (no CORS problems, and cookies work). |
| **React Router 7** | Maps URLs to pages | `/overview`, `/inbox`, `/events/:id`, `/attention`, `/sources`, `/login` |
| **TanStack Query 5** | Fetches, caches, and refreshes server data | Handles loading and error states. When the live stream says "changed," we *invalidate* queries and they refetch automatically. |
| **EventSource** (browser built-in) | Receives Server-Sent Events | The live-update connection to `/api/stream` |
| **Plain CSS** | Styling | Responsive layout: sidebar on desktop, top bar on mobile |

### 5.5 Testing and code-quality tools

| Tool | What it does |
|---|---|
| **Vitest** | Runs unit and integration tests (server and client) |
| **Supertest** | Sends HTTP requests to the Express app inside tests |
| **mongodb-memory-server** | Gives each test run a fresh, real MongoDB |
| **Testing Library + jsdom** | Renders React components in tests and clicks or types like a user |
| **ESLint** | Finds code problems and enforces style |
| **Prettier** | Consistent code formatting |
| **GitHub Actions** | CI: on every push it runs `npm audit`, lint, tests, and build |

### 5.6 Developer tooling and external services

| Tool / service | Role |
|---|---|
| **npm workspaces** | One repository with three packages: `server`, `client`, `tools/receiver`. One `npm install` installs all of them. |
| **concurrently** | Starts API, website, and receiver together with one command and coloured logs |
| **ngrok (service)** | Gives the laptop a public HTTPS address |
| **GitHub REST API** | Used with your token to create and delete the repository webhook automatically |
| **GitHub Webhooks** | GitHub sends real events (ping, push, star, issues…) to Redrive |
| **Git + GitHub** | Version control and the public repository for submission |
| **MongoDB Compass** (optional) | GUI to look inside the database during a demo |
| **Code0** (VS Code extension) | Required AI assistant for the assessment. Document your own real usage in `docs/codezero/`. |

---

## 6. Folder structure: where everything lives

```
Redrive/
├── package.json            Root: workspaces + all npm scripts (dev:local, setup, test…)
├── .env.example            Template of every setting (copied to .env, which is never committed)
├── scripts/setup.js        `npm run setup`: creates .env with random secrets and your tokens
├── server/
│   ├── src/
│   │   ├── server.js       Start-up for `npm run dev` (uses MONGODB_URI, e.g. Atlas)
│   │   ├── app.js          Builds the Express app (full, or ingest-only for the public port)
│   │   ├── config/env.js   Reads and validates .env with Zod; fails fast with clear messages
│   │   ├── models/index.js MongoDB schemas and indexes
│   │   ├── middleware/auth.js  Login cookie: create, clear, verify
│   │   ├── modules/
│   │   │   ├── ingest.js   PUBLIC  /in/:token: capture, verify, dedupe, fan out
│   │   │   └── routes.js   PRIVATE /api/...: login, sources, destinations, events, deliveries, stats, stream, system
│   │   ├── engine/
│   │   │   ├── claim.js    Atomically grabs the next due job (with a lease)
│   │   │   ├── sender.js   Sends the HTTP request to a destination (signing, timeout, SSRF guard)
│   │   │   └── worker.js   Loop: claim → send → record → retry/dead; crash-recovery sweep; auto-pause
│   │   ├── lib/            Small helpers: signatures, backoff, URL guard, validation, errors,
│   │   │                   event bus, event-type labels, sample webhooks, byte conversion
│   │   ├── public/         Internet features: ngrok tunnel, GitHub webhook, auto traffic, status
│   │   └── scripts/        seed (demo data), reset, dev-memory (local MongoDB launcher)
│   └── test/               unit/ and integration/ tests
├── client/src/             React app: App.jsx (all pages), api.js, styles.css, tests
├── tools/receiver/         Demo "your app" (port 4100) + send/traffic/mode command-line tools
└── docs/                   This handbook, API reference, architecture, decisions, screenshots
```

---

## 7. Every screen explained

### 7.1 Sign-in (`/login`)

- **What you see:** email and password fields.
- **What happens:** `POST /api/auth/login` finds the user and compares the password with the **bcrypt** hash. If it matches, the server creates a **JWT** (valid 1 day) and puts it in a cookie named `redrive_session`.
- **Cookie protections:**
  - **HttpOnly:** JavaScript cannot read it, so a script-injection (XSS) attack cannot steal it.
  - **SameSite=Strict:** other websites cannot make your browser send it, which blocks CSRF.
- **Rate limit:** 5 attempts per 15 minutes.
- **Why only one user?** It is a self-hosted, single-owner tool. The owner comes from `OWNER_EMAIL` and `OWNER_PASSWORD`.

### 7.2 Overview (`/overview`)

- **Live webhook endpoint panel:** the public ngrok URL, GitHub webhook status, and auto-traffic counter (from `GET /api/system`).
- **Four counters (last 24 h):**
  - Events captured
  - Delivered (succeeded)
  - Retrying (waiting for the next try)
  - Needs attention (dead)
- **Incoming events chart:** events per hour. MongoDB calculates it with an **aggregation pipeline** using `$dateTrunc`.
- **Destinations list:** enabled or paused. A destination can **auto-pause** after many failures in a row.

### 7.3 Inbox (`/inbox`)

Every captured webhook, newest first. It updates live, and new rows flash blue.

| Column | Meaning |
|---|---|
| **Event** | Method plus **event type**, such as `push`, `star.created`, or `payment.succeeded`; short ID; purple **duplicate** badge for repeats |
| **Source** | Which provider URL received it |
| **Signature** | **verified** (green): genuine. **failed** (red): wrong or missing, stored but never forwarded. **not configured** (amber): the source does not check signatures. |
| **Delivery** | Combined status of its deliveries plus the count. *No delivery* means duplicate, failed signature, or no destinations. |
| **Received** | Arrival time |

**Filters:** by source and by signature result. Filters are stored in the URL, so a view can be bookmarked.

**Send test webhook:** optional button that sends a real signed request through the public path.

**Pagination:** the API uses **cursor pagination**. It returns `nextCursor` (the last item's time and ID) instead of page numbers, which stays correct while new events keep arriving.

### 7.4 Event detail (`/events/:id`)

- **Left: Request:**
  - every header exactly as received
  - the body, formatted when it is JSON
  - the signature result, with the reason if it failed
  - **Copy payload**
- **Right: Deliveries:** one card per destination, with an **attempt timeline** showing each try's number, outcome, HTTP status, time, and duration. Example:

  ```
  Flaky service
  #1  http error  503   12:53:39 · 24 ms
  #2  http error  503   12:53:42 ·  2 ms   ← waited ~2 s
  #3  success     200   12:53:46 ·  3 ms   ← waited ~4 s (doubled)
  ```

- **Buttons:**
  - **Redrive all:** hidden for failed signatures
  - **Redrive:** shown on dead or cancelled deliveries
  - **Retry now:** skips the remaining wait
  - **Cancel**

### 7.5 Needs attention (`/attention`)

Dead and retrying deliveries, grouped by destination.

- **Redrive dead (max 100):** bulk resend after fixing the broken app
- **Redrive:** resends a single delivery

### 7.6 Sources & destinations (`/sources`)

- **Sources:**
  - Create with a name, signature scheme, secret, and duplicate-detection header.
  - **Copy URL** copies the **public** address when ngrok is on.
  - Enable, disable, edit, or delete. Sources with events cannot be deleted; disable them instead.
  - Optional simulator buttons: **Signed webhook**, **Tampered signature**, and **Duplicate delivery**.
- **Destinations:**
  - Set the URL, max attempts, base delay, timeout, and auto-pause threshold.
  - The signing secret is **shown once**, like an API key.
  - Pause, resume, send test, or delete.
- **Seeded sources:**
  - *Git host (sample)*: HMAC. Forwards to *Local app* (always succeeds) and *Flaky service* (fails twice, then succeeds).
  - *Payments (sample)*: Standard Webhooks, with no destination (capture only).
  - *Catch-all (no signature)*: for plain `curl`.
  - **GitHub · PARZIVALPRIME/Redrive**: created automatically when the GitHub token is set.

---

## 8. The journey of one webhook, step by step

Example: you star the repository on GitHub.

1. **GitHub sends it.** GitHub sends `POST https://your-name.ngrok-free.app/in/<token>` with:
   - header `X-GitHub-Event: star`
   - header `X-GitHub-Delivery: <unique id>`
   - header `X-Hub-Signature-256: sha256=<HMAC of body>`
   - a JSON body
2. **ngrok forwards it** through the tunnel to `127.0.0.1:4001`, the public ingest-only server.
3. **Raw capture** (`app.js`): Express reads the body as **raw bytes** (`express.raw`), up to **256 KB**. It is *not* parsed as JSON, because the signature was computed over the exact bytes; re-formatting JSON would break it.
4. **Find the source** (`ingest.js`): the token in the URL identifies the source. If no enabled source matches, the response is **404**.
5. **Verify the signature** (`lib/signatures.js`): Redrive computes `HMAC-SHA256(secret, rawBody)` and compares it with the header using **`timingSafeEqual`**.
6. **Check for duplicates:** if an event with the same `X-GitHub-Delivery` exists, the new one is saved as a duplicate (linked to the original) and returns **200 `duplicate: true`**. No new deliveries are created. A **unique database index** makes this correct even if two copies arrive at the same instant.
7. **Label and save** (`lib/eventType.js`): the event type becomes `star.created` (header + body `action`). The event is stored with headers, raw bytes, and signature result. **Failed signatures are stored too**, but they get **401** and stop here.
8. **Fan out:** one **delivery** (status `pending`) is created per enabled destination. A unique index on `(eventId, destinationId)` prevents double jobs.
9. **Reply fast:** GitHub gets **202 Accepted** at once. GitHub never waits for your app.
10. **Notify the screen:** `publish('event.created')` → the SSE stream → the browser refetches → the new row appears.
11. **The worker takes over** (section 9): within about 0.5 s, it claims the delivery, forwards it, records the result, and retries if needed. Each change is pushed to the screen live.

---

## 9. The delivery engine in depth

### 9.1 The worker loop (`engine/worker.js`)

- Runs inside the API process.
- Every **500 ms**, it looks for due jobs, running up to **5 at a time**.
- Every **30 s**, it also runs the **recovery sweep** (9.7).

### 9.2 Claiming a job safely (`engine/claim.js`)

One **atomic** MongoDB command finds *and* locks the next due job:

```js
Delivery.findOneAndUpdate(
  { $or: [ { status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },  // due jobs
           { status: 'in_progress', lockedUntil: { $lte: now } } ] },                    // abandoned jobs
  { $set: { status: 'in_progress', lockedBy: workerId, lockedUntil: now + 45 s },
    $inc: { attemptCount: 1 } },
  { sort: { nextAttemptAt: 1, createdAt: 1 } }
)
```

Because finding and updating is **one step**, two workers can **never** grab the same job. A test runs two claimers against 20 jobs and checks all 20 claims are unique.

### 9.3 The lease (crash safety)

`lockedUntil = now + 45 seconds`. If the worker crashes mid-send, the job is not stuck forever. After 45 s, it matches the second half of the query and another worker reclaims it.

### 9.4 Sending (`engine/sender.js`)

- Forwards the **original bytes** and headers. It drops `host`, `cookie`, `authorization`, `connection`, and other hop-by-hop headers.
- **Signs what it sends** (Standard Webhooks format), so your app can verify the request came from Redrive:
  - `webhook-id`: the delivery ID, which stays the same across retries
  - `webhook-timestamp`
  - `webhook-signature`: an HMAC using the destination's secret
  - `x-redrive-attempt`
- **Timeout:** 10 s by default (`AbortController`).
- **No redirects:** a redirect could send data somewhere unexpected.
- **SSRF guard:** private or local addresses are blocked unless allowed for the demo (section 15).

### 9.5 Recording the result safely

The result is saved with a filter that includes `lockedBy: myWorkerId`. If this worker lost its lease and someone else took over, the save matches nothing. **A slow, stale worker cannot overwrite a newer result.** This is tested.

| Outcome | New status |
|---|---|
| HTTP 2xx | `succeeded` |
| Failure, attempts left | `retrying`, with `nextAttemptAt = now + backoff` |
| Failure, no attempts left | `dead` → appears in **Needs attention** |

Every try is added to the delivery's `attempts` list.

### 9.6 Exponential backoff with jitter (`lib/backoff.js`)

```
wait = min(maxDelay, baseDelay × 2^(failureNumber − 1)) × random(0.8 … 1.2)
```

With a base of 2 s, the waits are about 2 s, 4 s, 8 s, 16 s, and so on, up to the cap (default 1 hour).

- **Why doubling?** A struggling server gets more time to recover.
- **Why jitter (±20 %)?** If 1,000 jobs failed together, they should not all retry at the same instant (the "thundering herd" problem).

### 9.7 Recovery sweep

If the server crashed **after** saving an event but **before** creating its deliveries, that event would be forgotten. Every 30 s, an aggregation with `$lookup` finds valid events that have enabled destinations but **no** deliveries, and creates them. The unique index makes repeating this safe.

### 9.8 Auto-pause

Each failure increases the destination's `failureStreak`, and a success resets it. At `autoPauseAfter` (default 10) failures in a row, the destination is **paused** so Redrive stops hammering a broken app. Jobs wait until you **Resume** it.

### 9.9 The delivery guarantee: *at least once*

If your app processed a request but Redrive crashed before saving "succeeded," Redrive will send it again later. So Redrive promises **at least once**, not exactly once. Exactly-once delivery over a network is impossible in general. **The standard solution:** your app deduplicates using the `webhook-id` header, which never changes between retries. The demo receiver does exactly this.

---

## 10. Live updates: how the screen changes by itself

1. Something changes, such as a new event or delivery update, and the server calls `publish(...)` on an in-process **EventEmitter**.
2. `GET /api/stream` is a **Server-Sent Events** connection kept open by every browser tab. The server writes each change to it, plus a heartbeat every 20 s.
3. In React, `useLiveUpdates` listens and tells **TanStack Query** to **invalidate** the related data (events, deliveries, stats, sources, system). Those queries refetch, and the screen updates.
4. **Fallback:** pages also poll every 5–15 s in case the stream drops. The sidebar shows *Live updates on* or *Polling fallback*.

**Why SSE and not WebSockets?** We only need server → browser messages. SSE is plain HTTP, reconnects automatically, and works through the Vite proxy. WebSockets would add two-way complexity we do not need.

---

## 11. Going public: ngrok

**Problem:** GitHub cannot reach `http://localhost`.

**What ngrok does:** the ngrok library inside our Node process opens an **outgoing** secure connection to ngrok's servers. ngrok gives us a public address, such as `https://your-name.ngrok-free.app`. When someone sends a request to that address, ngrok passes it back down that connection to our laptop. No router or firewall changes are needed, because the connection goes *out* from the laptop.

**How Redrive uses it** (`server/src/public/index.js`):

1. Starts a second, **ingest-only** Express server on `127.0.0.1:4001` (`createApp({ ingestOnly: true })`).
2. Calls `ngrok.forward({ addr: '127.0.0.1:4001', authtoken: NGROK_AUTHTOKEN, domain: NGROK_DOMAIN })`.
3. Saves the public URL in `publicState`, which is shown on the Overview page and used by **Copy URL**.
4. Closes the tunnel on shutdown.

**The ngrok authtoken** proves to ngrok that the tunnel belongs to *your* account. It is only used between your laptop and ngrok. It is **not** given to GitHub or anyone else.

**Security design:** only `/in/...` is public. Even someone who discovers the URL can only submit webhooks to a source whose secret token they know, and signed sources reject anything not signed with the right secret.

**If ngrok fails** (wrong token, blocked network), Redrive logs it, shows the reason on Overview, and keeps running locally.

---

## 12. The GitHub token: why we need it and how it works

This section is important. Interviewers often ask about it.

### 12.1 Two different secrets, two different jobs

| | **GitHub token** (`GITHUB_TOKEN`) | **Webhook secret** (source secret) |
|---|---|---|
| What it is | A personal access token you create on GitHub | A random string Redrive generates for the GitHub source |
| Direction | **Redrive → GitHub** (Redrive calls GitHub's API) | **GitHub → Redrive** (GitHub signs every webhook with it) |
| Purpose | Lets Redrive **create and delete the webhook** on your repository automatically | Lets Redrive **verify** each incoming webhook really came from GitHub and was not changed |
| Who holds it | Only your `.env` | Redrive (database) **and** GitHub (webhook settings) |
| Sent with webhooks? | **Never** | Never sent either. Only the *signature* made with it is sent. |

### 12.2 Why not just add the webhook by hand?

You could:

1. open **Repository → Settings → Webhooks → Add webhook**
2. paste the ngrok URL and a secret
3. save

But:

- the free ngrok address can **change on every start**, so you would redo this each time
- you would need to copy the source token and secret out of Redrive manually
- a stale webhook would keep failing after you stop

The token makes it **zero-click**: start Redrive, and the webhook is correct.

### 12.3 What happens at startup, step by step (`server/src/public/github.js`)

1. **Make sure a source exists:** Redrive looks for a source named `GitHub · PARZIVALPRIME/Redrive`. If missing, it creates one with:
   - a random URL token
   - **HMAC-SHA256** verification with a **new random secret**
   - `x-github-delivery` as the duplicate-detection header
   - a *Local app* destination
2. **Clean up old webhooks:** it calls `GET https://api.github.com/repos/PARZIVALPRIME/Redrive/hooks` and deletes any webhook whose URL ends with this source's `/in/<token>`. These are leftovers from earlier runs with an old ngrok address.
3. **Create the new webhook:** `POST /repos/PARZIVALPRIME/Redrive/hooks` with:
   ```json
   { "name": "web", "active": true, "events": ["*"],
     "config": { "url": "https://your-name.ngrok-free.app/in/<token>",
                 "content_type": "json", "secret": "<source secret>", "insecure_ssl": "0" } }
   ```
   - `events: ["*"]` means every event type (push, star, issues, pull requests…).
   - `insecure_ssl: "0"` means GitHub must verify ngrok's HTTPS certificate.
   - Every API call sends `Authorization: Bearer <GITHUB_TOKEN>`.
4. **GitHub immediately sends a `ping` event**, which appears in the Inbox. That proves the whole path works.
5. **On shutdown (Ctrl+C):** `DELETE /repos/.../hooks/<id>` removes the webhook.

### 12.4 Then, for every real GitHub event

GitHub computes `HMAC-SHA256(webhook secret, body)` and sends it as `X-Hub-Signature-256`. Redrive recomputes it with the stored secret. If they match, the event is **verified**. If anyone else sends a fake request to the URL, the signature fails and the event is **never forwarded**.

### 12.5 Why the token is safe

- It is **fine-grained**: limited to **one repository** and **one permission** (*Webhooks: Read and write*). It cannot read code, push, or delete anything.
- It **expires** on the date you chose and can be revoked any time.
- It lives only in `.env`, which Git ignores. It is never shown in the UI, logs, or `GET /api/system`.
- **Least privilege:** we asked for the smallest permission that does the job.

### 12.6 Clear error messages

If the token is wrong, Redrive explains what to fix:

- **401** → "invalid or expired"
- **403/404** → "needs *Webhooks: Read and write*, and you must be a repository admin"

These appear on Overview, and the rest of the app keeps working.

---

## 13. Automatic demo traffic

**Goal:** a demo should not depend on someone clicking buttons.

**How it works** (`server/src/public/traffic.js`): every `DEMO_TRAFFIC_SECONDS` (default 10), a timer:

1. Loads enabled sources that have destinations, so each event also shows deliveries and retries. The real GitHub source is excluded, so it stays genuine.
2. Picks what to send:
   - **~80 %** a valid, correctly signed webhook
   - **~10 %** a **tampered** one, where the body is changed after signing, so it fails verification
   - **~10 %** a **duplicate** of the previous one, with the same delivery ID
3. Builds a realistic body (`lib/sampleWebhooks.js`): `payment.succeeded`, `order.created`, `push`, `pull_request.opened`, `customer.updated`, or `invoice.payment_failed`, signed with the source's real scheme and secret.
4. Sends it to the **public ngrok URL** (or the local API if ngrok is off). It travels through the internet and back, exactly like a provider's request.
5. Updates the counter on Overview.

---

## 14. The database design

| Collection | Key fields | Important indexes |
|---|---|---|
| `users` | email, passwordHash *(hidden)* | unique email |
| `sources` | name, **token** *(hidden)*, enabled, verification `{scheme, secret (hidden), toleranceSec}`, dedupeHeader | unique token; unique name |
| `destinations` | sourceId, name, url, enabled, **signingSecret** *(hidden)*, retry `{maxAttempts 5, baseDelayMs 3000, maxDelayMs 1h}`, timeoutMs 10000, autoPauseAfter 10, failureStreak | unique (sourceId, name) |
| `events` | sourceId, receivedAt, method, path, headers[], **body (raw bytes)**, bodySize, contentType, **eventType**, ip, signature `{status, reason}`, dedupeKey *(hidden)*, duplicateOf | (sourceId, receivedAt, _id) for listing; **partial unique** (sourceId, dedupeKey); **TTL 30 days** |
| `deliveries` | eventId, sourceId, destinationId, trigger (`auto`/`redrive`/`test`), redriveOf, **status**, attemptCount, maxAttempts, nextAttemptAt, lockedBy, lockedUntil, **attempts[]**, completedAt | (status, nextAttemptAt, createdAt) for the worker; **partial unique** (eventId, destinationId) for auto jobs; **TTL 30 days** |

**Design decisions to mention:**

- **Attempts are embedded** inside the delivery. There are at most 10, and they are always read with it. That is the textbook reason to embed in MongoDB.
- **`select: false`** on secrets means they are never loaded unless code asks explicitly, so they cannot leak in API responses by accident.
- **TTL indexes:** MongoDB deletes events and deliveries after 30 days automatically.
- **Partial unique indexes** enforce idempotency at the database level, which is safer than checking in code.
- **MongoDB as the queue:** events and jobs are in the same database, so there is no gap between "event saved" and "job queued."
- **Delivery status flow:**

  ```
  pending → in_progress → succeeded
                       ↘ retrying → in_progress → … → dead
  (any pending/retrying) → cancelled  (user cancels or destination deleted)
  ```

---

## 15. Security: every protection explained

| Threat | Protection | Where |
|---|---|---|
| Fake or modified webhooks | HMAC-SHA256 / Standard Webhooks verification over raw bytes; failed ones are never forwarded | `lib/signatures.js`, `ingest.js` |
| Timing attack on signatures | `crypto.timingSafeEqual` (constant-time comparison) | `lib/signatures.js` |
| Replayed old webhooks | Standard Webhooks timestamp must be within 5 minutes | `lib/signatures.js` |
| Duplicate processing | Provider delivery-ID dedupe + unique indexes | `ingest.js`, `models` |
| Password theft | bcrypt hashes; passwords never stored in plain text | `routes.js`, `seed.js` |
| Session theft by script (XSS) | HttpOnly cookie | `middleware/auth.js` |
| Cross-site request forgery | SameSite=Strict cookie | `middleware/auth.js` |
| Password guessing | Login rate limit (5 per 15 min) | `routes.js` |
| Webhook flooding | Ingest rate limit (120 per min per IP); 256 KB body limit | `ingest.js`, `app.js` |
| SSRF (Redrive tricked into calling internal addresses such as `127.0.0.1` or cloud metadata at `169.254.169.254`) | Destination hostnames are resolved and private, loopback, or link-local addresses blocked on save **and** before each send; no redirects | `lib/urlGuard.js`, `sender.js` |
| Dashboard exposed to the internet | Only the ingest-only server (port 4001) is tunnelled | `public/index.js`, `app.js` |
| Secrets leaking in responses | `select: false`; destination secret shown once; `/api/system` contains no secrets | `models`, `routes.js` |
| Bad input | Zod validation on every request | `lib/validate.js` |
| Leaking internals in errors | 500 errors show a generic message; details only in logs | `app.js` |
| Insecure HTTP headers | Helmet | `app.js` |
| Secrets in Git | `.env` is git-ignored; `npm run setup` generates random secrets | `.gitignore`, `scripts/setup.js` |
| Over-powered GitHub token | Fine-grained: one repository, webhooks only, expiring | Section 12 |

---

## 16. Validation and error handling

- **Validation:** Zod schemas check every body and query, such as name length, URL format, retry limits, and allowed values. Failures return:

  ```json
  { "error": { "code": "VALIDATION_FAILED", "message": "The request contains invalid values.",
               "details": [ { "path": "url", "message": "Invalid URL" } ], "requestId": "…" } }
  ```

- **One error format everywhere:** a central Express error handler turns every error into `{ error: { code, message, details, requestId } }`:
  - 400 bad input
  - 401 not signed in or bad signature
  - 404 not found
  - 409 conflict
  - 413 body too large
  - 429 rate limited
  - 500 unexpected
- **Request IDs:** every request gets an ID, returned in the `x-request-id` header, written to logs, and shown in UI errors, so a user's error can be traced to the exact log line.
- **Startup validation:** `.env` is checked with Zod. A missing or short `JWT_SECRET` stops the server with a clear message.
- **Graceful failures:** MongoDB unreachable → clear message and exit. ngrok or GitHub failure → explained on screen, app continues.
- **Frontend:** API errors become `ApiError` objects. Pages show a friendly error box with **Try again**, and forms show the server's message.

---

## 17. Configuration: the `.env` file

| Setting | Purpose |
|---|---|
| `NODE_ENV`, `PORT`, `CLIENT_ORIGIN` | Basic server settings |
| `MONGODB_URI` | Database address. Used by `npm run dev`; `dev:local` uses its own local MongoDB. |
| `JWT_SECRET` | Signs login sessions (≥ 32 characters) |
| `OWNER_EMAIL`, `OWNER_PASSWORD` | Sign-in account |
| `ALLOW_PRIVATE_DESTINATIONS` | Allows `localhost` destinations, needed for the demo receiver |
| `RECEIVER_URL`, `RECEIVER_SECRET` | Demo receiver address and signing secret |
| `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`, `INGEST_PORT` | Public tunnel |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Automatic GitHub webhook |
| `DEMO_TRAFFIC_SECONDS` | Automatic sample traffic |

Empty optional values mean "feature off." `npm run setup` creates the file with strong random secrets. Full instructions are in **SETUP.md**.

---

## 18. How we tested it

**30 automated tests** (`npm test`), run on every push by GitHub Actions together with lint, build, and `npm audit`.

**Unit tests:**

- signatures for both schemes, including tampering and expired timestamps
- backoff growth, cap, and jitter
- URL guard blocking local, private, and non-HTTP destinations
- event-type detection
- **GitHub webhook registration against a fake GitHub API**, covering stale-hook cleanup, the correct payload, and a clear permission error
- the auto-traffic mix

**Integration tests** (real temporary MongoDB, real Express app, real HTTP):

- byte-exact capture
- login cookie flags
- bad signature stored but not forwarded
- duplicate detection
- **two parallel workers never claiming the same job**
- **expired lease reclaimed, and the stale worker's write rejected**
- crash-recovery sweep
- dead-letter redrive
- **fail-then-succeed retry**
- ingest URL visibility
- simulator modes
- event-type labelling
- **public ingest-only app refusing `/api`**
- **automatic traffic arriving with no clicks**

**Client tests:**

- sign-in flow, including the live-endpoint panel
- the empty-Inbox state

**Manual checks** were done in the browser, including live retries, persistence after restart, and screenshots.

**Bugs found and fixed:**

- MongoDB returned bodies as BSON `Binary`, not a Node `Buffer`, which broke signatures. Fixed with `lib/bytes.js`.
- Express 5 made `req.query` read-only, so validated queries are stored in `req.validatedQuery`.
- The Vite proxy rule `/in` also caught `/inbox`, so refreshing the Inbox showed an API 404. Changed the rule to `/in/`.
- **Copy URL** copied a masked URL. Fixed, with a test.
- The event page did not refresh during retries. Fixed by invalidating `['event']` on live updates.
- The ingest path stored the private token in the event. It now stores `/`.

---

## 19. Running modes and the Atlas story

| Command | Database | Data after restart |
|---|---|---|
| `npm run dev:local` | Real `mongod` on your laptop, data in `.data/mongodb` | **Kept** (recommended) |
| `npm run dev:memory` | Same, temporary folder | Wiped |
| `npm run dev` | `MONGODB_URI` (for example, MongoDB Atlas) | Kept in the cloud |

**The Atlas story (a good problem-solving example):** on the company laptop, Atlas would not connect. I investigated:

1. The IP was allowed.
2. DNS worked.
3. Two of the three replica-set servers completed TLS, but one failed with `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`.
4. Node's ordinary HTTPS calls failed with `SELF_SIGNED_CERT_IN_CHAIN`.
5. A **Netskope** security agent was running.

**Conclusion:** corporate TLS inspection, not my code. I did not bypass company security. Instead I added `dev:local`, which runs a real MongoDB locally with persistent data, so the project runs anywhere without Docker or cloud access.

---

## 20. Known limitations and future improvements

| Limitation | Future improvement |
|---|---|
| At-least-once delivery, not exactly once | Already mitigated: receivers deduplicate on `webhook-id` |
| Single owner account | Users, roles, and teams |
| Worker runs inside the API process | Separate worker processes (claims and leases already support it) |
| Live updates use an in-process event bus (single server) | Redis pub/sub or MongoDB change streams for many servers |
| Secrets hidden from APIs but not encrypted at rest | Field-level encryption or a secrets manager |
| DNS rebinding between the SSRF check and the connection is possible | Pin the resolved IP, or use an egress proxy |
| No guaranteed ordering or per-destination rate limits | Per-destination queues and rate limits |
| TTL deletion timing is approximate (MongoDB runs it about once a minute) | Acceptable for retention |
| Free ngrok URL and request limits | Paid domain, or deploy to a cloud host |

---

## 21. Five-minute demo script

**Before:** set `NGROK_AUTHTOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`, and `DEMO_TRAFFIC_SECONDS=10`. Run `npm run dev:local` 5 minutes early, sign in, and keep the repository open on your phone.

1. **Overview:** "Redrive is live on the internet through ngrok, but only the webhook endpoint is public; this dashboard stays private. On startup it registered a webhook on my GitHub repository, and sample traffic is flowing through the public URL."
2. **Inbox:** "New webhooks arrive by themselves through Server-Sent Events. Each is labelled by type. Some are verified, one failed its signature, and one is a duplicate."
3. **Star the repository from your phone:** "That's a real GitHub event: `star.created`, verified with the secret Redrive registered with GitHub."
4. **Open an event with two destinations:** "These are the exact headers and body. Local app succeeded at once. Flaky service returned 503, then 503, then 200, with exponential backoff, and the timeline updated live."
5. **Open a failed signature:** "It was rejected with 401 and stored for investigation, but never forwarded."
6. **Open a duplicate:** "Same delivery ID, so it creates no new jobs. That's idempotency."
7. **Needs attention → Redrive:** "Retries ran out here. After fixing the app, one click resends it."
8. **Close:** "Delivery is at least once with a stable ID for deduplication; job claims are atomic with leases; there are 30 tests, including concurrency, crash recovery, and the public endpoint exposing only webhooks."

---

## 22. Interview questions and model answers

**1. What problem does Redrive solve?**
Webhooks are fire-and-forget. If the receiving app is down or buggy, events are lost, and it is hard to see what happened. Redrive captures every webhook, proves it is genuine, delivers it reliably with retries, and lets you inspect and resend failures.

**2. Why the MERN stack?**
The assessment required it, and it fits well. MongoDB's flexible documents suit webhooks, and its atomic updates let it act as the job queue. Express is ideal for small APIs and raw-body handling. React builds the live dashboard. Node runs the API and worker together and has built-in crypto and fetch.

**3. Why store the raw body instead of parsed JSON?**
Signatures are computed over exact bytes. Parsing and re-serialising changes spacing and key order, so verification would fail. It also lets me forward and display exactly what was sent, even if it is not JSON.

**4. How does signature verification work?**
The provider and Redrive share a secret. The provider sends `HMAC-SHA256(secret, body)`. I recompute it over the raw bytes and compare with `timingSafeEqual` to avoid timing attacks. Standard Webhooks also signs a timestamp, and I reject requests older than 5 minutes to stop replays.

**5. What is a timing attack?**
A normal `===` stops at the first different character, so an attacker measuring response times could guess a signature one character at a time. A constant-time comparison always takes the same time.

**6. Why use MongoDB as a queue instead of Redis or RabbitMQ?**
It means one fewer system to run, and events and jobs share one database, so there is no gap between "saved" and "queued." `findOneAndUpdate` gives atomic claims, and an index on `(status, nextAttemptAt)` keeps polling cheap. At very high scale I would move to a dedicated broker.

**7. How do you stop two workers from processing the same job?**
The claim is one atomic `findOneAndUpdate` that sets `in_progress` and `lockedBy`. MongoDB guarantees only one caller can match and modify a given document. A test proves 20 jobs give 20 unique claims across two parallel claimers.

**8. What if a worker crashes halfway?**
The claim sets a 45-second lease. After it expires, another worker reclaims the job. The crashed worker's late result cannot overwrite the new one, because the save requires `lockedBy` to match.

**9. Is delivery exactly once?**
No, it is at least once, and I say that honestly. If the receiver processed a request but Redrive crashed before recording success, it is sent again. I provide a stable `webhook-id` so receivers can deduplicate, which gives effectively-once processing.

**10. Explain exponential backoff and jitter.**
Each retry waits twice as long as the previous one, up to a cap, which gives a failing service time to recover. Jitter adds ±20 % randomness so many failed jobs do not retry at the same moment.

**11. How do you handle duplicates?**
There are two layers:

- Incoming: the provider's delivery ID with a unique partial index, which is safe even under races.
- Internal: a unique index on `(eventId, destinationId)` for automatic jobs, so fan-out or the recovery sweep can never create duplicate jobs.

**12. What is SSRF and how do you prevent it?**
Server-side request forgery means tricking a server into calling internal addresses. Destination URLs are user input, so I resolve hostnames and block private, loopback, and link-local ranges both when saving and before each send. I also do not follow redirects. The remaining gap, DNS rebinding, is documented.

**13. How does login work, and why cookies instead of localStorage?**
The password is checked against a bcrypt hash. The server then issues a JWT in an HttpOnly, SameSite=Strict cookie. HttpOnly means scripts cannot read it (XSS), and SameSite blocks other sites from sending it (CSRF). Tokens in localStorage can be read by any script on the page.

**14. How do live updates work? Why SSE?**
Server changes are published to an in-process event bus. `/api/stream` pushes them over Server-Sent Events, and React invalidates TanStack Query caches so data refetches. SSE fits because updates go one way; it auto-reconnects and is plain HTTP. Polling is the fallback.

**15. How did you make it receive real webhooks from the internet?**
I used the ngrok Node SDK inside the app. It publishes a separate ingest-only Express server, so only `/in/...` is public and the dashboard stays private. Then, with a fine-grained GitHub token, Redrive registers a webhook on my repository at startup. GitHub sends a `ping`, and every push or star arrives live and signed.

**16. Why do you need a GitHub token, and isn't it risky?**
The token lets Redrive call GitHub's API to create and delete the webhook automatically, because the ngrok URL can change on each run. It is different from the webhook secret, which verifies events. The token is fine-grained: one repository, only *Webhooks: Read and write*, with an expiry date. It stays in `.env` and is never sent with webhooks or shown in the UI. That is least privilege.

**17. Why not expose the whole app through ngrok?**
Least exposure. Providers only need the webhook endpoint. The dashboard, login, and management API stay on localhost, and a test proves the public app returns 404 for `/api` routes.

**18. How do you validate input and handle errors?**
Zod validates every request. A single error handler returns a consistent JSON shape with a request ID, which also appears in logs and headers. 500s hide internal details. The frontend turns errors into friendly messages with a retry option.

**19. How did you test it?**
30 automated tests run in CI. They include real-database integration tests for concurrency, lease expiry, crash recovery, and retries, plus a fake GitHub API to test webhook registration. I also verified live behaviour in the browser.

**20. How would you scale it?**

- Run separate worker processes, which the claims and leases already support.
- Use Redis pub/sub or MongoDB change streams for live updates across servers.
- Add per-destination rate limits.
- Encrypt secrets at rest.
- Use a dedicated message broker at very high volume.

**21. What was the hardest problem?**
Pick one:

- Raw bytes came back from MongoDB as BSON `Binary`, breaking signatures.
- The Atlas TLS investigation that traced the failure to corporate TLS inspection.
- Designing the lease plus owner-checked write so a crashed worker can never corrupt a result.

**22. How did you use AI (Code0)?**
Answer from your own real sessions recorded in `docs/codezero/`: what you asked, what it suggested, **how you verified it** (tests, requests, reading the code), and what you changed or rejected. The assessment values the verification most.

---

## 23. One-page cheat sheet

- **What:** a webhook inbox. Capture → verify → dedupe → store → fan out → deliver with retries → dead-letter → redrive. Live dashboard.
- **Stack:**
  - MongoDB + Mongoose
  - Express 5
  - React 18 + React Router + TanStack Query + Vite
  - Node 24
  - Zod, bcrypt, JWT cookie, Helmet, rate limiting, Pino
  - ngrok SDK, GitHub REST API
  - Vitest, Supertest, mongodb-memory-server, ESLint, GitHub Actions
- **Ports:**
  - 5173 website
  - 4000 private API + worker
  - 4001 public ingest-only (ngrok)
  - 4100 demo receiver
  - 27017 MongoDB
- **Key numbers:**
  - 256 KB body limit
  - worker every 0.5 s, 5 at a time
  - 45 s lease
  - 5 attempts by default
  - backoff ×2 with ±20 % jitter
  - 10 s timeout
  - auto-pause after 10 failures
  - recovery sweep every 30 s
  - 30-day TTL
  - login 5 per 15 min
  - ingest 120 per min
  - 30 tests
- **Guarantee:** at least once; deduplicate on `webhook-id`.
- **Concurrency:** atomic `findOneAndUpdate` claim + lease + owner-checked write.
- **Security:** HMAC + `timingSafeEqual`, replay window, HttpOnly + SameSite cookie, bcrypt, rate limits, SSRF guard, only `/in/` public, Zod, secrets hidden.
- **GitHub token:** Redrive → GitHub API to create and delete the webhook (fine-grained, one repository, webhooks only). **Webhook secret:** GitHub → Redrive signatures.
- **ngrok token:** proves to ngrok that the tunnel is yours; never shared.
