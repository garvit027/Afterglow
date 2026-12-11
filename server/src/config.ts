import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.ts';
import type { GoogleOAuthSettings } from './google-oauth.ts';
import { requireTestKeys } from './payment-gateway.ts';
import type { RazorpaySettings } from './payment-gateway.ts';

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

export function googleOAuthSettings(env = process.env): GoogleOAuthSettings | undefined {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = env.GOOGLE_REDIRECT_URI?.trim();
  if (!clientId && !clientSecret && !redirectUri) return undefined;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error('Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI together.');
  }

  const redirect = URL.parse(redirectUri);
  const loopback = redirect !== null && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  const allowedProtocol = redirect?.protocol === 'https:' || (redirect?.protocol === 'http:' && loopback);
  if (!redirect || !allowedProtocol || redirect.pathname !== '/api/auth/oauth/google/callback' || redirect.search ||
    redirect.hash || redirect.username || redirect.password) {
    throw new Error('Set GOOGLE_REDIRECT_URI to the OAuth callback on your HTTPS app origin or local loopback origin.');
  }
  return { clientId, clientSecret, redirectUri };
}

export function razorpaySettings(env = process.env): RazorpaySettings | undefined {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId && !keySecret) return undefined;
  if (!keyId || !keySecret) throw new Error('Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET together.');
  const settings = { keyId, keySecret };
  requireTestKeys(settings);
  return settings;
}
