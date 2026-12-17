# Redrive Run and Atlas Troubleshooting Log

Date: 2026-12-17

This log records the setup, runtime, and troubleshooting performed for the Redrive workspace. Credentials are intentionally omitted or redacted. Public IP addresses are included because they were relevant to MongoDB Atlas Network Access.

## 1. Initial setup

- Repository: `PARZIVALPRIME/Redrive`
- Branch: `main`
- Runtime: Node.js `v26.13.0`
- npm: `11.20.0`
- Package dependencies were present.
- `.env` was present locally and is Git-ignored.
- MongoDB Atlas was configured in `.env`, not a local MongoDB server.
- A npm warning reported that `mongodb-memory-server@12.0.0` had install scripts that were not yet covered by npm allowScripts. This warning was not the runtime blocker.

## 2. Initial installation and setup

The setup command created `.env` and printed a generated owner password and sign-in email.

The seed command was run, but it could not connect to MongoDB Atlas. The first failure was a `MongooseServerSelectionError`, with Atlas shard connections closing during handshake.

The same connection failure was reproduced when running the persistent application mode.

## 3. Memory-demo run

The recommended database-free mode was started with:

```powershell
npm run dev:memory
```

It started successfully:

- API: `http://127.0.0.1:4000`
- Web: `http://127.0.0.1:5173`
- Demo receiver: `http://127.0.0.1:4100`
- Temporary MongoDB: connected
- Demo data: seeded

The memory demo was tested by sending real signed webhooks. The demo receiver accepted valid payloads, rejected or retried the configured flaky endpoint, and the API showed both event and delivery updates.

All test suites, lint, and build passed after the memory-demo setup.

## 4. Live UI verification

The following pages were checked:

### Overview

- Shows events captured during the last 24 hours.
- Shows successful, retrying, dead, and needs-attention delivery totals.
- Shows an hourly incoming-event chart.
- Lists configured destinations and whether they are enabled.
- Refreshes every 10 seconds and refreshes immediately through live update events.

### Inbox

- Lists captured webhook events newest first.
- Displays HTTP method, source, signature status, delivery status, and received time.
- Supports filtering by source and signature result.
- Supports selecting an event for full header, body, signature, and attempt details.
- `Send test webhook` sends a real signed request through the public ingest route.
- The Inbox refreshes every five seconds and also subscribes to Server-Sent Events.

### Needs attention

- Lists retrying and dead deliveries grouped by destination.
- `Redrive` requeues one delivery.
- `Redrive dead (max 100)` requeues up to 100 dead deliveries for a destination.
- Refreshes every five seconds and through live update events.

### Sources and destinations

- Displays incoming ingest URLs for configured sources.
- Supports creating, editing, disabling, enabling, and deleting sources.
- Supports adding, editing, pausing, resuming, testing, and deleting destinations.
- Source simulator buttons send real requests through the public ingest route:
  - Signed webhook
  - Tampered signature
  - Duplicate delivery
  - Test webhook for an unsigned source

## 5. Dynamic-update verification

The API, web app, demo receiver, and temporary MongoDB were started together.

Verified behavior:

- The API health endpoint reported `status: ok` and `mongo: connected`.
- The web application returned HTTP 200.
- A signed webhook returned HTTP 202 and was stored.
- The local destination succeeded.
- The flaky destination returned 503 twice and succeeded on attempt three.
- Server-Sent Events delivered `event.created` and `delivery.updated` notifications.
- The newly sent event appeared in the Inbox and became the latest event.

## 6. Port collisions

Some initial runs encountered `EADDRINUSE` on ports `4000`, `4100`, or `5173`.

Observed causes:

- Another Vite process was already listening on `5173`.
- Another demo receiver was already listening on `4100`.
- Coordinated startup exited and stopped the remaining processes.

Resolution:

- Stop the existing Redrive processes.
- Start one copy only with `npm run dev:memory`.
- On Windows, answer `Y` to the batch-job termination prompt when stopping the process.

## 7. Atlas connection issues

The public network addresses observed during troubleshooting were:

- `119.235.55.180`
- `119.235.55.181`
- `119.235.55.182`

