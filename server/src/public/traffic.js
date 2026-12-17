import { buildSampleRequest } from '../lib/sampleWebhooks.js';
import { Destination, Source } from '../models/index.js';
import { publicState, updatePublicState } from './state.js';

/** Chooses what the next automatic webhook looks like: mostly valid, with some tampered and duplicate ones. */
function plan(sources, previous, random = Math.random) {
  const roll = random();
  if (roll < 0.1 && previous) return { kind: 'duplicate', ...previous };
  const signed = sources.filter((source) => source.verification.scheme !== 'none');
  if (roll < 0.2 && signed.length) {
    const source = signed[Math.floor(random() * signed.length)];
    return { kind: 'tampered', source, request: build(source, true) };
  }
  const source = sources[Math.floor(random() * sources.length)];
  return { kind: 'valid', source, request: build(source, false) };
}

function build(source, tamper) {
  return buildSampleRequest({
    scheme: source.verification.scheme,
    secret: source.verification.secret,
    dedupeHeader: source.dedupeHeader,
    tamper,
  });
}

/**
 * Sends a realistic sample webhook every `seconds` to the *public* ingest URL when a tunnel is up
 * (so each request really travels through the internet), otherwise to the local API.
 * Real provider sources (GitHub) are skipped so their history only contains genuine events.
 */
export function startAutoTraffic({ seconds, localBaseUrl, logger, fetchImpl = fetch }) {
  let previous = null;
  let running = false;
  updatePublicState('traffic', { status: 'running', seconds, sent: 0 });

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const excluded = publicState.github.sourceId ? [publicState.github.sourceId] : [];
      const forwarding = await Destination.distinct('sourceId', { enabled: true });
      let sources = await Source.find({ enabled: true, _id: { $nin: excluded } })
        .select('+token +verification.secret')
        .lean();
      // Prefer sources that forward somewhere, so each automatic event also shows deliveries and retries.
      const withDestinations = sources.filter((source) => forwarding.some((id) => String(id) === String(source._id)));
      if (withDestinations.length) sources = withDestinations;
      if (!sources.length) return;
      const next = plan(sources, previous);
      const baseUrl = publicState.tunnel.url ?? localBaseUrl;
      const response = await fetchImpl(`${baseUrl}/in/${next.source.token}`, {
        method: 'POST',
        headers: next.request.headers,
        body: next.request.body,
      });
      await response.arrayBuffer();
      if (next.kind === 'valid' && next.source.dedupeHeader) previous = { source: next.source, request: next.request };
      updatePublicState('traffic', {
        status: 'running',
        target: publicState.tunnel.url ? 'public' : 'local',
        sent: publicState.traffic.sent + 1,
        lastStatus: response.status,
      });
    } catch (error) {
      logger.warn({ err: { message: error.message } }, 'Automatic demo webhook failed');
      updatePublicState('traffic', { lastStatus: null, message: error.message });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, seconds * 1000);
  const firstRun = setTimeout(tick, 1500);
  return () => {
    clearInterval(timer);
    clearTimeout(firstRun);
    updatePublicState('traffic', { status: 'disabled' });
  };
}

export { plan as planAutoTraffic };
