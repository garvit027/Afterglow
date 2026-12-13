import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.ts';
import { googleOAuthSettings, openConfiguredDatabase, serverSettings } from './config.ts';
import { createGoogleOAuth } from './google-oauth.ts';

const { jwtSecret, host, port } = serverSettings();
const googleOAuth = googleOAuthSettings();
const oauthProviders = googleOAuth ? [createGoogleOAuth(googleOAuth)] : [];
const db = await openConfiguredDatabase();
const app = createApp({ db, jwtSecret, oauthProviders });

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
  process.exitCode = 1;
  closeDatabase();
});

function closeDatabase() {
  if (db.ending) return;
  void db.end().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}

function shutdown() {
  server.close(closeDatabase);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
