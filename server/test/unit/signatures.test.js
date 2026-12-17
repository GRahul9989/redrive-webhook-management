import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signStandardWebhook, verifySignature } from '../../src/lib/signatures.js';

describe('webhook signature verification', () => {
  it('verifies HMAC over exact request bytes', () => {
    const body = Buffer.from(' { "amount": 42 }\n');
    const secret = 'source-secret';
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    const headers = [['X-Hub-Signature-256', `sha256=${signature}`]];
    expect(verifySignature({ scheme: 'hmac-sha256-hex', headers, body, secret }).valid).toBe(true);
    expect(verifySignature({ scheme: 'hmac-sha256-hex', headers, body: Buffer.from('{}'), secret })).toEqual({
      valid: false,
      reason: 'Signature mismatch',
    });
  });

  it('verifies a timestamped Standard Webhooks signature and rejects stale timestamps', () => {
    const body = Buffer.from('{"id":"evt_1"}');
    const secret = 'standard-secret';
    const id = 'msg_1';
    const timestamp = '1800000000';
    const signature = signStandardWebhook({ id, timestamp, body, secret });
    const headers = [
      ['webhook-id', id],
      ['webhook-timestamp', timestamp],
      ['webhook-signature', signature],
    ];
    expect(verifySignature({
      scheme: 'standard-webhooks',
      headers,
      body,
      secret,
      now: Number(timestamp) * 1000,
    }).valid).toBe(true);
    expect(verifySignature({
      scheme: 'standard-webhooks',
      headers,
      body,
      secret,
      now: (Number(timestamp) + 600) * 1000,
      toleranceSec: 300,
    }).reason).toContain('outside');
  });

  it('returns a stated failure reason when required signature headers are missing', () => {
    expect(verifySignature({
      scheme: 'standard-webhooks',
      headers: [],
      body: Buffer.alloc(0),
      secret: 'secret',
    }).reason).toContain('Missing');
  });
});
