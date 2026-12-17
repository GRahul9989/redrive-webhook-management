import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { asyncRoute } from '../lib/asyncRoute.js';
import { AppError } from '../lib/errors.js';
import { eventBus, publish } from '../lib/eventBus.js';
import { toBuffer } from '../lib/bytes.js';
import { buildSampleRequest } from '../lib/sampleWebhooks.js';
import { publicState } from '../public/state.js';
import { assertPublicHttpUrl } from '../lib/urlGuard.js';
import { validate } from '../lib/validate.js';
import { requireAuth, setSessionCookie, clearSessionCookie } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { Destination, Delivery, Event, Source, User } from '../models/index.js';

const router = Router();
const rateLimitHandler = (message) => (req, res, _next, options) =>
  res.status(options.statusCode).json({
    error: { code: 'RATE_LIMITED', message, details: [], requestId: req.id },
  });
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skip: () => env.NODE_ENV === 'test',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: rateLimitHandler('Too many sign-in attempts.'),
});
const idSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier.');
const objectId = (value) => {
  if (!idSchema.safeParse(String(value)).success) throw new AppError(404, 'NOT_FOUND', 'Resource not found.');
  return String(value);
};
const nameSchema = z.string().trim().min(2).max(60);
const sourceInput = z.object({
  name: nameSchema,
  enabled: z.boolean().optional(),
  verification: z
    .object({
      scheme: z.enum(['none', 'hmac-sha256-hex', 'standard-webhooks']).default('none'),
      secret: z.string().min(16).optional(),
      toleranceSec: z.number().int().min(1).max(3600).default(300),
    })
    .optional(),
  dedupeHeader: z.string().trim().max(100).optional(),
}).strict();
const destinationInput = z.object({
  name: nameSchema,
  url: z.string().url().max(2048),
  enabled: z.boolean().optional(),
  signingSecret: z.string().min(16).optional(),
  retry: z
    .object({
      maxAttempts: z.number().int().min(1).max(10).default(5),
      baseDelayMs: z.number().int().min(100).max(600000).default(3000),
      maxDelayMs: z.number().int().min(1000).max(86400000).default(3600000),
    })
    .strict()
    .optional(),
  timeoutMs: z.number().int().min(500).max(30000).optional(),
  autoPauseAfter: z.number().int().min(0).max(100).optional(),
}).strict();
const loginInput = z.object({ email: z.string().email(), password: z.string().min(1) }).strict();
const pagingInput = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
}).passthrough();

function publicSource(source) {
  const item = source.toObject ? source.toObject() : { ...source };
  const { token } = item;
  delete item.token;
  if (item.verification) item.verification = { ...item.verification, secret: undefined };
  return {
    ...item,
    ingestUrl: `/in/${token ?? '••••••••'}`,
  };
}

function publicDestination(destination) {
  const item = destination.toObject ? destination.toObject() : destination;
  delete item.signingSecret;
  return item;
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!value.date || !idSchema.safeParse(value.id).success) throw new Error('invalid');
    const date = new Date(value.date);
    if (Number.isNaN(date.getTime())) throw new Error('invalid');
    return { date, id: value.id };
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'The pagination cursor is invalid.');
  }
}

function encodeCursor(document, dateField) {
  return Buffer.from(
    JSON.stringify({ date: document[dateField].toISOString(), id: String(document._id) }),
  ).toString('base64url');
}

