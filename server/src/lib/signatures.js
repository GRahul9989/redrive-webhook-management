import { createHmac, timingSafeEqual } from 'node:crypto';

const equal = (left, right) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function signStandardWebhook({ id, timestamp, body, secret }) {
  const digest = createHmac('sha256', secret)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest('base64');
  return `v1,${digest}`;
}

export function verifySignature({ scheme, headers, body, secret, toleranceSec = 300, now = Date.now() }) {
  if (scheme === 'none') return { valid: true, reason: null };
  const normalized = headers.map(([key, value]) => [key.toLowerCase(), value]);
  const get = (name) => normalized.find(([key]) => key === name.toLowerCase())?.[1];

  if (scheme === 'hmac-sha256-hex') {
    const received = get('x-hub-signature-256') ?? get('x-signature');
    if (!received) return { valid: false, reason: 'Missing signature header' };
    const supplied = received.replace(/^sha256=/, '');
    const expected = createHmac('sha256', secret).update(body).digest('hex');
    return equal(supplied, expected)
      ? { valid: true, reason: null }
      : { valid: false, reason: 'Signature mismatch' };
  }

  if (scheme === 'standard-webhooks') {
    const id = get('webhook-id');
    const timestamp = get('webhook-timestamp');
    const signatures = get('webhook-signature');
    if (!id || !timestamp || !signatures) {
      return { valid: false, reason: 'Missing Standard Webhooks headers' };
    }
    const seconds = Number(timestamp);
    if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > toleranceSec) {
      return { valid: false, reason: 'Signature timestamp is outside the tolerance window' };
    }
    const expected = signStandardWebhook({ id, timestamp, body, secret });
    const candidates = signatures
      .split(/\s+/)
      .map((item) => item.split(','))
      .filter(([version]) => version === 'v1')
      .map(([, signature]) => signature);
    return candidates.some((candidate) => equal(candidate, expected.slice(3)))
      ? { valid: true, reason: null }
      : { valid: false, reason: 'Signature mismatch' };
  }
  return { valid: false, reason: 'Unsupported signature scheme' };
}

export function signBody(body, secret) {
  return createHmac('sha256', secret).update(body).digest('hex');
}
