import { randomUUID } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import mongoose from 'mongoose';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { fileURLToPath } from 'node:url';
import { apiRouter } from './modules/routes.js';
import { ingestRouter } from './modules/ingest.js';
import { AppError } from './lib/errors.js';
import { env } from './config/env.js';

/**
 * Builds the Express app. With `ingestOnly`, only the public webhook endpoint (/in/:token) and a
 * health check are mounted — this is the app exposed through the ngrok tunnel, so the dashboard
 * and management API are never reachable from the internet.
 */
export function createApp({ logger = pino({ level: 'silent' }), workerState = () => null, ingestOnly = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    req.id = req.get('x-request-id')?.slice(0, 100) || randomUUID();
    res.setHeader('x-request-id', req.id);
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: req.url,
          query: req.query,
          params: req.params,
          remoteAddress: req.remoteAddress,
          remotePort: req.remotePort,
          userAgent: req.headers?.['user-agent'],
        }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet({ crossOriginEmbedderPolicy: false }));
  app.get('/healthz', (_req, res) => {
    const ready = mongoose.connection.readyState === 1;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'unavailable',
      mongo: ready ? 'connected' : 'disconnected',
      workerLastTickAt: workerState()?.lastTickAt ?? null,
    });
  });
  app.use('/in', express.raw({ type: () => true, limit: '256kb' }), ingestRouter);
  if (ingestOnly) {
    app.get('/', (_req, res) => res.json({ service: 'redrive-ingest', usage: 'POST /in/<source-token>' }));
  } else {
    app.use('/api', express.json({ limit: '1mb', strict: true }), cookieParser(), apiRouter);
  }
  if (env.NODE_ENV === 'production' && !ingestOnly) {
    const clientDist = fileURLToPath(new URL('../../client/dist', import.meta.url));
    app.use(express.static(clientDist));
    app.get(/.*/, (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/in/')) return next();
      res.sendFile(fileURLToPath(new URL('../../client/dist/index.html', import.meta.url)));
    });
  }
  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found.')));
  app.use((error, req, res, _next) => {
    const status =
      error.status === 413 || error.type === 'entity.too.large'
        ? 413
        : error instanceof AppError
          ? error.status
          : error.name === 'ValidationError'
            ? 400
            : error.name === 'CastError'
              ? 404
              : error instanceof SyntaxError && 'body' in error
                ? 400
            : error.code === 11000
              ? 409
              : 500;
    const code =
      error instanceof AppError
        ? error.code
        : status === 413
          ? 'BODY_TOO_LARGE'
          : error.code === 11000
            ? 'CONFLICT'
            : error.name === 'ValidationError'
              ? 'VALIDATION_FAILED'
              : error.name === 'CastError'
                ? 'NOT_FOUND'
                : error instanceof SyntaxError && 'body' in error
                  ? 'INVALID_JSON'
                  : 'INTERNAL_ERROR';
    const message = status === 500 ? 'An unexpected error occurred.' : error.message;
    req.log?.[status >= 500 ? 'error' : 'warn']({ err: error, requestId: req.id }, 'Request failed');
    res.status(status).json({
      error: {
        code,
        message,
        details: error instanceof AppError ? error.details : [],
        requestId: req.id,
      },
    });
  });
  return app;
}