router.post('/auth/login', loginLimiter, validate(loginInput), asyncRoute(async (req, res) => {
  const user = await User.findOne({ email: req.body.email.toLowerCase() }).select('+passwordHash');
  const valid = user && (await bcrypt.compare(req.body.password, user.passwordHash));
  if (!valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  setSessionCookie(res, user._id);
  res.json({ data: { email: user.email } });
}));

router.post('/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

router.get('/auth/me', requireAuth, asyncRoute(async (req, res) => {
  const user = await User.findById(req.userId).lean();
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  res.json({ data: { email: user.email } });
}));

router.use(requireAuth);

router.get('/sources', asyncRoute(async (_req, res) => {
  const sources = await Source.find().sort({ createdAt: 1 }).select('+token').lean();
  const destinations = await Destination.find({ sourceId: { $in: sources.map((source) => source._id) } }).lean();
  const bySource = new Map();
  for (const destination of destinations) {
    const key = String(destination.sourceId);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(publicDestination(destination));
  }
  res.json({
    data: sources.map((source) => ({
      ...publicSource(source),
      destinations: bySource.get(String(source._id)) ?? [],
    })),
  });
}));

router.post('/sources', validate(sourceInput), asyncRoute(async (req, res) => {
  const input = req.body;
  const verification = input.verification ?? { scheme: 'none', toleranceSec: 300 };
  if (verification.scheme !== 'none' && !verification.secret) {
    throw new AppError(400, 'VALIDATION_FAILED', 'A signing secret is required for verification.', [
      { path: 'verification.secret', message: 'Required for the selected scheme.' },
    ]);
  }
  const source = await Source.create({
    name: input.name,
    enabled: input.enabled ?? true,
    token: randomBytes(16).toString('hex'),
    verification,
    dedupeHeader: input.dedupeHeader,
  });
  res.status(201).json({ data: { ...publicSource(source), ingestUrl: `/in/${source.token}` } });
}));

router.get('/sources/:id', asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  const source = await Source.findById(id).select('+token');
  if (!source) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
  const destinations = await Destination.find({ sourceId: id }).sort({ createdAt: 1 }).lean();
  res.json({ data: { ...publicSource(source), destinations: destinations.map(publicDestination) } });
}));

router.patch('/sources/:id', validate(sourceInput.partial()), asyncRoute(async (req, res) => {
  const sourceId = objectId(req.params.id);
  const update = { ...req.body };
  if (update.verification && update.verification.scheme !== 'none') {
    const current = await Source.findById(sourceId).select('+verification.secret');
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
    if (!update.verification.secret) {
      if (current.verification.scheme !== update.verification.scheme || !current.verification.secret) {
        throw new AppError(400, 'VALIDATION_FAILED', 'A signing secret is required for verification.', [
          { path: 'verification.secret', message: 'Required when changing the verification scheme.' },
        ]);
      }
      update.verification.secret = current.verification.secret;
    }
  }
  const source = await Source.findByIdAndUpdate(sourceId, { $set: update }, {
    returnDocument: 'after',
    runValidators: true,
  }).select('+token');
  if (!source) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
  res.json({ data: publicSource(source) });
}));

router.delete('/sources/:id', asyncRoute(async (req, res) => {
  const sourceId = objectId(req.params.id);
  if (await Event.exists({ sourceId })) {
    throw new AppError(409, 'SOURCE_HAS_EVENTS', 'Disable a source with captured events instead of deleting it.');
  }
  const source = await Source.findByIdAndDelete(sourceId);
  if (!source) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
  await Destination.deleteMany({ sourceId });
  res.status(204).end();
}));

const simulateInput = z.object({ kind: z.enum(['valid', 'tampered', 'duplicate']).default('valid') }).strict();

// Sends a real HTTP request through the public ingest endpoint, exactly as a provider would.
router.post('/sources/:id/simulate', validate(simulateInput), asyncRoute(async (req, res) => {
  const source = await Source.findById(objectId(req.params.id)).select('+token +verification.secret').lean();
  if (!source) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
  if (!source.enabled) throw new AppError(409, 'SOURCE_DISABLED', 'Enable the source before sending a test webhook.');
  const { kind } = req.body;
  const request = buildSampleRequest({
    scheme: source.verification.scheme,
    secret: source.verification.secret,
    dedupeHeader: source.dedupeHeader,
    tamper: kind === 'tampered',
  });
  const target = `http://127.0.0.1:${req.socket.localPort}/in/${source.token}`;
  const send = async () => {
    const response = await fetch(target, { method: 'POST', headers: request.headers, body: request.body });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, eventId: body.eventId ?? body.error?.details?.[0]?.message ?? null, duplicate: Boolean(body.duplicate) };
  };
  const results = [await send()];
  if (kind === 'duplicate') results.push(await send());
  res.status(201).json({ data: { kind, results } });
}));

