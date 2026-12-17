# Code0 Activity 2 — MongoDB Database Design Analysis

## Task

Analyze the MongoDB database design and data models used in the Redrive project, focusing on `server/src/models/index.js`.

The objective was to understand the Mongoose models, schema fields, relationships, indexes, validation rules, and how the database supports webhook ingestion, delivery tracking, retries, and redrive.

## Prompt used

I am preparing the Redrive project for a Software Developer Intern technical assessment.

Analyze the MongoDB database design and data models used in this project.

Focus primarily on:
`server/src/models/index.js`

Identify and explain:

1. Every MongoDB model or collection defined in this file.
2. The important fields in each schema and what they represent.
3. How the Event, Delivery, Source, Destination, and User data are related.
4. The purpose of important indexes, including unique, compound, partial, and TTL indexes, wherever present.
5. Schema validation rules and default values.
6. How the database design supports webhook ingestion, delivery tracking, retries, and redrive.
7. Any important data-integrity or performance considerations visible in the implementation.

Explain everything in beginner-friendly language, using the exact model names, field names, and index definitions from the source code.

For every finding, mention the exact file and relevant schema or field.

Do not assume that a feature exists unless it is supported by the code. If something is not defined in this file, clearly say so.

This is a read-only analysis task. Do not modify, create, or delete any files. Do not change the source code.

## How Code0 helped

Code0 analyzed `server/src/models/index.js` and identified the five exported Mongoose models:

- `User`
- `Source`
- `Destination`
- `Event`
- `Delivery`

It also identified the embedded schemas:

- `headerSchema`, used inside the Event model.
- `attemptSchema`, used inside the Delivery model.

Code0 explained the purpose of important fields, references between documents, schema validation, default values, unique indexes, compound indexes, partial indexes, and TTL indexes.

It also connected the database design to webhook ingestion, delivery processing, retry scheduling, and redrive.

## Independent verification

I independently inspected the complete source file:

`server/src/models/index.js`

The following findings were verified directly against the source code.

### 1. Exported Mongoose models

Confirmed that the file exports exactly five Mongoose models:

- `User`: stores account information, including `email` and `passwordHash`.
- `Source`: represents an incoming webhook source and stores its token and verification configuration.
- `Destination`: represents a target URL where webhook events are delivered.
- `Event`: stores incoming webhook data and associated metadata.
- `Delivery`: tracks the delivery of an event to a destination, including status and attempt history.

Confirmed that `headerSchema` and `attemptSchema` are embedded schemas rather than separately exported MongoDB models.

### 2. User schema

Verified the following fields:

- `email`: required, unique, lowercase, and trimmed.
- `passwordHash`: required and configured with `select: false`.
- `timestamps`: automatically adds `createdAt` and `updatedAt`.

The `select: false` setting prevents the password hash from being included in ordinary Mongoose query results unless explicitly selected.

### 3. Source schema

Verified important fields:

- `name`: required, trimmed, minimum length 2 and maximum length 60.
- `token`: required, unique, immutable, and hidden from ordinary query results.
- `enabled`: defaults to `true`.
- `verification.scheme`: supports `none`, `hmac-sha256-hex`, and `standard-webhooks`.
- `verification.secret`: hidden from ordinary query results.
- `verification.toleranceSec`: defaults to 300 seconds, with minimum 1 and maximum 3600.
- `dedupeHeader`: optional, trimmed, maximum length 100.

Verified the unique index:

`{ name: 1 }`

### 4. Destination schema

Verified that a destination references a Source using `sourceId`.

Important fields include:

- `name` and `url`
- `enabled`
- `signingSecret`
- `retry.maxAttempts`
- `retry.baseDelayMs`
- `retry.maxDelayMs`
- `timeoutMs`
- `autoPauseAfter`
- `failureStreak`

Verified the default retry configuration:

- Maximum attempts: 5
- Base delay: 3000 milliseconds
- Maximum delay: 3600000 milliseconds
- Request timeout: 10000 milliseconds
- Automatic pause threshold: 10 failures

Verified the unique compound index:

`{ sourceId: 1, name: 1 }`

This prevents a source from having multiple destinations with the same name.

### 5. Event schema

Verified that an Event references its Source through `sourceId`.

Important fields include:

