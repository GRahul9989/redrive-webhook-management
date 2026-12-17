import 'dotenv/config';
import mongoose from 'mongoose';
import pino from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { startWorker } from './engine/worker.js';
import { startPublicAccess } from './public/index.js';

const logger = pino({ level: env.NODE_ENV === 'development' ? 'debug' : 'info' });
try {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
} catch (error) {
  logger.fatal(
    { err: { name: error.name, message: error.message } },
    'Could not connect to MongoDB. Check MONGODB_URI in .env and, for Atlas, that your current IP is in the Network Access list. ' +
      'To run without any database setup, use "npm run dev:memory".',
  );
  process.exit(1);
}
let worker = startWorker({ logger });
const app = createApp({ logger, workerState: () => worker });
let stopPublicAccess = async () => {};
const server = app.listen(env.PORT, async () => {
  logger.info({ port: env.PORT }, 'Redrive API listening');
  stopPublicAccess = await startPublicAccess({ logger });
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Shutting down');
  await stopPublicAccess();
  await worker.stop();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await mongoose.disconnect();
}

process.on('SIGINT', () => shutdown('SIGINT').then(() => process.exit(0)));
process.on('SIGTERM', () => shutdown('SIGTERM').then(() => process.exit(0)));