router.post('/sources/:id/destinations', validate(destinationInput), asyncRoute(async (req, res) => {
  const sourceId = objectId(req.params.id);
  if (!(await Source.exists({ _id: sourceId }))) throw new AppError(404, 'NOT_FOUND', 'Source not found.');
  await assertPublicHttpUrl(req.body.url, { allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS });
  const destination = await Destination.create({
    sourceId,
    ...req.body,
    signingSecret: req.body.signingSecret ?? randomBytes(32).toString('hex'),
  });
  res.status(201).json({
    data: { ...publicDestination(destination), signingSecret: destination.signingSecret },
  });
}));

router.patch('/destinations/:id', validate(destinationInput.partial()), asyncRoute(async (req, res) => {
  const destinationId = objectId(req.params.id);
  const update = { ...req.body };
  if (req.body.url) {
    await assertPublicHttpUrl(req.body.url, { allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS });
  }
  if (update.enabled === true) update.failureStreak = 0;
  const destination = await Destination.findByIdAndUpdate(
    destinationId,
    { $set: update },
    { returnDocument: 'after', runValidators: true },
  );
  if (!destination) throw new AppError(404, 'NOT_FOUND', 'Destination not found.');
  res.json({ data: publicDestination(destination) });
}));

router.delete('/destinations/:id', asyncRoute(async (req, res) => {
  const id = objectId(req.params.id);
  const destination = await Destination.findByIdAndDelete(id);
  if (!destination) throw new AppError(404, 'NOT_FOUND', 'Destination not found.');
  await Delivery.updateMany(
    { destinationId: id, status: { $in: ['pending', 'retrying'] } },
    { $set: { status: 'cancelled', completedAt: new Date() } },
  );
  res.status(204).end();
}));

