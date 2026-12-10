import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.ts';

export function openConfiguredDatabase() {
  const defaultPath = fileURLToPath(new URL('../data/afterglow.sqlite', import.meta.url));
  const path = resolve(process.env.DATABASE_PATH || defaultPath);
  mkdirSync(dirname(path), { recursive: true });
  return openDatabase(path);
}

export function serverSettings() {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) throw new Error('Set JWT_SECRET to at least 32 characters.');
  const port = Number(process.env.PORT || '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set PORT to a whole number between 1 and 65535.');
  return { jwtSecret, port, host: process.env.HOST || '127.0.0.1' };
}
