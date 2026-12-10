import express from 'express';
import type { DatabaseSync } from 'node:sqlite';

export type AppOptions = {
  db: DatabaseSync;
  jwtSecret: string;
  now?: () => Date;
};

export function createApp(_options: AppOptions) {
  const app = express();
  app.use('/api', (_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });
  return app;
}