router.post('/destinations/:id/test', asyncRoute(async (req, res) => {
  const destination = await Destination.findById(req.params.id);
  if (!destination) throw new AppError(404, 'NOT_FOUND', 'Destination not found.');
  if (!destination.enabled) throw new AppError(409, 'DESTINATION_PAUSED', 'Enable the destination before testing.');
  const event = await Event.create({
    sourceId: destination.sourceId,
    method: 'POST',
    path: '/',
    headers: [{ name: 'content-type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify({ type: 'redrive.test', createdAt: new Date().toISOString() })),
    bodySize: 64,
    eventType: 'redrive.test',
    signature: { status: 'not_configured' },
  });
  const delivery = await Delivery.create({
    eventId: event._id,
    sourceId: destination.sourceId,
    destinationId: destination._id,
    trigger: 'test',
    maxAttempts: destination.retry.maxAttempts,
  });
  publish('event.created', { eventId: String(event._id) });
  res.status(202).json({ data: { deliveryId: String(delivery._id) } });
}));

router.get('/events', validate(pagingInput, 'query'), asyncRoute(async (req, res) => {
  const { limit, cursor, sourceId, signature, from, to } = req.validatedQuery;
  const filter = {};
  if (sourceId) filter.sourceId = objectId(sourceId);
  if (signature) filter['signature.status'] = signature;
  if (from || to) {
    filter.receivedAt = {};
    if (from) filter.receivedAt.$gte = new Date(from);
    if (to) filter.receivedAt.$lte = new Date(to);
    if (Object.values(filter.receivedAt).some((date) => Number.isNaN(date.getTime()))) {
      throw new AppError(400, 'INVALID_DATE', 'Date filters must be valid timestamps.');
    }
  }
  const decoded = decodeCursor(cursor);
  if (decoded) {
    filter.$or = [
      { receivedAt: { $lt: decoded.date } },
      { receivedAt: decoded.date, _id: { $lt: decoded.id } },
    ];
  }
  const events = await Event.find(filter)
    .sort({ receivedAt: -1, _id: -1 })
    .limit(limit + 1)
    .select('-body')
    .lean();
  const hasMore = events.length > limit;
  if (hasMore) events.pop();
  const deliverySummaries = await Delivery.aggregate([
    { $match: { eventId: { $in: events.map((event) => event._id) } } },
    { $group: { _id: '$eventId', statuses: { $push: '$status' }, count: { $sum: 1 } } },
  ]);
  const summaries = new Map(deliverySummaries.map((row) => [String(row._id), row]));
  const data = events.map((event) => ({
    ...event,
    deliverySummary: summaries.get(String(event._id)) ?? { count: 0, statuses: [] },
  }));
  res.json({
    data,
    nextCursor: hasMore && events.length ? encodeCursor(events[events.length - 1], 'receivedAt') : null,
  });
}));

router.get('/events/:id', asyncRoute(async (req, res) => {
  const event = await Event.findById(objectId(req.params.id)).lean();
  if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
  const deliveries = await Delivery.find({ eventId: event._id })
    .sort({ createdAt: 1 })
    .populate('destinationId', 'name url')
    .lean();
  res.json({
    data: {
      ...event,
      bodyText: toBuffer(event.body).toString('utf8'),
      bodyBase64: toBuffer(event.body).toString('base64'),
      deliveries,
    },
  });
}));

router.post('/events/:id/redrive', asyncRoute(async (req, res) => {
  const event = await Event.findById(objectId(req.params.id));
  if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
  if (event.signature.status === 'failed') {
    throw new AppError(409, 'SIGNATURE_INVALID', 'An event with an invalid signature cannot be redriven.');
  }
  const destinationIds = Array.isArray(req.body?.destinationIds) ? req.body.destinationIds : null;
  const filter = { sourceId: event.sourceId, enabled: true };
  if (destinationIds) filter._id = { $in: destinationIds.map(objectId) };
  const destinations = await Destination.find(filter).lean();
  if (destinations.length === 0) throw new AppError(422, 'NO_ENABLED_DESTINATIONS', 'No enabled destinations were selected.');
  const created = await Delivery.insertMany(
    destinations.map((destination) => ({
      eventId: event._id,
      sourceId: event.sourceId,
      destinationId: destination._id,
      trigger: 'redrive',
      maxAttempts: destination.retry.maxAttempts,
    })),
  );
  created.forEach((delivery) => publish('delivery.updated', {
    deliveryId: String(delivery._id),
    eventId: String(event._id),
  }));
  res.status(201).json({ data: created });
}));

router.get('/deliveries', validate(pagingInput, 'query'), asyncRoute(async (req, res) => {
  const { limit, cursor, status, destinationId, sourceId } = req.validatedQuery;
  const filter = {};
  if (status) {
    const allowed = ['pending', 'in_progress', 'retrying', 'succeeded', 'dead', 'cancelled'];
    if (!allowed.includes(status)) throw new AppError(400, 'INVALID_STATUS', 'Unknown delivery status.');
    filter.status = status;
  }
  if (destinationId) filter.destinationId = objectId(destinationId);
  if (sourceId) filter.sourceId = objectId(sourceId);
  const decoded = decodeCursor(cursor);
  if (decoded) filter.$or = [{ createdAt: { $lt: decoded.date } }, { createdAt: decoded.date, _id: { $lt: decoded.id } }];
  const deliveries = await Delivery.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate('destinationId', 'name url')
    .populate('eventId', 'receivedAt method path signature')
    .lean();
  const hasMore = deliveries.length > limit;
  if (hasMore) deliveries.pop();
  res.json({
    data: deliveries,
    nextCursor: hasMore ? encodeCursor(deliveries[deliveries.length - 1], 'createdAt') : null,
  });
}));

router.get('/deliveries/:id', asyncRoute(async (req, res) => {
  const delivery = await Delivery.findById(objectId(req.params.id))
    .populate('destinationId', 'name url')
    .populate('eventId', 'receivedAt method path')
    .lean();
  if (!delivery) throw new AppError(404, 'NOT_FOUND', 'Delivery not found.');
  res.json({ data: delivery });
}));

router.post('/deliveries/:id/redrive', asyncRoute(async (req, res) => {
  const original = await Delivery.findById(objectId(req.params.id));
  if (!original) throw new AppError(404, 'NOT_FOUND', 'Delivery not found.');
  if (!['dead', 'cancelled'].includes(original.status)) {
    throw new AppError(409, 'DELIVERY_IN_FLIGHT', 'Only dead or cancelled deliveries can be redriven.');
  }
  const [event, destination] = await Promise.all([
    Event.findById(original.eventId),
    Destination.findById(original.destinationId),
  ]);
  if (!event || !destination?.enabled) {
    throw new AppError(409, 'DESTINATION_UNAVAILABLE', 'The event or enabled destination is unavailable.');
  }
  if (event.signature.status === 'failed') {
    throw new AppError(409, 'SIGNATURE_INVALID', 'An event with an invalid signature cannot be redriven.');
  }
  const delivery = await Delivery.create({
    eventId: original.eventId,
    sourceId: original.sourceId,
    destinationId: original.destinationId,
    trigger: 'redrive',
    redriveOf: original._id,
    maxAttempts: destination.retry.maxAttempts,
  });
  publish('delivery.updated', { deliveryId: String(delivery._id), eventId: String(event._id) });
  res.status(201).json({ data: delivery });
}));

router.post('/deliveries/:id/retry-now', asyncRoute(async (req, res) => {
  const delivery = await Delivery.findOneAndUpdate(
    { _id: objectId(req.params.id), status: 'retrying' },
    { $set: { nextAttemptAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!delivery) throw new AppError(409, 'INVALID_DELIVERY_STATE', 'Only retrying deliveries can be retried now.');
  publish('delivery.updated', { deliveryId: String(delivery._id), eventId: String(delivery.eventId) });
  res.json({ data: delivery });
}));

router.post('/deliveries/:id/cancel', asyncRoute(async (req, res) => {
  const delivery = await Delivery.findOneAndUpdate(
    { _id: objectId(req.params.id), status: { $in: ['pending', 'retrying'] } },
    { $set: { status: 'cancelled', completedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!delivery) throw new AppError(409, 'DELIVERY_FINISHED', 'Only pending or retrying deliveries can be cancelled.');
  publish('delivery.updated', { deliveryId: String(delivery._id), eventId: String(delivery.eventId) });
  res.json({ data: delivery });
}));

router.post('/deliveries/redrive', validate(z.object({ destinationId: idSchema }).strict()), asyncRoute(async (req, res) => {
  const destinationId = req.body.destinationId;
  const destination = await Destination.findById(destinationId).lean();
  if (!destination) throw new AppError(404, 'NOT_FOUND', 'Destination not found.');
  const oldDeliveries = await Delivery.find({ destinationId, status: 'dead' })
    .sort({ createdAt: 1 })
    .limit(100)
    .lean();
  const docs = oldDeliveries.map((old) => ({
    eventId: old.eventId,
    sourceId: old.sourceId,
    destinationId,
    trigger: 'redrive',
    redriveOf: old._id,
    maxAttempts: destination.retry.maxAttempts,
  }));
  const created = docs.length ? await Delivery.insertMany(docs) : [];
  res.status(202).json({ data: { count: created.length } });
}));

router.get('/stats/overview', asyncRoute(async (_req, res) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [events, deliveries, destinations] = await Promise.all([
    Event.countDocuments({ receivedAt: { $gte: since } }),
    Delivery.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Destination.find().select('name enabled').lean(),
  ]);
  const statuses = Object.fromEntries(deliveries.map(({ _id, count }) => [_id, count]));
  const hourly = await Event.aggregate([
    { $match: { receivedAt: { $gte: since } } },
    { $group: { _id: { $dateTrunc: { date: '$receivedAt', unit: 'hour' } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  res.json({
    data: {
      window: '24h',
      events,
      deliveries: statuses,
      destinations: destinations.map(({ _id, name, enabled }) => ({ id: _id, name, enabled })),
      hourly,
    },
  });
}));

router.get('/system', (_req, res) => {
  res.json({ data: publicState });
});

router.get('/stream', (req, res, next) => {
  if (!req.cookies?.redrive_session) return next(new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
  const listener = (message) => res.write(`event: ${message.type}\ndata: ${JSON.stringify(message)}\n\n`);
  eventBus.on('change', listener);
  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.off('change', listener);
  });
});

export { router as apiRouter };
