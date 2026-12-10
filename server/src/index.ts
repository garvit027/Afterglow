import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.ts';
import { openConfiguredDatabase, serverSettings } from './config.ts';

const { jwtSecret, host, port } = serverSettings();
const db = openConfiguredDatabase();
const app = createApp({ db, jwtSecret });

const frontend = fileURLToPath(new URL('../../web/dist', import.meta.url));
const index = join(frontend, 'index.html');
if (existsSync(index)) {
  app.use(express.static(frontend));
  app.get('/{*path}', (request, response, next) => {
    if (!request.accepts('html')) {
      next();
      return;
    }
    response.sendFile(index);
  });
}

const server = app.listen(port, host, () => {
  console.log(`Afterglow listening on ${host}:${port}`);
});

server.once('error', (error) => {
  console.error(error);
  db.close();
  process.exitCode = 1;
});

function shutdown() {
  server.close(() => db.close());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
