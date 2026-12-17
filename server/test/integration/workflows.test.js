import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { claimDelivery } from '../../src/engine/claim.js';
import { processClaim, recoverUnfannedEvents } from '../../src/engine/worker.js';
import { startAutoTraffic } from '../../src/public/traffic.js';
import { Destination, Delivery, Event, Source, User } from '../../src/models/index.js';

let mongo;
let receiver;
let receiverUrl;
let app;
let cookie;
let source;
const secret = 'integration-source-secret';

function signedHeaders(body, deliveryId = `evt-${Date.now()}`) {
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return {
    'content-type': 'application/json',
    'x-hub-signature-256': `sha256=${signature}`,
    'x-provider-delivery': deliveryId,
  };
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Source.deleteMany({}),
    Destination.deleteMany({}),
    Event.deleteMany({}),
    Delivery.deleteMany({}),
  ]);
  const passwordHash = await bcrypt.hash('password', 4);
  await User.create({ email: 'owner@example.test', passwordHash });
  source = await Source.create({
    name: 'Webhook source',
    token: 'fedcba9876543210fedcba9876543210',
    verification: { scheme: 'hmac-sha256-hex', secret, toleranceSec: 300 },
    dedupeHeader: 'x-provider-delivery',
  });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'owner@example.test', password: 'password' });
  cookie = login.headers['set-cookie'];
});

afterAll(async () => {
  if (receiver) await new Promise((resolve) => receiver.close(resolve));
  await mongoose.disconnect();
  await mongo?.stop();
});

