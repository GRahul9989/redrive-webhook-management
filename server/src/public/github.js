import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { Destination, Source } from '../models/index.js';

const API = 'https://api.github.com';

/** Creates (once) the source that receives real GitHub webhooks for GITHUB_REPO, plus a local destination. */
export async function ensureGithubSource(repo) {
  const name = `GitHub · ${repo}`.slice(0, 60);
  let source = await Source.findOne({ name }).select('+token +verification.secret');
  if (!source) {
    source = await Source.create({
      name,
      token: randomBytes(16).toString('hex'),
      verification: { scheme: 'hmac-sha256-hex', secret: randomBytes(32).toString('hex'), toleranceSec: 300 },
      dedupeHeader: 'x-github-delivery',
    });
    await Destination.create({
      sourceId: source._id,
      name: 'Local app',
      url: env.RECEIVER_URL,
      signingSecret: env.RECEIVER_SECRET,
      retry: { maxAttempts: 5, baseDelayMs: 3000, maxDelayMs: 30000 },
      timeoutMs: 10000,
    });
  }
  return { id: source._id, token: source.token, secret: source.verification.secret };
}

function explain(status, repo, body) {
  if (status === 401) return 'GITHUB_TOKEN is invalid or expired.';
  if (status === 403 || status === 404) {
    return `The token cannot manage webhooks on ${repo}. It needs the "Webhooks: Read and write" repository permission ` +
      '(fine-grained token) or the "admin:repo_hook" scope (classic token), and you must be an admin of the repository.';
  }
  return `GitHub API returned ${status}: ${body?.message ?? 'unknown error'}`;
}

/**
 * Points a GitHub repository webhook at our public ingest URL. Hooks left over from earlier runs
 * (same source token, old tunnel URL) are removed first, so restarts never pile up stale hooks.
 * GitHub sends a "ping" event as soon as the hook is created.
 */
export async function registerGithubWebhook({ repo, githubToken, url, secret, sourceToken, fetchImpl = fetch }) {
  const call = async (path, init = {}) => {
    const response = await fetchImpl(`${API}/repos/${repo}${path}`, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${githubToken}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'redrive',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(explain(response.status, repo, body));
    return body;
  };

  const hooks = await call('/hooks?per_page=100');
  for (const hook of hooks) {
    if (hook.config?.url?.endsWith(`/in/${sourceToken}`)) await call(`/hooks/${hook.id}`, { method: 'DELETE' });
  }
  const created = await call('/hooks', {
    method: 'POST',
    body: JSON.stringify({
      name: 'web',
      active: true,
      events: ['*'],
      config: { url, content_type: 'json', secret, insecure_ssl: '0' },
    }),
  });
  return {
    hookId: created.id,
    remove: () => call(`/hooks/${created.id}`, { method: 'DELETE' }),
  };
}
