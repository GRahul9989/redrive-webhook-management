import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { publish } from '../lib/eventBus.js';
import { detectEventType } from '../lib/eventType.js';
import { verifySignature } from '../lib/signatures.js';
import { AppError } from '../lib/errors.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { Destination, Delivery, Event, Source } from '../models/index.js';

const router = Router();
const ingestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  skip: () => process.env.NODE_ENV === 'test',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res, _next, options) =>
    res.status(options.statusCode).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many webhook requests.',
        details: [],
        requestId: req.id,
      },
    }),
});
const bodyLimitBytes = 256 * 1024;
const headerPairs = (rawHeaders) => {
  const result = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    result.push({ name: rawHeaders[i], value: rawHeaders[i + 1] });
  }
  return result;
};

async function recordDuplicate(source, payload, original) {
  const duplicate = await Event.create({ ...payload, duplicateOf: original._id });
  publish('event.created', { eventId: String(duplicate._id), duplicate: true });
  return duplicate;
}

router.all('/:token', ingestLimiter, asyncRoute(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(400, 'INVALID_BODY', 'Webhook body could not be read as raw bytes.');
  }
  if (req.body.byteLength > bodyLimitBytes) {
    throw new AppError(413, 'BODY_TOO_LARGE', 'Webhook payloads are limited to 256 KB.');
  }

  const source = await Source.findOne({ token: req.params.token, enabled: true })
    .select('+token +verification.secret')
    .lean();
  if (!source) throw new AppError(404, 'SOURCE_NOT_FOUND', 'Webhook source not found.');

  const headers = headerPairs(req.rawHeaders ?? []);
  const signature = source.verification.scheme === 'none'
    ? { valid: true, reason: null }
    : verifySignature({
        scheme: source.verification.scheme,
        headers: headers.map(({ name, value }) => [name, value]),
        body: req.body,
        secret: source.verification.secret,
        toleranceSec: source.verification.toleranceSec,
      });
  const getHeader = (name) =>
    headers.find(({ name: headerName }) => headerName.toLowerCase() === name.toLowerCase())?.value;
  const dedupeKey = signature.valid && source.dedupeHeader
    ? getHeader(source.dedupeHeader)?.slice(0, 200)
    : undefined;
  const payload = {
    sourceId: source._id,
    method: req.method,
    path: '/',
    headers,
    body: req.body,
    bodySize: req.body.byteLength,
    contentType: getHeader('content-type') ?? 'application/octet-stream',
    eventType: detectEventType(headers, req.body),
    ip: req.ip,
    signature: {
      status: source.verification.scheme === 'none' ? 'not_configured' : signature.valid ? 'verified' : 'failed',
      reason: signature.reason,
    },
    dedupeKey,
  };

  if (dedupeKey) {
    const existing = await Event.findOne({ sourceId: source._id, dedupeKey }).select('+dedupeKey').lean();
    if (existing) {
      await recordDuplicate(source, { ...payload, dedupeKey: undefined }, existing);
      return res.status(200).json({ eventId: String(existing._id), duplicate: true });
    }
  }

  let event;
  try {
    event = await Event.create(payload);
  } catch (error) {
    if (error.code !== 11000 || !dedupeKey) throw error;
    const original = await Event.findOne({ sourceId: source._id, dedupeKey }).select('+dedupeKey');
    if (!original) throw error;
    await recordDuplicate(source, { ...payload, dedupeKey: undefined }, original);
    return res.status(200).json({ eventId: String(original._id), duplicate: true });
  }
  publish('event.created', { eventId: String(event._id) });

  if (!signature.valid) {
    throw new AppError(401, 'SIGNATURE_INVALID', signature.reason, [
      { path: 'eventId', message: String(event._id) },
    ]);
  }

  const destinations = await Destination.find({ sourceId: source._id, enabled: true }).lean();
  if (destinations.length) {
    try {
      const created = await Delivery.insertMany(
        destinations.map((destination) => ({
          eventId: event._id,
          sourceId: source._id,
          destinationId: destination._id,
          trigger: 'auto',
          maxAttempts: destination.retry.maxAttempts,
        })),
        { ordered: false },
      );
      created.forEach((delivery) => publish('delivery.updated', {
        deliveryId: String(delivery._id),
        eventId: String(event._id),
      }));
    } catch (error) {
      if (error.code !== 11000 && !error.writeErrors?.every((entry) => entry.code === 11000)) throw error;
    }
  }
  res.status(202).json({ eventId: String(event._id) });
}));

export { router as ingestRouter };
