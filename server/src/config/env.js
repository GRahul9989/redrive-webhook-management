import { config as loadDotEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

loadDotEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const emptyToUndefined = (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const optionalString = z.preprocess(emptyToUndefined, z.string().trim().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/redrive'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
  OWNER_EMAIL: z.string().email().default('owner@example.com'),
  OWNER_PASSWORD: z.string().min(12).default('change-this-before-use'),
  ALLOW_PRIVATE_DESTINATIONS: z
    .preprocess((value) => {
      if (typeof value !== 'string') return value;
      if (value.toLowerCase() === 'true') return true;
      if (value.toLowerCase() === 'false') return false;
      return value;
    }, z.boolean())
    .default(false),
  RECEIVER_URL: z.string().url().default('http://localhost:4100/hooks'),
  RECEIVER_SECRET: z.string().min(16).default('local-demo-secret-change-me'),
  // Public webhook access (all optional). Empty values in .env are treated as "not set".
  NGROK_AUTHTOKEN: optionalString,
  NGROK_DOMAIN: optionalString,
  INGEST_PORT: z.coerce.number().int().positive().default(4001),
  GITHUB_TOKEN: optionalString,
  GITHUB_REPO: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'GITHUB_REPO must look like owner/repo').optional(),
  ),
  DEMO_TRAFFIC_SECONDS: z.coerce.number().min(0).max(3600).default(0),
});

export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  return parsed.data;
}

export const env = loadEnv();
