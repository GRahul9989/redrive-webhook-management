# Redrive build plan

## What the two files say

- The assessment email requires a functional MERN application, clear structure, validation and error handling, testing of major workflows, known limitations, a public GitHub repository, and **3–5 documented Code0 activities** with independent verification.
- The blueprint selects **Redrive**: a local-first webhook inbox that captures and verifies requests, forwards them to configured destinations, retries failures, records attempts, and supports manual redrive.
- The core technical demonstration is a MongoDB-backed, lease-based delivery queue. The expected delivery guarantee is **at least once**, not exactly once.
- The initial workspace contains the assessment PDF and blueprint only; there is no application scaffold yet.

## First: establish the real time available

The email is dated December 15, 2026 and asks for submission within 72 hours of receipt. Confirm the actual received time and deadline in Gmail before scheduling work. Do not restart the blueprint's 72-hour schedule from now if that clock is already running.

## Build order

### 1. Confirm setup and scope

- Confirm the exact deadline, VS Code version, CodeZero sign-in/provider, and whether Docker and MongoDB are available.
- Create a public GitHub repository and a small MERN workspace with linting, environment validation, a MongoDB health check, and a React shell.
- Add CodeZero to the repository and verify indexing. Commit early so its code graph can see the default branch.
- Keep the vertical slice small: one seeded owner, one source, one destination, webhook capture, delivery, retry, attempt history, and redrive.

### 2. Implement the backend vertical slice

- Preserve incoming request bytes; enforce the 256 KB limit and verify configured signatures before creating deliveries.
- Persist events and delivery state in MongoDB. Make ingestion idempotent where a provider delivery ID is available.
- Build the queue around an atomic due-job claim and an expiring lease. Record every attempt, use bounded exponential backoff with jitter, and guard completion writes with the lock owner.
- Forward the original body, use a stable delivery ID across retries, time out requests, and do not follow redirects.
- Add the local receiver fixture with success/failure modes so the retry sequence is repeatable without internet access.

### 3. Add the user-facing workflow

- Show an inbox and event detail with request headers/body, signature result, delivery status, and attempt timeline.
- Provide a clear failed-delivery view and a redrive action.
- Add source/destination setup only as far as required to configure and demonstrate the vertical slice.
- Prefer working polling to a broken live stream; add SSE only if the core workflow and tests are stable.

### 4. Verify before expanding

- Unit-test signing and backoff.
- Integration-test byte-exact capture, success, failure/retry/recovery, dead-letter, redrive, duplicate handling, and lease recovery.
- Test that parallel claimers do not claim the same delivery and that a stale lease owner cannot overwrite a newer result.
- Run the full demo twice from a reset database. Then freeze features and spend remaining time on defects, README, screenshots/video, clean-clone setup, and submission.

## Defer if time is short

Overview charts, bulk actions, advanced filtering, multiple users/roles, deployment, payload transformations, destination ordering/rate limits, and styling beyond a clear responsive interface. Preserve the core delivery workflow and its tests first.

## CodeZero: how to use it and document it

I can read and edit workspace files here, but I cannot see or control the CodeZero extension panel installed in your VS Code. Use the extension in VS Code and share its response or screenshots if you want me to help assess them.

1. In VS Code, sign into CodeZero and its supported chat provider. Add this repository in its Files view and confirm indexing with the CodeZero indexing-status command. If the repository is not indexed, ask a simple question about a committed file and check that the answer cites it.
2. After committing the scaffold and architecture, use Planned mode to ask CodeZero for a delivery-engine plan. Review the questions, edit/approve the plan yourself, and inspect every diff and test.
3. Once backend code exists, use Code Graph to check which files read/write deliveries and whether controllers bypass services. Compare its answer with a code search.
4. If a real integration bug occurs, ask Bug Hunter to trace the symptom. Reproduce it with a failing test before accepting a fix. Do not invent a bug just to fill a log.
5. Once redrive exists, ask CodeZero to trace the UI action through API/service/database and back to the UI; verify the path with a real request and logs.
6. Near feature freeze, request an independent review. Triage findings, add tests for accepted findings, and record why any finding was rejected.

Keep **3–5 actual activity records** under `docs/codezero/`. For each, save the date, task, prompt, useful output, what you independently checked, what you accepted/rejected and why, the resulting commit/test evidence, and any screenshot. Do not claim an activity or result that did not happen. Summarize the records in the README's AI-development section; the assessment explicitly says you must be able to explain and validate the implementation yourself.

## Documentation and submission checklist

- README: problem, features, stack, architecture/data flow, setup/run commands, tests, screenshots/demo, CodeZero summary, prior art, known limitations, and honest tool-use disclosure.
- `docs/architecture.md`, `docs/api.md`, and `docs/decisions.md` for the final implementation, not just the intended design.
- `docs/codezero/` with 3–5 completed activity records and supporting evidence.
- `.env.example` with variable names only; never commit credentials or secrets.
- Public GitHub repository, green tests/CI, a clean-clone check, and a rehearsed demo.

## Important claims and risks

- Describe delivery as **at least once**; destinations should deduplicate using the stable delivery ID.
- Keep the documented limitation that the initial implementation tests a single worker and does not guarantee ordering.
- Treat destination URLs as untrusted input. Validate URL schemes and block loopback/private/link-local destinations; the blueprint notes that DNS rebinding remains a limitation unless address resolution and connection handling are pinned safely.
- Do not claim exactly-once delivery, production scale, or competitive performance without evidence.
