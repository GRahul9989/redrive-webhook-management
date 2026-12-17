// Creates a local .env with freshly generated secrets:
//   npm run setup -- [--force] [--mongo "<uri>"] [--ngrok <authtoken>] [--ngrok-domain <domain>]
//                    [--github-token <token>] [--github-repo owner/repo]
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = `${root}.env`;
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const mongoUri = option('--mongo');
const configuredMongoUri = mongoUri ?? 'mongodb://127.0.0.1:27017/redrive';
const publicOptions = {
  NGROK_AUTHTOKEN: option('--ngrok'),
  NGROK_DOMAIN: option('--ngrok-domain'),
  GITHUB_TOKEN: option('--github-token'),
  GITHUB_REPO: option('--github-repo'),
};

if (existsSync(envPath) && !args.includes('--force')) {
  console.log('.env already exists; nothing changed. Use "npm run setup -- --force" to regenerate it.');
  process.exit(0);
}
if (mongoUri !== null && !/^mongodb(\+srv)?:\/\//.test(mongoUri ?? '')) {
  console.error('--mongo must be a mongodb:// or mongodb+srv:// connection string.');
  process.exit(1);
}
if (publicOptions.GITHUB_REPO && !/^[\w.-]+\/[\w.-]+$/.test(publicOptions.GITHUB_REPO)) {
  console.error('--github-repo must look like owner/repo.');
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
  ...Object.fromEntries(Object.entries(publicOptions).filter(([, value]) => value)),
};
const template = readFileSync(`${root}.env.example`, 'utf8');
const output = template.replace(/^([A-Z_]+)=.*$/gm, (line, key) => (key in values ? `${key}=${values[key]}` : line));
writeFileSync(envPath, output, { mode: 0o600 });

const email = /^OWNER_EMAIL=(.*)$/m.exec(output)?.[1];
console.log('Created .env with generated secrets (it is git-ignored).');
console.log(`  Sign-in email:    ${email}`);
console.log(`  Sign-in password: ${ownerPassword}`);
console.log(mongoUri ? '  MongoDB:          connection string from --mongo' : '  MongoDB:          mongodb://127.0.0.1:27017/redrive (used by npm run dev:local)');
console.log(`  Public URL:       ${publicOptions.NGROK_AUTHTOKEN ? 'ngrok enabled' : 'off (add NGROK_AUTHTOKEN to .env to enable)'}`);
console.log(`  GitHub webhook:   ${publicOptions.GITHUB_TOKEN && publicOptions.GITHUB_REPO ? publicOptions.GITHUB_REPO : 'off'}`);
console.log('Next: npm run dev:local');
if (process.env.MONGODB_URI && process.env.MONGODB_URI !== configuredMongoUri) {
  console.warn(
    'Warning: MONGODB_URI is also set in this process environment and will override the value in .env.',
  );
}
