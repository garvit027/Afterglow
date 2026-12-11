import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'afterglow-e2e-'));
process.once('exit', () => rmSync(directory, { recursive: true, force: true }));

const options = {
  cwd: new URL('../server/', import.meta.url),
  env: {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '4310',
    DATABASE_PATH: join(directory, 'afterglow.sqlite'),
    JWT_SECRET: randomBytes(32).toString('hex'),
    RAZORPAY_KEY_ID: '',
    RAZORPAY_KEY_SECRET: '',
    DEMO_USER_EMAIL: 'guest@afterglow.test',
    DEMO_USER_PASSWORD: 'AfterglowGuest123!',
    DEMO_ADMIN_EMAIL: 'admin@afterglow.test',
    DEMO_ADMIN_PASSWORD: 'AfterglowAdmin123!',
  },
  stdio: 'inherit',
};

const seed = spawnSync(process.execPath, ['src/seed.ts'], options);
if (seed.error) throw seed.error;
if (seed.status !== 0) process.exit(seed.status ?? 1);

const server = spawn(process.execPath, ['src/index.ts'], options);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.kill(signal));
}
server.once('error', (error) => {
  console.error(error);
  process.exitCode = 1;
});
server.once('exit', (code) => {
  process.exitCode = code ?? 0;
});
