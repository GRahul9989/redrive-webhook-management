// Creates a local .env with freshly generated secrets: `npm run setup [-- --mongo "<uri>"] [-- --force]`
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = `${root}.env`;
const args = process.argv.slice(2);
const mongoIndex = args.indexOf('--mongo');
const mongoUri = mongoIndex >= 0 ? args[mongoIndex + 1] : null;
const configuredMongoUri = mongoUri ?? 'mongodb://127.0.0.1:27017/redrive';

if (existsSync(envPath) && !args.includes('--force')) {
  console.log('.env already exists; nothing changed. Use "npm run setup -- --force" to regenerate it.');
  process.exit(0);
}
if (mongoUri !== null && !/^mongodb(\+srv)?:\/\//.test(mongoUri ?? '')) {
  console.error('--mongo must be a mongodb:// or mongodb+srv:// connection string.');
  process.exit(1);
}

const ownerPassword = randomBytes(12).toString('base64url');
const values = {
  JWT_SECRET: randomBytes(32).toString('hex'),
  OWNER_PASSWORD: ownerPassword,
  RECEIVER_SECRET: randomBytes(24).toString('hex'),
  // The bundled demo receiver runs on localhost, so local setups must allow private destinations.
  ALLOW_PRIVATE_DESTINATIONS: 'true',
  ...(mongoUri ? { MONGODB_URI: mongoUri } : {}),
};
const template = readFileSync(`${root}.env.example`, 'utf8');
const output = template.replace(/^([A-Z_]+)=.*$/gm, (line, key) => (key in values ? `${key}=${values[key]}` : line));
writeFileSync(envPath, output, { mode: 0o600 });

const email = /^OWNER_EMAIL=(.*)$/m.exec(output)?.[1];
console.log('Created .env with generated secrets (it is git-ignored).');
console.log(`  Sign-in email:    ${email}`);
console.log(`  Sign-in password: ${ownerPassword}`);
console.log(mongoUri ? '  MongoDB:          connection string from --mongo' : '  MongoDB:          mongodb://127.0.0.1:27017/redrive (edit MONGODB_URI for Atlas)');
console.log('Next: npm run dev:memory   (temporary database; no MongoDB setup required)');
console.log('For persistent MongoDB, configure MONGODB_URI first, then run: npm run seed && npm run dev');
if (process.env.MONGODB_URI && process.env.MONGODB_URI !== configuredMongoUri) {
  console.warn(
    'Warning: MONGODB_URI is also set in this process environment and will override the value in .env.',
  );
}
