# API reference

Admin success responses use `{ "data": ... }`; list responses include `nextCursor`. Errors use `{ "error": { "code", "message", "details", "requestId" } }`. Authenticated routes require the `redrive_session` cookie. Ingest is authenticated by its source token and optional signature policy.

## Authentication

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Sign in as the seeded owner; sets session cookie |
| POST | `/api/auth/logout` | Clear the session cookie |
| GET | `/api/auth/me` | Return the current owner |

## Sources and destinations

| Method | Path | Purpose |
|---|---|---|
| GET, POST | `/api/sources` | List or create sources |
| GET, PATCH, DELETE | `/api/sources/:id` | Read/update a source; delete only before events exist |
| POST | `/api/sources/:id/simulate` | Send a real sample webhook through `/in/:token`. Body: `{ "kind": "valid" \| "tampered" \| "duplicate" }`; returns each ingest HTTP status |
| GET | `/api/system` | Public endpoint status: ngrok tunnel URL, GitHub webhook registration, and automatic traffic. It contains no secrets. |
| POST | `/api/sources/:id/destinations` | Create a forwarding destination |
| PATCH, DELETE | `/api/destinations/:id` | Update or remove a destination |
| POST | `/api/destinations/:id/test` | Queue a synthetic test event |

## Events and delivery controls

| Method | Path | Purpose |
|---|---|---|
| POST, PUT, PATCH | `/in/:token` | Capture raw webhook; responds 202, duplicate 200, signature failure 401 |
| GET | `/api/events` | Cursor-paginated event list with source/signature/date filters |
| GET | `/api/events/:id` | Event headers, text/base64 body, deliveries, and attempts |
| POST | `/api/events/:id/redrive` | Create deliveries for enabled destinations |
| GET | `/api/deliveries` | List deliveries by status/source/destination |
| GET | `/api/deliveries/:id` | Read one delivery and attempt history |
| POST | `/api/deliveries/:id/redrive` | Create a linked delivery from a dead/cancelled delivery |
| POST | `/api/deliveries/:id/retry-now` | Make a retrying job due immediately |
| POST | `/api/deliveries/:id/cancel` | Cancel a pending or retrying job |
| POST | `/api/deliveries/redrive` | Redrive up to 100 dead jobs for one destination |
| GET | `/api/stats/overview` | 24-hour event, delivery, destination, and hourly totals |
| GET | `/api/stream` | Authenticated Server-Sent Events |
| GET | `/healthz` | API and MongoDB readiness |

Source verification schemes are `none`, `hmac-sha256-hex` (accepts `x-hub-signature-256`), and `standard-webhooks`. Configure the relevant header and secret at the source. Event bodies are limited to 256 KB.
