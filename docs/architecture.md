# Architecture

## Components

- **React client:** Vite development server, React Router routes, TanStack Query for server state, and an API wrapper that always sends cookies.
- **Express API:** one Node process handles authenticated management APIs, raw webhook ingestion, the delivery worker, and the SSE stream.
- **MongoDB:** durable sources, destinations, events, deliveries, and the seeded owner.
- **Demo receiver:** a local HTTP fixture at port 4100 with `ok`, `fail`, and `slow` modes. Its `/hooks/flaky` path rejects attempts 1–2 (using the `x-redrive-attempt` header) and accepts attempt 3, so retries are visible without manual steps.
- **Simulator:** `POST /api/sources/:id/simulate` builds a sample payload, signs it with the source's own scheme and secret, and sends it over HTTP to the public `/in/:token` endpoint. It exercises the same ingestion path as a real provider; `npm run demo:traffic` does the same continuously from the command line.

## Ingestion and delivery

1. `POST`, `PUT`, or `PATCH /in/:token` is parsed as a raw Buffer with a 256 KB cap.
2. The source token is resolved and an optional HMAC or Standard Webhooks signature is checked against the exact bytes.
3. An event is stored. Invalid signatures remain inspectable but never fan out.
4. If a configured provider delivery header has already been seen, the new event is marked as a duplicate and receives no delivery jobs.
5. Enabled destinations receive one automatic delivery each. A partial unique index makes automatic fan-out idempotent.
6. The worker atomically claims due jobs with `findOneAndUpdate`, sets an expiring lease and increments the attempt number.
7. It forwards the raw body with a stable `webhook-id` and an outbound Standard Webhooks signature. Only 2xx is success; redirects are not followed.
8. A write filtered by delivery ID, in-progress state, and lock owner records the result. Failures are retried with bounded exponential backoff and jitter; exhausted jobs become dead-lettered.
9. SSE sends change notices; the client invalidates cached queries. Inbox and attention views also poll as a fallback.

The recovery sweep looks for valid non-duplicate events with enabled destinations but no deliveries. It replays fan-out after a crash between the event insert and the delivery inserts.

## Data model

- **Source:** name, hidden random token, signature policy and optional deduplication header.
- **Destination:** source, URL, retry policy, timeout, hidden signing secret, and failure-streak auto-pause setting.
- **Event:** source, method, path, original headers, exact body bytes, signature verdict, duplicate link, and receive time.
- **Delivery:** event/destination references, trigger, lifecycle state, attempt count, due time, lease, and bounded attempt history.
- **User:** the single seeded account with a bcrypt password hash.

Attempts are embedded in deliveries because their count is bounded and they are read with the delivery. Events and deliveries have 30-day TTL indexes; MongoDB TTL cleanup is asynchronous.

## Trust boundaries

- Admin routes require a signed, HTTP-only, SameSite=Strict JWT cookie.
- Webhook input is unauthenticated by design and is constrained by token lookup, body-size limit, signature checks, and rate limiting.
- Destination URLs are untrusted. URL validation checks HTTP(S), DNS resolution, and private address ranges at creation and immediately before sending. The DNS check and connection are not pinned to one address, so rebinding remains a limitation. Restrict egress in any real deployment.
- Private destinations are blocked by default. Enabling `ALLOW_PRIVATE_DESTINATIONS` is only for the local demo receiver.
- Source and destination secrets do not appear in list/detail responses. Destination signing secrets are returned once when the destination is created.

## Delivery guarantee

The system provides at-least-once delivery. A worker can lose its lease after a remote receiver accepts a request but before Redrive records success. A later worker may send the same message again; the stable `webhook-id` lets consumers deduplicate it.