Later checks showed the public IP changing within the `119.235.55.179-182` range. Some exact `/32` entries therefore became stale.

Atlas entries observed:

- `24.239.143.88/32`, recorded as an Auto Setup entry.
- `119.235.55.179/32`, recorded as Active.
- `119.235.55.180/32`, recorded as Active and including the current IP at that point.
- `119.235.55.181/32`, added for the Redrive PC and recorded as Active.

A `119.235.55.0/24` development entry was recommended because the public address was changing inside that subnet. It should only be used temporarily for local development and removed afterward.

Direct connectivity observations:

- Port `27017` was reachable to all three Atlas shard hosts.
- Two shard hosts completed a verified TLS connection.
- One shard host intermittently failed with `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`, consistent with TLS interception or a network security product.

Atlas cluster dashboard observations:

- Cluster status: ACTIVE
- Storage: 142.4 MB of 512 MB
- Tier: FREE
- Connections: 0 while no Atlas client was connected
- Read/write throughput: 0 while no application was writing to Atlas

Those dashboard values do not prove application success. The definitive check is the API health endpoint:

```text
http://127.0.0.1:4000/healthz
```

Expected for an Atlas connection:

```json
{"status":"ok","mongo":"connected"}
```

## 8. Credential exposure and remediation

A database URI containing the Atlas username and password was disclosed in an IDE selection and in earlier troubleshooting output.

Required remediation:

1. Rotate or replace the Atlas database user password.
2. Remove the old password from `.env`.
3. Set `authSource=admin` unless the database user is created in a different authentication database.
4. Do not paste a MongoDB URI or password into chat or source control.
5. Keep `.env` Git-ignored.
6. Continue using the memory demo until persistent Atlas authentication is verified.

The URI was stored only in local `.env` and is not committed.

## 9. Code and configuration fixes made

### Setup guidance

- `scripts/setup.js` now directs a zero-MongoDB setup to `npm run dev:memory`.
- It warns if a process-level `MONGODB_URI` overrides `.env`.
- It continues to support persistent setup with `--mongo`.

### Seed failure handling

- `server/src/scripts/seed.js` now uses a 15-second server-selection timeout.
- It prints concise Atlas/network guidance instead of a large Mongoose stack dump.
- It suggests `npm run dev:memory` for database-free operation.

### Request logging

- `server/src/app.js` now serializes request logs to retain request ID, method, URL, and status only.
- Session cookies, authorization headers, response headers, and user-provided header values are no longer emitted in normal request logs.

### Documentation

- `HOW-TO-RUN.md` now distinguishes setup of `.env` from setup of a persistent MongoDB database.
- `README.md` now recommends `npm run dev:memory` for the easiest demo and explains environment-variable precedence.

## 10. Verification summary

Final memory-mode and code verification performed:

- Server tests: passed, 18 tests.
- Client tests: passed, 2 tests.
- Total tests: 20 passed.
- ESLint: passed.
- Production client build: passed.
- API health: `ok`.
- MongoDB health in memory mode: `connected`.
- Web server: HTTP 200.
- SSE live updates: received `event.created` and `delivery.updated`.
- Signed webhook: captured and forwarded successfully.
- Flaky receiver: retry behavior observed.

## 11. Commands

Database-free demo:

```powershell
npm run dev:memory
```

Persistent MongoDB demo, after Atlas IP and credentials are verified:

```powershell
npm run seed
npm run dev
```

Send a test webhook:

```powershell
npm run demo:send
```

Start continuous traffic:

```powershell
npm run demo:traffic
```

Run all checks:

```powershell
npm test
npm run lint
npm run build
```

## 12. Persistent Atlas resolution checklist

1. Rotate the Atlas database password.
2. Update `.env` with only the password change.
3. Use `authSource=admin` unless Atlas was configured differently.
4. Add the exact current public IP or a temporary matching CIDR.
5. Wait until the Network Access entry shows Active.
6. Run a read-only connection test or `npm run dev`.
7. Open `/healthz` and require `mongo: connected`.
8. Run `npm run seed` only if the database should be cleared and seeded intentionally.