- `receivedAt`
- `method`
- `path`
- `headers`
- `body`
- `bodySize`
- `contentType`
- `eventType`
- `ip`
- `signature.status`
- `signature.reason`
- `dedupeKey`
- `duplicateOf`

Verified that `headers` uses the embedded `headerSchema`, which has `name` and `value` fields and disables its own `_id`.

Verified the following indexes:

- `{ sourceId: 1, receivedAt: -1, _id: -1 }`
- `{ sourceId: 1, dedupeKey: 1 }` with a unique constraint and partial filter for string-valued `dedupeKey`.
- `{ receivedAt: 1 }` with a TTL expiration of 30 days.

The partial unique index applies when a string deduplication key is present. The `duplicateOf` field references another Event document.

### 6. Delivery schema

Verified that a Delivery references:

- An Event through `eventId`.
- A Source through `sourceId`.
- A Destination through `destinationId`.

Important fields include:

- `trigger`
- `redriveOf`
- `status`
- `attemptCount`
- `maxAttempts`
- `nextAttemptAt`
- `lockedBy`
- `lockedUntil`
- `attempts`
- `completedAt`

Verified that the allowed delivery statuses are:

- `pending`
- `in_progress`
- `retrying`
- `succeeded`
- `dead`
- `cancelled`

Verified that the embedded `attemptSchema` records attempt number, start time, duration, outcome, status code, error, and response snippet. It disables its own `_id`.

Verified the following Delivery indexes:

- `{ status: 1, nextAttemptAt: 1, createdAt: 1 }`
- `{ status: 1, lockedUntil: 1 }`
- `{ destinationId: 1, createdAt: -1 }`
- `{ sourceId: 1, createdAt: -1 }`
- `{ eventId: 1, destinationId: 1 }` with a unique constraint and partial filter for `trigger: 'auto'`.
- `{ createdAt: 1 }` with a TTL expiration of 30 days.

The partial unique index prevents multiple automatic deliveries for the same Event and Destination combination, while allowing redrive and test deliveries to have separate records.

### 7. Database relationships and workflow

The schema references establish these relationships:

- One Source can be associated with multiple Events.
- One Source can have multiple Destinations.
- One Event can be associated with multiple Deliveries.
- Each Delivery references its Event, Source, and Destination.
- A Delivery contains an embedded array of attempt records.
- An Event can reference another Event through `duplicateOf`.
- A redriven Delivery can reference its original Delivery through `redriveOf`.

The database therefore supports storing incoming events separately from their individual destination delivery records.

### 8. Important technical corrections and observations

Independent inspection clarified several details:

1. `headerSchema` and `attemptSchema` are embedded schemas, not separately exported models.
2. The User schema defines account fields but does not, by itself, enforce a single-user account limit.
3. Indexes improve query performance and enforce applicable uniqueness constraints. Atomic claiming is performed by the `findOneAndUpdate()` operation in `server/src/engine/claim.js`, not by an index alone.
4. The Event deduplication index applies to string-valued `dedupeKey` fields and is scoped by `sourceId`.
5. The Delivery partial unique index applies to automatic deliveries, allowing separate redrive and test records.
6. TTL indexes specify expiration after 30 days, but MongoDB's TTL cleanup runs asynchronously rather than guaranteeing deletion at the exact expiry time.

## Findings and corrections

The independent source inspection confirmed that Code0 correctly identified the five exported Mongoose models, the embedded schemas, the important field definitions, and the main database indexes.

The inspection also clarified the distinction between embedded schemas and independent models, the role of atomic delivery claiming, and the asynchronous nature of TTL cleanup.

No unsupported database features were added to the report.

## Outcome

Code0 provided a useful explanation of the Redrive database architecture. Independent inspection of `server/src/models/index.js` confirmed the model definitions, field constraints, default values, references, and indexes.

This activity improved my understanding of how MongoDB document relationships and indexes support webhook ingestion, event storage, delivery tracking, retry scheduling, and redrive.

No source-code modifications were made during this activity.

## Evidence

- Code0 database analysis response: retained in the development conversation.
- Independent source inspection: `server/src/models/index.js`.
- Verified exported models: `User`, `Source`, `Destination`, `Event`, and `Delivery`.
- Verified embedded schemas: `headerSchema` and `attemptSchema`.
- Verified schema indexes and TTL configurations directly against the source code.