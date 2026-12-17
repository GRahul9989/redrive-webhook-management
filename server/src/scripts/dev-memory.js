// Runs the API against a real local MongoDB server without Docker or a MongoDB installation.
//   node dev-memory.js            -> temporary database, wiped on exit (npm run dev:memory)
//   node dev-memory.js --persist  -> data kept in .data/mongodb between runs (npm run dev:local)
import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const persist = process.argv.includes('--persist');

process.env.NODE_ENV ??= 'development';
process.env.JWT_SECRET ??= 'local-memory-demo-jwt-secret-change-before-deploy';
process.env.OWNER_EMAIL ??= 'owner@example.com';
process.env.OWNER_PASSWORD ??= 'redrive-local-demo-password';
// The bundled demo receiver listens on localhost, so local modes always allow private destinations.
process.env.ALLOW_PRIVATE_DESTINATIONS = 'true';
process.env.RECEIVER_URL ??= 'http://localhost:4100/hooks';
process.env.RECEIVER_SECRET ??= 'local-demo-secret-change-me';

let mongo;
if (persist) {
  const dbPath = fileURLToPath(new URL('../../../.data/mongodb', import.meta.url));
  mkdirSync(dbPath, { recursive: true });
  try {
    mongo = await MongoMemoryServer.create({
      instance: { dbName: 'redrive', dbPath, port: 27017, storageEngine: 'wiredTiger' },
    });
  } catch (error) {
    console.error(`Could not start local MongoDB on port 27017 (${error.message}).`);
    console.error('Another MongoDB or an earlier "npm run dev:local" may still be running. Close it and try again.');
    process.exit(1);
  }
} else {
  mongo = await MongoMemoryServer.create();
}
process.env.MONGODB_URI = mongo.getUri('redrive');

const mongoose = (await import('mongoose')).default;
const { User } = await import('../models/index.js');

await mongoose.connect(process.env.MONGODB_URI);
const alreadySeeded = persist && (await User.exists({}));
await mongoose.disconnect();
if (alreadySeeded) {
  console.log('Using existing data in .data/mongodb (run "npm run reset:local" to start fresh).');
} else {
  await import('./seed.js');
}

const { env } = await import('../config/env.js');
const { createApp } = await import('../app.js');
const { startWorker } = await import('../engine/worker.js');
const { startPublicAccess } = await import('../public/index.js');
const pino = (await import('pino')).default;

await mongoose.connect(env.MONGODB_URI);
const logger = pino({ level: 'info' });
const worker = startWorker({ logger });
const app = createApp({ logger, workerState: () => worker });
let stopPublicAccess = async () => {};
const server = app.listen(env.PORT, '127.0.0.1', async () => {
  logger.info({ port: env.PORT, persist }, 'Redrive local MongoDB mode is ready');
  const fromEnvFile = env.OWNER_PASSWORD !== 'redrive-local-demo-password';
  console.log(`\n  MongoDB:  ${persist ? 'mongodb://127.0.0.1:27017/redrive (data saved in .data/mongodb)' : 'temporary, wiped on exit'}`);
  console.log('  Open http://localhost:5173');
  console.log(`  Email:    ${env.OWNER_EMAIL}`);
  console.log(`  Password: ${fromEnvFile ? '(OWNER_PASSWORD from your .env)' : env.OWNER_PASSWORD}`);
  stopPublicAccess = await startPublicAccess({ logger });
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Stopping local MongoDB mode');
  await stopPublicAccess();
  await worker.stop();
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await mongoose.disconnect();
  await mongo.stop({ doCleanup: !persist, force: false });
}

process.on('SIGINT', () => shutdown('SIGINT').then(() => process.exit(0)));
process.on('SIGTERM', () => shutdown('SIGTERM').then(() => process.exit(0)));
