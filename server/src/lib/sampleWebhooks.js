import { randomInt, randomUUID } from 'node:crypto';
import { signBody, signStandardWebhook } from './signatures.js';

const samples = [
  () => ({ type: 'payment.succeeded', data: { id: `pay_${randomInt(1e5, 1e6)}`, amount: randomInt(500, 50000), currency: 'usd' } }),
  () => ({ type: 'order.created', data: { id: `ord_${randomInt(1e5, 1e6)}`, items: randomInt(1, 6), total: randomInt(1000, 90000) } }),
  () => ({ type: 'push', data: { ref: 'refs/heads/main', repository: 'demo/redrive', commits: randomInt(1, 5) } }),
  () => ({ type: 'pull_request.opened', data: { number: randomInt(10, 400), title: 'Improve retry visibility' } }),
  () => ({ type: 'customer.updated', data: { id: `cus_${randomInt(1e5, 1e6)}`, plan: ['free', 'pro', 'team'][randomInt(0, 3)] } }),
  () => ({ type: 'invoice.payment_failed', data: { id: `in_${randomInt(1e5, 1e6)}`, attempt: randomInt(1, 4) } }),
];

export function samplePayload(id = randomUUID()) {
  const sample = samples[randomInt(0, samples.length)]();
  return Buffer.from(JSON.stringify({ id, ...sample, createdAt: new Date().toISOString() }));
}

/**
 * Builds headers for a provider-style webhook signed with the source's scheme.
 * When `tamper` is set the body is changed after signing, so verification must fail.
 */
export function buildSampleRequest({ scheme, secret, dedupeHeader, id = randomUUID(), tamper = false }) {
  const body = samplePayload(id);
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'Redrive-Simulator/1.0',
    [dedupeHeader || 'x-redrive-simulation-id']: id,
  };
  if (scheme === 'hmac-sha256-hex') {
    headers['x-hub-signature-256'] = `sha256=${signBody(body, secret)}`;
  } else if (scheme === 'standard-webhooks') {
    const timestamp = String(Math.floor(Date.now() / 1000));
    headers['webhook-id'] = id;
    headers['webhook-timestamp'] = timestamp;
    headers['webhook-signature'] = signStandardWebhook({ id, timestamp, body, secret });
  }
  const outgoing = tamper ? Buffer.from(body.toString('utf8').replace('"createdAt"', '"tampered":true,"createdAt"')) : body;
  return { id, headers, body: outgoing };
}
