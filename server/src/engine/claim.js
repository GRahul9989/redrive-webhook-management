import { randomUUID } from 'node:crypto';
import { Delivery } from '../models/index.js';

export async function claimDelivery({ workerId = randomUUID(), now = new Date(), leaseMs = 45000 } = {}) {
  const delivery = await Delivery.findOneAndUpdate(
    {
      $or: [
        { status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },
        { status: 'in_progress', lockedUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: 'in_progress', lockedBy: workerId, lockedUntil: new Date(now.getTime() + leaseMs) },
      $inc: { attemptCount: 1 },
    },
    { returnDocument: 'after', sort: { nextAttemptAt: 1, createdAt: 1 } },
  );
  return delivery ? { delivery, workerId } : null;
}
