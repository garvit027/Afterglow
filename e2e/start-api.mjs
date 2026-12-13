import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { openDatabase } from '../server/src/database.ts';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL test database.');
const schema = `afterglow_e2e_${randomUUID().replaceAll('-', '')}`;
const db = await openDatabase(databaseUrl, { schema });

const options = {
  cwd: new URL('../server/', import.meta.url),
  env: {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '4310',
    DATABASE_URL: databaseUrl,
    DATABASE_SCHEMA: schema,
    JWT_SECRET: randomBytes(32).toString('hex'),
    DEMO_USER_EMAIL: 'guest@afterglow.test',
    DEMO_USER_PASSWORD: 'AfterglowGuest123!',
    DEMO_ADMIN_EMAIL: 'admin@afterglow.test',
    DEMO_ADMIN_PASSWORD: 'AfterglowAdmin123!',
  },
  stdio: 'inherit',
};

try {
  const seed = spawnSync(process.execPath, ['src/seed.ts'], options);
  if (seed.error) throw seed.error;
  if (seed.status !== 0) throw new Error('The browser test database could not be seeded.');

  const server = spawn(process.execPath, ['src/index.ts'], options);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.kill(signal));
  }
  process.exitCode = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', (code) => resolve(code ?? 0));
  });
} finally {
  try {
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
  } finally {
    await db.end();
  }
}
