# Design decisions and limitations

## Decisions

1. **At-least-once, not exactly-once:** MongoDB leases recover work after crashes, but a crash after a destination accepts a request and before Redrive records the response can cause a repeat. Consumers should deduplicate by `webhook-id`.
2. **MongoDB queue, no extra queue service:** one atomic document claim is the core engineering problem and keeps the local stack small. Job state survives API restarts.
3. **No multi-document transaction:** event storage and fan-out are separate writes. A periodic recovery sweep finds eligible events with no delivery records; a partial unique index makes repeated fan-out safe.
4. **Embedded attempts:** each delivery has a configured maximum of at most ten attempts, so history remains bounded and is read with its delivery.
5. **SSE with polling fallback:** updates travel one way, so Server-Sent Events are simpler than a WebSocket protocol. Lists poll if a stream is unavailable.
6. **Single-owner cookie authentication:** the assessment needs a usable demo, not team management. An HTTP-only, SameSite=Strict cookie keeps the JWT out of script-readable storage.
7. **Raw body verification:** webhook HMACs are calculated over exact received bytes; parsing and reserializing JSON would invalidate legitimate signatures.

## Known limitations

- Destination IP validation is vulnerable to DNS rebinding between lookup and connection. Treat Redrive as a local assessment application and add network egress controls before any public deployment.
- Secrets are not encrypted at rest.
- Ordering and per-destination rate limiting are not implemented.
- Multi-process queue contention is tested at the claim operation, not as a deployed worker cluster.
- The in-memory demo receiver loses its duplicate cache on restart.
- The assessment requires actual Code0 usage records. Complete those from genuine sessions; this repository does not fabricate them.
