import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildSampleRequest } from '../../../server/src/lib/sampleWebhooks.js';

const statePath = resolve(process.cwd(), '.redrive-demo.json');
let state;
try {
  state = JSON.parse(await readFile(statePath, 'utf8'));
} catch (error) {
  throw new Error('Run "npm run seed" (or "npm run dev:memory") first to create the demo sources.', { cause: error });
}

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? Number(args[index + 1]) : fallback;
};
const intervalMs = Math.max(250, option('--interval', 3) * 1000);
const count = option('--count', Infinity);
const secret = process.env.DEMO_SOURCE_SECRET ?? 'demo-source-secret-change-me';
const base = `http://127.0.0.1:${process.env.PORT ?? 4000}/in`;

const signedSource = { token: state.sourceToken, scheme: 'hmac-sha256-hex', dedupeHeader: 'x-github-delivery' };
const openSource = state.catchAllToken ? { token: state.catchAllToken, scheme: 'none' } : signedSource;
let previous = null;

function pick() {
  const roll = Math.random();
  if (roll < 0.1 && previous) return { label: 'duplicate', ...previous };
  if (roll < 0.2) return { label: 'tampered', source: signedSource, request: buildSampleRequest({ ...signedSource, secret, tamper: true }) };
  if (roll < 0.35) return { label: 'unsigned', source: openSource, request: buildSampleRequest({ ...openSource }) };
  return { label: 'signed', source: signedSource, request: buildSampleRequest({ ...signedSource, secret }) };
}

let sent = 0;
console.log(`Sending demo traffic every ${intervalMs / 1000}s to ${base}/… (Ctrl+C to stop)`);
async function tick() {
  const { label, source, request } = pick();
  if (label === 'signed') previous = { source, request };
  try {
    const response = await fetch(`${base}/${source.token}`, { method: 'POST', headers: request.headers, body: request.body });
    const text = await response.text();
    console.log(`${new Date().toLocaleTimeString()}  ${label.padEnd(9)} → ${response.status} ${text.slice(0, 80)}`);
  } catch (error) {
    console.error(`Could not reach the API (${error.cause?.code ?? error.message}). Is "npm run dev" running?`);
  }
  sent += 1;
  if (sent >= count) process.exit(0);
}

await tick();
setInterval(tick, intervalMs);
