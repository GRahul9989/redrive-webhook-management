import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { config as loadDotEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';

loadDotEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
process.env.JWT_SECRET ??= 'local-receiver-only-jwt-secret-not-used-for-auth';
const { env } = await import('../../../server/src/config/env.js');

let mode = 'ok';
const seen = new Set();
const port = 4100;

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validSignature(id, timestamp, body, signature) {
  const expected = createHmac('sha256', env.RECEIVER_SECRET)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest('base64');
  return safeEqual(signature, `v1,${expected}`);
}

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/mode') {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text || '{}');
    if (!['ok', 'fail', 'slow'].includes(body.mode)) {
      res.writeHead(400).end('mode must be ok, fail or slow');
      return;
    }
    mode = body.mode;
    console.log(`receiver mode: ${mode}`);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ mode }));
    return;
  }
  if (req.method !== 'POST' || !req.url?.startsWith('/hooks')) {
    res.writeHead(404).end('not found');
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const id = req.headers['webhook-id'];
  const timestamp = req.headers['webhook-timestamp'];
  const signature = req.headers['webhook-signature'];
  if (!id || !timestamp || !signature || !validSignature(id, timestamp, body, signature)) {
    console.log('rejected: invalid webhook signature');
    res.writeHead(401).end('invalid signature');
    return;
  }
  if (seen.has(id)) {
    console.log(`duplicate ignored: ${id}`);
    res.writeHead(200).end('duplicate ignored');
    return;
  }
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 12000));
  if (mode === 'fail') {
    console.log(`failed intentionally: ${id}`);
    res.writeHead(503).end('receiver set to fail');
    return;
  }
  const attempt = Number(req.headers['x-redrive-attempt'] ?? 1);
  if (req.url.startsWith('/hooks/flaky') && attempt < 3) {
    console.log(`flaky endpoint rejected attempt ${attempt}: ${id}`);
    res.writeHead(503).end(`flaky service unavailable (attempt ${attempt}, succeeds on attempt 3)`);
    return;
  }
  seen.add(id);
  console.log(`accepted: ${id} (${body.length} bytes, signature valid)`);
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"accepted":true}');
});

server.listen(port, () => console.log(`demo receiver listening on http://localhost:${port} (mode: ${mode})`));
process.on('SIGINT', () => server.close(() => process.exit(0)));
