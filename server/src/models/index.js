import mongoose from 'mongoose';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

const sourceSchema = new Schema(
  {
    name: { type: String, required: true, minlength: 2, maxlength: 60, trim: true },
    token: { type: String, required: true, unique: true, immutable: true, select: false },
    enabled: { type: Boolean, default: true },
    verification: {
      scheme: {
        type: String,
        enum: ['none', 'hmac-sha256-hex', 'standard-webhooks'],
        default: 'none',
      },
      secret: { type: String, select: false },
      toleranceSec: { type: Number, default: 300, min: 1, max: 3600 },
    },
    dedupeHeader: { type: String, trim: true, maxlength: 100 },
  },
  { timestamps: true },
);
sourceSchema.index({ name: 1 }, { unique: true });

const destinationSchema = new Schema(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
    name: { type: String, required: true, minlength: 2, maxlength: 60, trim: true },
    url: { type: String, required: true, maxlength: 2048 },
    enabled: { type: Boolean, default: true },
    signingSecret: { type: String, select: false },
    retry: {
      maxAttempts: { type: Number, default: 5, min: 1, max: 10 },
      baseDelayMs: { type: Number, default: 3000, min: 100, max: 600000 },
      maxDelayMs: { type: Number, default: 3600000, min: 1000, max: 86400000 },
    },
    timeoutMs: { type: Number, default: 10000, min: 500, max: 30000 },
    autoPauseAfter: { type: Number, default: 10, min: 0, max: 100 },
    failureStreak: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);
destinationSchema.index({ sourceId: 1, name: 1 }, { unique: true });

const headerSchema = new Schema(
  { name: { type: String, required: true }, value: { type: String, required: true } },
  { _id: false },
);

const eventSchema = new Schema(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    receivedAt: { type: Date, default: Date.now },
    method: { type: String, required: true },
    path: { type: String, required: true, maxlength: 2048 },
    headers: { type: [headerSchema], default: [] },
    body: { type: Buffer, required: true },
    bodySize: { type: Number, required: true },
    contentType: { type: String, default: 'application/octet-stream' },
    eventType: { type: String, default: null, maxlength: 100 },
    ip: { type: String },
    signature: {
      status: { type: String, enum: ['verified', 'failed', 'not_configured'], required: true },
      reason: { type: String, default: null },
    },
    dedupeKey: { type: String, select: false },
    duplicateOf: { type: Schema.Types.ObjectId, ref: 'Event', default: null },
  },
  { timestamps: true },
);
eventSchema.index({ sourceId: 1, receivedAt: -1, _id: -1 });
eventSchema.index(
  { sourceId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);
eventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

const attemptSchema = new Schema(
  {
    number: { type: Number, required: true },
    startedAt: { type: Date, required: true },
    durationMs: { type: Number, required: true },
    outcome: { type: String, required: true },
    statusCode: { type: Number, default: null },
    error: { type: String, default: null, maxlength: 500 },
    responseSnippet: { type: String, default: '', maxlength: 2048 },
  },
  { _id: false },
);

const deliverySchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
    destinationId: { type: Schema.Types.ObjectId, ref: 'Destination', required: true },
    trigger: { type: String, enum: ['auto', 'redrive', 'test'], default: 'auto' },
    redriveOf: { type: Schema.Types.ObjectId, ref: 'Delivery', default: null },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'retrying', 'succeeded', 'dead', 'cancelled'],
      default: 'pending',
      index: true,
    },
    attemptCount: { type: Number, default: 0 },
    maxAttempts: { type: Number, required: true, min: 1, max: 10 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lockedBy: { type: String, default: null },
    lockedUntil: { type: Date, default: null },
    attempts: { type: [attemptSchema], default: [] },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
deliverySchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
deliverySchema.index({ status: 1, lockedUntil: 1 });
deliverySchema.index({ destinationId: 1, createdAt: -1 });
deliverySchema.index({ sourceId: 1, createdAt: -1 });
deliverySchema.index(
  { eventId: 1, destinationId: 1 },
  { unique: true, partialFilterExpression: { trigger: 'auto' } },
);
deliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);
export const Source = mongoose.models.Source ?? mongoose.model('Source', sourceSchema);
export const Destination =
  mongoose.models.Destination ?? mongoose.model('Destination', destinationSchema);
export const Event = mongoose.models.Event ?? mongoose.model('Event', eventSchema);
export const Delivery = mongoose.models.Delivery ?? mongoose.model('Delivery', deliverySchema);
