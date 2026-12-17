import { describe, expect, it, vi } from 'vitest';
import { detectEventType } from '../../src/lib/eventType.js';
import { registerGithubWebhook } from '../../src/public/github.js';
import { planAutoTraffic } from '../../src/public/traffic.js';

const header = (name, value) => ({ name, value });

describe('event type detection', () => {
  it('combines the GitHub event header with the payload action', () => {
    const body = Buffer.from('{"action":"opened","issue":{}}');
    expect(detectEventType([header('X-GitHub-Event', 'issues')], body)).toBe('issues.opened');
    expect(detectEventType([header('x-github-event', 'ping')], Buffer.from('{"zen":"x"}'))).toBe('ping');
  });

  it('falls back to a type field in JSON and ignores non-JSON bodies', () => {
    expect(detectEventType([], Buffer.from('{"type":"payment.succeeded"}'))).toBe('payment.succeeded');
    expect(detectEventType([], Buffer.from('not json'))).toBeNull();
    expect(detectEventType([], Buffer.alloc(0))).toBeNull();
  });
});

function fakeGithub(responses) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    const [status, body] = responses.shift();
    return { ok: status < 400, status, json: async () => body };
  });
  return { calls, fetchImpl };
}

describe('GitHub webhook registration', () => {
  it('removes stale hooks for the same source and creates one pointing at the public URL', async () => {
    const { calls, fetchImpl } = fakeGithub([
      [200, [
        { id: 1, config: { url: 'https://old.ngrok-free.app/in/tok123' } },
        { id: 2, config: { url: 'https://unrelated.example/hook' } },
      ]],
      [204, null],
      [201, { id: 99 }],
      [204, null],
    ]);
    const hook = await registerGithubWebhook({
      repo: 'owner/repo',
      githubToken: 'gh-token',
      url: 'https://new.ngrok-free.app/in/tok123',
      secret: 'source-secret',
      sourceToken: 'tok123',
      fetchImpl,
    });
    expect(calls.map((call) => `${call.method} ${call.url.replace('https://api.github.com/repos/owner/repo', '')}`)).toEqual([
      'GET /hooks?per_page=100',
      'DELETE /hooks/1',
      'POST /hooks',
    ]);
    expect(calls[2].body).toMatchObject({
      events: ['*'],
      config: { url: 'https://new.ngrok-free.app/in/tok123', content_type: 'json', secret: 'source-secret', insecure_ssl: '0' },
    });
    expect(calls[0].headers.authorization).toBe('Bearer gh-token');
    expect(hook.hookId).toBe(99);
    await hook.remove();
    expect(calls[3]).toMatchObject({ method: 'DELETE', url: 'https://api.github.com/repos/owner/repo/hooks/99' });
  });

  it('explains missing webhook permissions', async () => {
    const { fetchImpl } = fakeGithub([[404, { message: 'Not Found' }]]);
    await expect(registerGithubWebhook({
      repo: 'owner/repo', githubToken: 'x', url: 'https://a/in/t', secret: 's', sourceToken: 't', fetchImpl,
    })).rejects.toThrow(/Webhooks: Read and write/);
  });
});

describe('automatic traffic plan', () => {
  const signed = { verification: { scheme: 'hmac-sha256-hex', secret: 'a-long-enough-secret' }, dedupeHeader: 'x-id' };
  const open = { verification: { scheme: 'none' } };

  it('produces valid, tampered and duplicate webhooks', () => {
    const sequence = (values) => { let i = 0; return () => values[i++ % values.length]; };
    const valid = planAutoTraffic([signed], null, sequence([0.5, 0]));
    expect(valid.kind).toBe('valid');
    expect(planAutoTraffic([signed], null, sequence([0.15, 0])).kind).toBe('tampered');
    expect(planAutoTraffic([signed], { source: signed, request: valid.request }, sequence([0.05])).kind).toBe('duplicate');
  });

  it('never tampers when only unsigned sources exist', () => {
    expect(planAutoTraffic([open], null, () => 0.15).kind).toBe('valid');
  });
});
