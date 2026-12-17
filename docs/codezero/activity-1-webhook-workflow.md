# Code0 Activity 1 — Webhook Delivery Workflow Analysis

## Task
Analyze the complete Redrive webhook delivery workflow, from incoming webhook ingestion to delivery, retry handling, dead-letter processing, and redrive.

## Prompt used
I am preparing the Redrive project for a Software Developer Intern technical assessment.

Analyze the complete webhook delivery workflow in this codebase.

Trace the flow from:
1. Receiving an incoming webhook at `/in/:token`.
2. Validating and storing the event.
3. Creating delivery records.
4. The worker claiming a delivery.
5. Sending the webhook to the destination.
6. Handling success and failure responses.
7. Retry scheduling using exponential backoff.
8. Moving failed deliveries to dead-letter state.
9. Redriving a failed delivery.

Identify the exact files, functions, and responsibilities involved at each stage.

Explain the workflow in beginner-friendly language. Include the important database operations and how the components communicate.

This was a read-only analysis task. No code modifications were requested.

## How Code0 helped
Code0 traced the major components of the webhook delivery pipeline and identified the important source files and functions:

- `server/src/modules/ingest.js`
- `server/src/models/index.js`
- `server/src/engine/claim.js`
- `server/src/engine/sender.js`
- `server/src/engine/worker.js`
- `server/src/lib/backoff.js`
- `server/src/modules/routes.js`

It explained the roles of ingestion, signature verification, event persistence, delivery creation, worker processing, retries, and redrive.

## Independent verification
I independently inspected the following files:

1. `server/src/modules/ingest.js`
   - Verified raw-body validation and the 256 KB payload limit.
   - Verified source lookup and signature verification.
   - Verified duplicate detection and event persistence.
   - Verified that invalid-signature events are stored but not forwarded.
   - Verified delivery creation using `Delivery.insertMany()`.

2. `server/src/engine/worker.js`
   - Verified delivery processing through `processClaim()`.
   - Verified success, retrying, and dead states.
   - Verified retry scheduling and attempt-history recording.
   - Identified `recoverUnfannedEvents()` as a recovery mechanism.
   - Verified destination failure-streak tracking and automatic pausing.

3. `server/src/engine/claim.js`
   - Verified atomic claiming using `Delivery.findOneAndUpdate()`.
   - Verified worker ownership through `lockedBy`.
   - Verified the 45-second lease through `lockedUntil`.
   - Verified attempt-count increments and recovery of expired leases.

4. Additional worker recovery verification
   - Verified that `recoverUnfannedEvents()` uses MongoDB aggregation to find eligible events without delivery records.
   - Verified that the worker periodically performs this recovery sweep, with a default interval of 30 seconds.
   - Verified that expired delivery leases can be reclaimed by another worker.

## Verification boundaries
- The ingestion, worker processing, and atomic delivery-claim behavior were independently checked against source code.
- The redrive database behavior was independently inspected in `server/src/modules/routes.js`.
- The 30 passing tests were existing project tests executed separately from Code0's analysis.
## Findings and corrections
- Invalid-signature events are persisted for inspection, but the ingestion route rejects them before destination delivery creation.
- Duplicate detection is conditional on a valid signature and a configured deduplication header.
- The worker periodically recovers eligible events that have no delivery records.
- Expired in-progress leases can be reclaimed by another worker.
- Independently verified the redrive implementation in `server/src/modules/routes.js`.
- Confirmed that redrive creates a new Delivery document rather than resetting the original delivery.
- Confirmed that `trigger: 'redrive'` and `redriveOf` preserve the relationship with the original delivery.
- Verified that individual delivery redrive accepts only dead or cancelled deliveries and requires an available event and enabled destination.
- Verified that events with failed signatures cannot be redriven.

## Outcome
Code0 provided a useful architecture-level explanation of the webhook delivery workflow. Independent source-code inspection confirmed ingestion, delivery processing, retry handling, atomic delivery claiming, recovery of unfanned events, and redrive behavior.

No source-code modifications were made during this activity.

## Evidence
- Code0 analysis response: retained in the development conversation.
- Independent source inspection:
  - `server/src/modules/ingest.js`
  - `server/src/engine/worker.js`
  - `server/src/engine/claim.js`
  - `server/src/modules/routes.js`
- Automated project tests: 30 tests passed.
