import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { ensureGithubSource, registerGithubWebhook } from './github.js';
import { publicState, updatePublicState } from './state.js';
import { startAutoTraffic } from './traffic.js';

async function openTunnel(port) {
  const module = await import('@ngrok/ngrok');
  const ngrok = module.default ?? module;
  return ngrok.forward({
    addr: `127.0.0.1:${port}`,
    authtoken: env.NGROK_AUTHTOKEN,
    ...(env.NGROK_DOMAIN ? { domain: env.NGROK_DOMAIN } : {}),
  });
}

function listen(app, port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

/**
 * Starts the optional "real webhooks" features, each independently and without ever crashing the app:
 *  1. An ingest-only server on INGEST_PORT, published on the internet with ngrok (NGROK_AUTHTOKEN).
 *  2. A GitHub repository webhook pointed at that public URL (GITHUB_TOKEN + GITHUB_REPO).
 *  3. Automatic sample webhooks every DEMO_TRAFFIC_SECONDS.
 * Returns a stop() function that undoes all of it.
 */
export async function startPublicAccess({ logger }) {
  const cleanups = [];
  const lines = [];

  if (env.NGROK_AUTHTOKEN) {
    updatePublicState('tunnel', { status: 'starting', message: null });
    try {
      const ingestServer = await listen(createApp({ logger, ingestOnly: true }), env.INGEST_PORT);
      cleanups.push(() => new Promise((resolve) => ingestServer.close(() => resolve())));
      const listener = await openTunnel(env.INGEST_PORT);
      cleanups.push(() => listener.close());
      updatePublicState('tunnel', { status: 'online', url: listener.url().replace(/\/$/, '') });
      lines.push(`  Public webhook URL: ${listener.url()}/in/<source-token>   (only /in/... is exposed)`);
    } catch (error) {
      const message = /Cannot find module '@ngrok/.test(error.message)
        ? 'The ngrok SDK is not installed for this platform. Run "npm install" again (corporate networks may block it).'
        : error.message;
      updatePublicState('tunnel', { status: 'error', url: null, message });
      logger.error({ err: { message } }, 'Could not open the ngrok tunnel; continuing locally');
      lines.push(`  Public webhook URL: unavailable (${message})`);
    }
  } else {
    lines.push('  Public webhook URL: off (set NGROK_AUTHTOKEN in .env to receive webhooks from the internet)');
  }

  if (env.GITHUB_TOKEN && env.GITHUB_REPO) {
    updatePublicState('github', { status: 'starting', repo: env.GITHUB_REPO, message: null });
    try {
      const source = await ensureGithubSource(env.GITHUB_REPO);
      updatePublicState('github', { sourceId: String(source.id) });
      const { url } = publicState.tunnel;
      if (!url) throw new Error('A public URL is required. Set NGROK_AUTHTOKEN so GitHub can reach this computer.');
      const hook = await registerGithubWebhook({
        repo: env.GITHUB_REPO,
        githubToken: env.GITHUB_TOKEN,
        url: `${url}/in/${source.token}`,
        secret: source.secret,
        sourceToken: source.token,
      });
      cleanups.push(() => hook.remove());
      updatePublicState('github', { status: 'active', hookId: hook.hookId });
      lines.push(`  GitHub: webhook active on ${env.GITHUB_REPO} - push, star or open an issue to see it live`);
    } catch (error) {
      updatePublicState('github', { status: 'error', message: error.message });
      logger.error({ err: { message: error.message } }, 'Could not register the GitHub webhook');
      lines.push(`  GitHub: not connected (${error.message})`);
    }
  }

  if (env.DEMO_TRAFFIC_SECONDS > 0) {
    cleanups.push(startAutoTraffic({
      seconds: env.DEMO_TRAFFIC_SECONDS,
      localBaseUrl: `http://127.0.0.1:${env.PORT}`,
      logger,
    }));
    lines.push(`  Auto traffic: a sample webhook every ${env.DEMO_TRAFFIC_SECONDS}s (set DEMO_TRAFFIC_SECONDS=0 to stop)`);
  }

  console.log(`\n${lines.join('\n')}\n`);

  return async function stop() {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        logger.warn({ err: { message: error.message } }, 'Cleanup step failed during shutdown');
      }
    }
  };
}
