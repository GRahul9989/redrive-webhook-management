import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';

const statePath = resolve(process.cwd(), '.redrive-demo.json');
let token;
try {
  ({ sourceToken: token } = JSON.parse(await readFile(statePath, 'utf8')));
} catch (error) {
  throw new Error('Run "npm run seed" first to create a demo source.', { cause: error });
}
const args = process.argv.slice(2);
const idArg = args.indexOf('--id');
const id = idArg >= 0 ? args[idArg + 1] : randomUUID();
const body = Buffer.from(JSON.stringify({
  id,
  type: 'payment.succeeded',
  createdAt: new Date().toISOString(),
  data: { object: { id: 'pay_demo_2026', amount: 1250, currency: 'usd' } },
}));
const secret = process.env.DEMO_SOURCE_SECRET ?? 'demo-source-secret-change-me';
const signature = createHmac('sha256', secret).update(body).digest('hex');
const outgoingBody = args.includes('--tamper')
  ? Buffer.from(body.toString('utf8').replace('1250', '1251'))
  : body;
const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? 4000}/in/${token}`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-hub-signature-256': `sha256=${signature}`,
    'x-github-delivery': id,
  },
  body: outgoingBody,
});
console.log(`${response.status} ${await response.text()}`);
if (!response.ok && !args.includes('--tamper')) process.exitCode = 1;