describe('Redrive core workflows', () => {
  it('requires authentication and sets a protected owner cookie', async () => {
    await request(app).get('/api/sources').expect(401);
    expect(cookie?.[0]).toContain('HttpOnly');
    expect(cookie?.[0]).toContain('SameSite=Strict');
  });

  it('stores exact webhook bytes and creates the automatic delivery', async () => {
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Test receiver',
      url: receiverUrl ?? 'http://127.0.0.1:4100/hooks',
      signingSecret: 'destination-signing-secret',
    });
    const body = Buffer.from(' { "value" : 42 }\n');
    const response = await request(app)
      .post(`/in/${source.token}`)
      .set(signedHeaders(body, 'exact-bytes'))
      .set('content-type', 'application/octet-stream')
      .send(body);
    const stored = await Event.findById(response.body.eventId ?? response.body.error.details[0].message);
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    expect(stored.body.equals(body), stored.body.toString()).toBe(true);
    expect(stored.signature.status).toBe('verified');
    expect(stored.path).toBe('/');
    await expect(Delivery.countDocuments({ eventId: stored._id, destinationId: destination._id })).resolves.toBe(1);
    const listing = await request(app).get('/api/events?limit=10').set('Cookie', cookie).expect(200);
    expect(listing.body.data[0]._id).toBe(String(stored._id));
    const detail = await request(app).get(`/api/events/${stored._id}`).set('Cookie', cookie).expect(200);
    expect(detail.body.data.bodyText).toBe(body.toString('utf8'));
  });

  it('records an invalid signature for inspection and never fans it out', async () => {
    const body = Buffer.from('{"tampered":true}');
    const response = await request(app)
      .post(`/in/${source.token}`)
      .set({ 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' })
      .send(body)
      .expect(401);
    expect(response.body.error.code).toBe('SIGNATURE_INVALID');
    const event = await Event.findOne({ 'signature.status': 'failed' });
    expect(event).toBeTruthy();
    await expect(Delivery.countDocuments({ eventId: event._id })).resolves.toBe(0);
  });

  it('marks duplicate provider deliveries and does not create duplicate jobs', async () => {
    await Destination.create({ sourceId: source._id, name: 'Receiver', url: 'http://127.0.0.1:4100/hooks' });
    const body = Buffer.from('{"same":"request"}');
    const headers = signedHeaders(body, 'provider-id-1');
    const first = await request(app).post(`/in/${source.token}`).set(headers).set('content-type', 'application/octet-stream').send(body).expect(202);
    const second = await request(app).post(`/in/${source.token}`).set(headers).set('content-type', 'application/octet-stream').send(body).expect(200);
    expect(second.body.duplicate).toBe(true);
    const events = await Event.find({}).sort({ createdAt: 1 });
    expect(events).toHaveLength(2);
    expect(String(events[1].duplicateOf)).toBe(first.body.eventId);
    await expect(Delivery.countDocuments({})).resolves.toBe(1);
  });

  it('atomically assigns each due delivery to only one of two claimers', async () => {
    const events = await Event.insertMany(Array.from({ length: 20 }, () => ({
      sourceId: source._id,
      method: 'POST',
      path: '/',
      body: Buffer.from('{}'),
      bodySize: 2,
      signature: { status: 'verified' },
    })));
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Concurrent target',
      url: 'http://127.0.0.1:4100/hooks',
    });
    await Delivery.insertMany(events.map((event) => ({
      eventId: event._id,
      sourceId: source._id,
      destinationId: destination._id,
      maxAttempts: 5,
    })));
    const claimAll = async (workerId) => {
      const ids = [];
      while (true) {
        const claim = await claimDelivery({ workerId });
        if (!claim) return ids;
        ids.push(String(claim.delivery._id));
      }
    };
    const assigned = (await Promise.all([claimAll('worker-a'), claimAll('worker-b')])).flat();
    expect(assigned).toHaveLength(20);
    expect(new Set(assigned).size).toBe(20);
  });

  it('reclaims expired leases and rejects stale-owner completion writes', async () => {
    const event = await Event.create({
      sourceId: source._id,
      method: 'POST',
      path: '/',
      body: Buffer.from('{}'),
      bodySize: 2,
      signature: { status: 'verified' },
    });
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Lease target',
      url: 'http://127.0.0.1:4100/hooks',
    });
    const delivery = await Delivery.create({
      eventId: event._id,
      sourceId: source._id,
      destinationId: destination._id,
      maxAttempts: 5,
      status: 'in_progress',
      attemptCount: 1,
      lockedBy: 'worker-stale',
      lockedUntil: new Date(Date.now() - 1000),
    });
    const reclaimed = await claimDelivery({ workerId: 'worker-current' });
    expect(String(reclaimed.delivery._id)).toBe(String(delivery._id));
    const staleWrite = await Delivery.updateOne(
      { _id: delivery._id, status: 'in_progress', lockedBy: 'worker-stale' },
      { $set: { status: 'succeeded' } },
    );
    expect(staleWrite.modifiedCount).toBe(0);
    await expect(Delivery.findById(delivery._id).then((item) => item.lockedBy)).resolves.toBe('worker-current');
  });

  it('recovers a valid event whose fan-out was interrupted', async () => {
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Recovery target',
      url: 'http://127.0.0.1:4100/hooks',
    });
    const event = await Event.create({
      sourceId: source._id,
      method: 'POST',
      path: '/',
      body: Buffer.from('{"recover":true}'),
      bodySize: 16,
      signature: { status: 'verified' },
    });
    await expect(recoverUnfannedEvents()).resolves.toBe(1);
    await expect(Delivery.countDocuments({ eventId: event._id, destinationId: destination._id })).resolves.toBe(1);
  });

  it('creates a linked redrive for a dead delivery', async () => {
    const event = await Event.create({
      sourceId: source._id,
      method: 'POST',
      path: '/',
      body: Buffer.from('{}'),
      bodySize: 2,
      signature: { status: 'verified' },
    });
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Redrive target',
      url: 'http://127.0.0.1:4100/hooks',
    });
    const original = await Delivery.create({
      eventId: event._id,
      sourceId: source._id,
      destinationId: destination._id,
      maxAttempts: 1,
      attemptCount: 1,
      status: 'dead',
    });
    const response = await request(app)
      .post(`/api/deliveries/${original._id}/redrive`)
      .set('Cookie', cookie)
      .send({})
      .expect(201);
    expect(response.body.data.trigger).toBe('redrive');
    expect(String(response.body.data.redriveOf)).toBe(String(original._id));
  });

  it('records failed attempts and succeeds on a later retry', async () => {
    let calls = 0;
    receiver = createServer((_req, res) => {
      calls += 1;
      res.writeHead(calls === 1 ? 503 : 200).end(calls === 1 ? 'temporary failure' : 'ok');
    });
    await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    receiverUrl = `http://127.0.0.1:${receiver.address().port}/hooks`;
    const destination = await Destination.create({
      sourceId: source._id,
      name: 'Retry target',
      url: receiverUrl,
      signingSecret: 'destination-signing-secret',
      retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000 },
    });
    const event = await Event.create({
      sourceId: source._id,
      method: 'POST',
      path: '/',
      headers: [{ name: 'content-type', value: 'application/json' }],
      body: Buffer.from('{"retry":true}'),
      bodySize: 14,
      signature: { status: 'verified' },
    });
    const delivery = await Delivery.create({
      eventId: event._id,
      sourceId: source._id,
      destinationId: destination._id,
      maxAttempts: 3,
    });
    const first = await claimDelivery();
    await processClaim(first);
    let current = await Delivery.findById(delivery._id);
    expect(current.status).toBe('retrying');
    expect(current.attempts[0].statusCode).toBe(503);
    current.nextAttemptAt = new Date(Date.now() - 1000);
    await current.save();
    const second = await claimDelivery();
    await processClaim(second);
    current = await Delivery.findById(delivery._id);
    expect(current.status).toBe('succeeded');
    expect(current.attempts.map((attempt) => attempt.statusCode)).toEqual([503, 200]);
    expect(calls).toBe(2);
  });

  it('returns a usable ingest URL to the owner without exposing the signing secret', async () => {
    const response = await request(app).get('/api/sources').set('Cookie', cookie).expect(200);
    expect(response.body.data[0].ingestUrl).toBe(`/in/${source.token}`);
    expect(response.body.data[0].verification.secret).toBeUndefined();
  });

  it('simulates signed, tampered and duplicate webhooks through the real ingest endpoint', async () => {
    const simulate = (kind) => request(app)
      .post(`/api/sources/${source._id}/simulate`)
      .set('Cookie', cookie)
      .send({ kind })
      .expect(201);

    const valid = await simulate('valid');
    expect(valid.body.data.results[0].status).toBe(202);
    const captured = await Event.findById(valid.body.data.results[0].eventId);
    expect(captured.signature.status).toBe('verified');

    const tampered = await simulate('tampered');
    expect(tampered.body.data.results[0].status).toBe(401);
    await expect(Event.countDocuments({ 'signature.status': 'failed' })).resolves.toBe(1);

    const duplicate = await simulate('duplicate');
    expect(duplicate.body.data.results.map((result) => result.status)).toEqual([202, 200]);
    expect(duplicate.body.data.results[1].duplicate).toBe(true);

    await request(app)
      .post(`/api/sources/${source._id}/simulate`)
      .set('Cookie', cookie)
      .send({ kind: 'unknown' })
      .expect(400);
  });

  it('labels captured events with their type', async () => {
    const body = Buffer.from('{"action":"created","starred_at":null}');
    const headers = { ...signedHeaders(body, 'typed-1'), 'x-github-event': 'star' };
    const response = await request(app).post(`/in/${source.token}`).set(headers).set('content-type', 'application/octet-stream').send(body).expect(202);
    await expect(Event.findById(response.body.eventId).then((event) => event.eventType)).resolves.toBe('star.created');
  });

  it('exposes only the webhook endpoint on the public ingest-only app', async () => {
    const publicApp = createApp({ ingestOnly: true });
    await request(publicApp).get('/api/sources').set('Cookie', cookie).expect(404);
    await request(publicApp).post('/api/auth/login').send({ email: 'owner@example.test', password: 'password' }).expect(404);
    const body = Buffer.from('{"type":"order.created"}');
    const response = await request(publicApp).post(`/in/${source.token}`).set(signedHeaders(body, 'public-1')).set('content-type', 'application/octet-stream').send(body).expect(202);
    await expect(Event.exists({ _id: response.body.eventId })).resolves.toBeTruthy();
  });

  it('reports public endpoint status to the signed-in owner', async () => {
    await request(app).get('/api/system').expect(401);
    const response = await request(app).get('/api/system').set('Cookie', cookie).expect(200);
    expect(response.body.data).toMatchObject({ tunnel: { status: 'disabled' }, traffic: { status: 'disabled' } });
  });

  it('sends automatic webhooks through the ingest endpoint without any clicks', async () => {
    const server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const stop = startAutoTraffic({
      seconds: 0.2,
      localBaseUrl: `http://127.0.0.1:${server.address().port}`,
      logger: { warn: () => {} },
    });
    try {
      await expect.poll(() => Event.countDocuments({}), { timeout: 5000, interval: 200 }).toBeGreaterThanOrEqual(3);
      const typed = await Event.findOne({ eventType: { $ne: null } });
      expect(typed).toBeTruthy();
    } finally {
      stop();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
