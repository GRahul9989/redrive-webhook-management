import { randomUUID } from 'node:crypto';
import { claimDelivery } from './claim.js';
import { sendDelivery } from './sender.js';
import { retryDelayMs } from '../lib/backoff.js';
import { AppError } from '../lib/errors.js';
import { publish } from '../lib/eventBus.js';
import { Delivery, Destination, Event } from '../models/index.js';
import { env } from '../config/env.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function recoverUnfannedEvents() {
  const orphaned = await Event.aggregate([
    { $match: { 'signature.status': { $ne: 'failed' }, duplicateOf: null } },
    {
      $lookup: {
        from: 'deliveries',
        localField: '_id',
        foreignField: 'eventId',
        as: 'deliveries',
      },
    },
    {
      $lookup: {
        from: 'destinations',
        let: { sourceId: '$sourceId' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$sourceId', '$$sourceId'] }, { $eq: ['$enabled', true] }] } } },
        ],
        as: 'destinations',
      },
    },
    { $match: { deliveries: { $size: 0 }, destinations: { $ne: [] } } },
    { $sort: { receivedAt: 1 } },
    { $limit: 100 },
    { $project: { _id: 1, sourceId: 1 } },
  ]);
  for (const event of orphaned) {
    const destinations = await Destination.find({ sourceId: event.sourceId, enabled: true }).lean();
    if (!destinations.length) continue;
    try {
      await Delivery.insertMany(
        destinations.map((destination) => ({
          eventId: event._id,
          sourceId: event.sourceId,
          destinationId: destination._id,
          trigger: 'auto',
          maxAttempts: destination.retry.maxAttempts,
        })),
        { ordered: false },
      );
    } catch (error) {
      if (error.code !== 11000 && !error.writeErrors?.every((entry) => entry.code === 11000)) throw error;
    }
  }
  return orphaned.length;
}

export async function processClaim(claim, logger = console) {
  const { delivery, workerId } = claim;
  const startedAt = new Date();
  let result;
  let destination;
  try {
    destination = await Destination.findById(delivery.destinationId).lean();
    if (!destination?.enabled) {
      await Delivery.updateOne(
        { _id: delivery._id, status: 'in_progress', lockedBy: workerId },
        {
          $set: {
            status: 'retrying',
            lockedBy: null,
            lockedUntil: null,
            nextAttemptAt: new Date(Date.now() + 30000),
          },
          $inc: { attemptCount: -1 },
        },
      );
      publish('delivery.updated', { deliveryId: String(delivery._id), eventId: String(delivery.eventId) });
      return;
    } else {
      result = await sendDelivery(delivery);
    }
  } catch (error) {
    result = {
      outcome: error instanceof AppError ? 'configuration_error' : 'network_error',
      error: error.message.slice(0, 500),
    };
    logger.error({ err: error, deliveryId: delivery._id }, 'Delivery processing failed');
  }

  const completedAt = new Date();
  const successful = result.outcome === 'success';
  const dead = delivery.attemptCount >= delivery.maxAttempts || result.outcome === 'configuration_error';
  const status = successful ? 'succeeded' : dead ? 'dead' : 'retrying';
  const delay = destination
    ? retryDelayMs(Math.max(1, delivery.attemptCount), {
        baseMs: destination.retry.baseDelayMs,
        maxMs: destination.retry.maxDelayMs,
      })
    : 3000;
  const update = await Delivery.findOneAndUpdate(
    { _id: delivery._id, status: 'in_progress', lockedBy: workerId },
    {
      $set: {
        status,
        lockedBy: null,
        lockedUntil: null,
        nextAttemptAt: successful ? completedAt : new Date(completedAt.getTime() + delay),
        completedAt: successful || dead ? completedAt : null,
      },
      $push: {
        attempts: {
          number: delivery.attemptCount,
          startedAt: result.startedAt ?? startedAt,
          durationMs: result.durationMs ?? Date.now() - startedAt.getTime(),
          outcome: result.outcome,
          statusCode: result.statusCode ?? null,
          error: result.error ?? null,
          responseSnippet: result.responseSnippet ?? '',
        },
      },
    },
    { returnDocument: 'after' },
  );
  if (update) publish('delivery.updated', { deliveryId: String(update._id), eventId: String(update.eventId) });
  if (update && destination && result.outcome !== 'configuration_error') {
    if (successful) {
      await Destination.updateOne({ _id: destination._id }, { $set: { failureStreak: 0 } });
    } else {
      const current = await Destination.findByIdAndUpdate(
        destination._id,
        { $inc: { failureStreak: 1 } },
        { returnDocument: 'after' },
      ).lean();
      if (current?.autoPauseAfter > 0 && current.failureStreak >= current.autoPauseAfter) {
        const paused = await Destination.findOneAndUpdate(
          { _id: current._id, enabled: true, failureStreak: { $gte: current.autoPauseAfter } },
          { $set: { enabled: false } },
          { returnDocument: 'after' },
        ).lean();
        if (paused) publish('destination.paused', { destinationId: String(paused._id) });
      }
    }
  }
}

export function startWorker({ logger, pollMs = 500, concurrency = 5, recoveryIntervalMs = 30000 } = {}) {
  const workerLogger = logger ?? console;
  let stopping = false;
  let active = new Set();
  let lastTickAt = null;
  let lastRecoveryAt = 0;
  const tick = async () => {
    lastTickAt = new Date();
    if (Date.now() - lastRecoveryAt >= recoveryIntervalMs) {
      await recoverUnfannedEvents();
      lastRecoveryAt = Date.now();
    }
    while (!stopping && active.size < concurrency) {
      const claim = await claimDelivery({ workerId: randomUUID() });
      if (!claim) break;
      const task = processClaim(claim, workerLogger)
        .catch((error) => workerLogger.error({ err: error }, 'Worker task failed'))
        .finally(() => active.delete(task));
      active.add(task);
    }
  };
  const loop = (async () => {
    while (!stopping) {
      try {
        await tick();
      } catch (error) {
        workerLogger.error({ err: error }, 'Worker poll failed');
      }
      if (env.NODE_ENV !== 'test') await sleep(pollMs);
      else await sleep(pollMs);
    }
  })();

  return {
    get lastTickAt() {
      return lastTickAt;
    },
    tick,
    async stop() {
      stopping = true;
      await loop;
      await Promise.allSettled([...active]);
    },
  };
}
