import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { Destination, Delivery, Event, Source, User } from '../models/index.js';

try {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
} catch (error) {
  console.error(
    'Could not connect to MongoDB. Check MONGODB_URI and, for Atlas, allow this computer in Network Access.',
  );
  console.error('For a temporary database-free demo, run "npm run dev:memory" instead of "npm run seed".');
  console.error(`MongoDB error: ${error.message}`);
  process.exit(1);
}
await Promise.all([
  User.deleteMany({}),
  Source.deleteMany({}),
  Destination.deleteMany({}),
  Event.deleteMany({}),
  Delivery.deleteMany({}),
]);

const user = await User.create({
  email: env.OWNER_EMAIL.toLowerCase(),
  passwordHash: await bcrypt.hash(env.OWNER_PASSWORD, 12),
});
const sourceSecret = 'demo-source-secret-change-me';
const github = await Source.create({
  name: 'Git host (sample)',
  token: randomBytes(16).toString('hex'),
  verification: { scheme: 'hmac-sha256-hex', secret: sourceSecret, toleranceSec: 300 },
  dedupeHeader: 'x-github-delivery',
});
const payments = await Source.create({
  name: 'Payments (sample)',
  token: randomBytes(16).toString('hex'),
  verification: { scheme: 'standard-webhooks', secret: randomBytes(32).toString('hex'), toleranceSec: 300 },
  dedupeHeader: 'webhook-id',
});
const destination = await Destination.create({
  sourceId: github._id,
  name: 'Local app',
  url: env.RECEIVER_URL,
  signingSecret: env.RECEIVER_SECRET,
  retry: { maxAttempts: 5, baseDelayMs: 3000, maxDelayMs: 30000 },
  timeoutMs: 10000,
});
// The demo receiver rejects the first two attempts on /flaky, so retries are visible live.
await Destination.create({
  sourceId: github._id,
  name: 'Flaky service',
  url: `${env.RECEIVER_URL.replace(/\/$/, '')}/flaky`,
  signingSecret: env.RECEIVER_SECRET,
  retry: { maxAttempts: 5, baseDelayMs: 2000, maxDelayMs: 15000 },
  timeoutMs: 10000,
  autoPauseAfter: 0,
});
const catchAll = await Source.create({
  name: 'Catch-all (no signature)',
  token: randomBytes(16).toString('hex'),
  verification: { scheme: 'none', toleranceSec: 300 },
});
await Destination.create({
  sourceId: catchAll._id,
  name: 'Local app (catch-all)',
  url: env.RECEIVER_URL,
  signingSecret: env.RECEIVER_SECRET,
  retry: { maxAttempts: 5, baseDelayMs: 3000, maxDelayMs: 30000 },
  timeoutMs: 10000,
});

const kinds = [
  ['push', { ref: 'refs/heads/main', repository: { full_name: 'demo/blackbelt' }, commits: 2 }],
  ['pull_request.opened', { action: 'opened', number: 12, title: 'Update webhook handler' }],
  ['check_run.completed', { conclusion: 'success', name: 'ci / test' }],
  ['release.published', { tag_name: 'v1.2.0', draft: false }],
];
for (let index = 0; index < 40; index += 1) {
  const [type, data] = kinds[index % kinds.length];
  const receivedAt = new Date(Date.now() - (index * 4 + (index % 5) * 11) * 60 * 1000);
  const rawBody = Buffer.from(JSON.stringify({
    action: type,
    delivery: `sample-${index + 1}`,
    repository: 'demo/blackbelt',
    created_at: receivedAt.toISOString(),
    data,
  }));
  const isInvalid = index === 8 || index === 23;
  const event = await Event.create({
    sourceId: index % 4 === 0 ? payments._id : github._id,
    receivedAt,
    method: 'POST',
    path: '/',
    headers: [
      { name: 'content-type', value: 'application/json' },
      { name: 'x-github-delivery', value: `sample-${index + 1}` },
      { name: 'x-github-event', value: type },
    ],
    body: rawBody,
    bodySize: rawBody.length,
    contentType: 'application/json',
    eventType: type,
    signature: isInvalid
      ? { status: 'failed', reason: 'Signature mismatch (seeded sample)' }
      : index % 4 === 0
        ? { status: 'verified', reason: null }
        : { status: 'verified', reason: null },
    dedupeKey: `sample-${index + 1}`,
  });
  if (isInvalid) continue;
  const eventDestination = index % 4 === 0 ? null : destination;
  if (!eventDestination) continue;
  let status = 'succeeded';
  let attempts = [{
    number: 1,
    startedAt: receivedAt,
    durationMs: 27 + (index % 70),
    outcome: 'success',
    statusCode: 200,
    responseSnippet: '{"accepted":true}',
  }];
  if (index === 5 || index === 17 || index === 31) {
    status = 'dead';
    attempts = Array.from({ length: 5 }, (_, attempt) => ({
      number: attempt + 1,
      startedAt: new Date(receivedAt.getTime() + attempt * 3000),
      durationMs: 29,
      outcome: 'http_error',
      statusCode: 503,
      error: 'Destination returned 503',
      responseSnippet: 'receiver set to fail',
    }));
  }
  await Delivery.create({
    eventId: event._id,
    sourceId: event.sourceId,
    destinationId: destination._id,
    maxAttempts: 5,
    status,
    attemptCount: attempts.length,
    attempts,
    completedAt: status === 'succeeded' || status === 'dead' ? new Date(receivedAt.getTime() + 3000) : null,
    nextAttemptAt: receivedAt,
  });
}

await writeFile(
  fileURLToPath(new URL('../../../tools/receiver/.redrive-demo.json', import.meta.url)),
  JSON.stringify({ sourceToken: github.token, catchAllToken: catchAll.token }),
);
console.log(`Seeded owner: ${user.email}`);
console.log('Demo source tokens saved to tools/receiver/.redrive-demo.json');
console.log('For the seeded owner password, use OWNER_PASSWORD from your local .env file.');
await mongoose.disconnect();
