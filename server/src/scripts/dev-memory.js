import 'dotenv/config';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV ??= 'development';
process.env.JWT_SECRET ??= 'local-memory-demo-jwt-secret-change-before-deploy';
process.env.OWNER_EMAIL ??= 'owner@example.com';
process.env.OWNER_PASSWORD ??= 'redrive-local-demo-password';
process.env.ALLOW_PRIVATE_DESTINATIONS = 'true';
process.env.RECEIVER_URL ??= 'http://localhost:4100/hooks';
process.env.RECEIVER_SECRET ??= 'local-demo-secret-change-me';

const mongo = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongo.getUri();
await import('./seed.js');

const mongoose = (await import('mongoose')).default;
const { env } = await import('../config/env.js');
const { createApp } = await import('../app.js');
const { startWorker } = await import('../engine/worker.js');
const pino = (await import('pino')).default;

await mongoose.connect(env.MONGODB_URI);
const logger = pino({ level: 'info' });
const worker = startWorker({ logger });
const app = createApp({ logger, workerState: () => worker });
const server = app.listen(env.PORT, '127.0.0.1', () => {
  logger.info({ port: env.PORT }, 'Redrive temporary-memory demo is ready');
  const fromEnvFile = env.OWNER_PASSWORD !== 'redrive-local-demo-password';
  console.log('\n  Open http://localhost:5173');
  console.log(`  Email:    ${env.OWNER_EMAIL}`);
  console.log(`  Password: ${fromEnvFile ? '(OWNER_PASSWORD from your .env)' : env.OWNER_PASSWORD}\n`);
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Stopping temporary-memory demo');
  await worker.stop();
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await mongoose.disconnect();
  await mongo.stop();
}

process.on('SIGINT', () => shutdown('SIGINT').then(() => process.exit(0)));
process.on('SIGTERM', () => shutdown('SIGTERM').then(() => process.exit(0)));
