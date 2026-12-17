import { signStandardWebhook } from '../lib/signatures.js';
import { toBuffer } from '../lib/bytes.js';
import { assertPublicHttpUrl } from '../lib/urlGuard.js';
import { env } from '../config/env.js';
import { Event, Destination } from '../models/index.js';

const blockedHeaders = new Set([
  'connection',
  'content-length',
  'cookie',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'authorization',
]);

export async function sendDelivery(delivery) {
  const [event, destination] = await Promise.all([
    Event.findById(delivery.eventId).lean(),
    Destination.findById(delivery.destinationId).select('+signingSecret').lean(),
  ]);
  if (!event || !destination) {
    return { outcome: 'configuration_error', error: 'Event or destination no longer exists.' };
  }
  const body = toBuffer(event.body);

  await assertPublicHttpUrl(destination.url, { allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS });
  const headers = new Headers();
  for (const { name, value } of event.headers) {
    if (!blockedHeaders.has(name.toLowerCase())) {
      try {
        headers.append(name, value);
      } catch {
        // Invalid or restricted inbound headers are omitted from outbound requests.
      }
    }
  }
  const id = String(delivery._id);
  const timestamp = String(Math.floor(Date.now() / 1000));
  headers.set('webhook-id', id);
  headers.set('webhook-timestamp', timestamp);
  if (destination.signingSecret) {
    headers.set('webhook-signature', signStandardWebhook({
      id,
      timestamp,
      body,
      secret: destination.signingSecret,
    }));
  }
  headers.set('x-redrive-attempt', String(delivery.attemptCount));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), destination.timeoutMs);
  const startedAt = new Date();
  try {
    const response = await fetch(destination.url, {
      method: event.method,
      headers,
      body: ['GET', 'HEAD'].includes(event.method) ? undefined : body,
      redirect: 'manual',
      signal: controller.signal,
    });
    const responseSnippet = (await response.text()).slice(0, 2048);
    return {
      outcome: response.status >= 200 && response.status < 300 ? 'success' : 'http_error',
      statusCode: response.status,
      responseSnippet,
      durationMs: Date.now() - startedAt.getTime(),
      startedAt,
      error: response.status >= 200 && response.status < 300 ? null : `Destination returned ${response.status}`,
    };
  } catch (error) {
    return {
      outcome: error.name === 'AbortError' ? 'timeout' : 'network_error',
      error: error.name === 'AbortError' ? 'Destination request timed out.' : error.message.slice(0, 500),
      durationMs: Date.now() - startedAt.getTime(),
      startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
