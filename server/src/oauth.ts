import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { CookieOptions, Request } from 'express';
import { emailInput, insertUser, issueSession, OAUTH_ONLY_PASSWORD } from './auth.ts';
import type { User } from './auth.ts';
import { writeTransaction } from './database.ts';
import type { Database, Queryable } from './database.ts';
import { ApiError, invalid } from './errors.ts';
import { objectInput } from './input.ts';

type VerifiedIdentity = {
  subject: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  nonce?: string;
};

export type OAuthProvider = {
  id: string;
  name: string;
  redirectUri: string;
  authorizationUrl(input: { state: string; nonce: string; codeChallenge: string }): string;
  redeemCode(input: { code: string; codeVerifier: string }): Promise<VerifiedIdentity>;
};

const FLOW_COOKIE = 'afterglow_oauth_flow';
const EXCHANGE_COOKIE = 'afterglow_oauth_exchange';
const FLOW_LIFETIME = 10 * 60 * 1000;
const EXCHANGE_LIFETIME = 90 * 1000;

const opaqueToken = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

function tokenValue(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function readCookie(request: Request, name: string) {
  const prefix = `${name}=`;
  const pairs = request.headers.cookie?.split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  return pairs?.length === 1 ? tokenValue(pairs[0].slice(prefix.length)) : undefined;
}

function flowCookie(secure: boolean): CookieOptions {
  return { path: '/api/auth/oauth', secure, httpOnly: true, sameSite: 'lax' };
}

function exchangeCookie(secure: boolean): CookieOptions {
  return { path: '/api/auth/oauth/exchange', secure, httpOnly: true, sameSite: 'strict' };
}

async function resolveUser(tx: Queryable, providerId: string, identity: VerifiedIdentity) {
  if (!identity.subject || identity.subject.length > 255 || identity.emailVerified !== true) {
    throw new ApiError(401, 'OAUTH_IDENTITY_INVALID', 'Could not verify that account.');
  }
  const { rows: [existing] } = await tx.query<User>(`
    SELECT users.id, users.name, users.email, users.role
    FROM oauth_identities JOIN users ON users.id = oauth_identities.user_id
    WHERE provider = $1 AND subject = $2
  `, [providerId, identity.subject]);
  if (existing) return existing;

  const email = emailInput(identity.email);
  const name = (identity.name?.trim() || email).slice(0, 100);
  const user: User = { id: randomUUID(), name, email, role: 'user' };
  // insertUser rejects existing email addresses. Provider subject is the only link to an existing account.
  await insertUser(tx, user, OAUTH_ONLY_PASSWORD);
  await tx.query('INSERT INTO oauth_identities (provider, subject, user_id) VALUES ($1, $2, $3)',
    [providerId, identity.subject, user.id]);
  return user;
}

export function oauthRoutes(db: Database, jwtSecret: string, now: () => Date, providers: readonly OAuthProvider[]) {
  const router = Router();
  const providersById = new Map(providers.map((provider) => {
    const redirect = new URL(provider.redirectUri);
    return [provider.id, { provider, origin: redirect.origin, secure: redirect.protocol === 'https:' }];
  }));
  const allowedOrigins = new Set([...providersById.values()].map(({ origin }) => origin));
  const publicProviders = providers.map(({ id, name }) => ({ id, name }));

  function configuredProvider(id: string) {
    const config = providersById.get(id);
    if (!config) throw new ApiError(404, 'OAUTH_PROVIDER_UNAVAILABLE', 'That sign-in provider is unavailable.');
    return config;
  }

  router.get('/providers', (_request, response) => { response.json({ providers: publicProviders }); });
  router.use('/oauth', (_request, response, next) => {
    response.set('Referrer-Policy', 'no-referrer');
    next();
  });

  router.get('/oauth/:provider', async (request, response) => {
    const { provider, secure } = configuredProvider(request.params.provider);
    const browserToken = opaqueToken();
    const state = opaqueToken();
    const nonce = opaqueToken();
    const verifier = opaqueToken();
    const timestamp = now().getTime();
    const location = provider.authorizationUrl({ state, nonce, codeChallenge: digest(verifier) });

    await writeTransaction(db, async (tx) => {
      await tx.query('DELETE FROM oauth_attempts WHERE expires_at <= $1', [timestamp]);
      await tx.query('DELETE FROM oauth_grants WHERE expires_at <= $1', [timestamp]);
      await tx.query(`
        INSERT INTO oauth_attempts (browser_hash, provider, state_hash, nonce, verifier, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [digest(browserToken), provider.id, digest(state), nonce, verifier, timestamp + FLOW_LIFETIME]);
    });
    response.cookie(FLOW_COOKIE, browserToken, { ...flowCookie(secure), maxAge: FLOW_LIFETIME });
    response.redirect(location);
  });

  router.get('/oauth/:provider/callback', async (request, response) => {
    const { provider, origin, secure } = configuredProvider(request.params.provider);
    const state = tokenValue(request.query.state);
    const browserToken = readCookie(request, FLOW_COOKIE);
    const [attempt] = state && browserToken
      ? (await db.query<{ nonce: string; verifier: string }>(`
        DELETE FROM oauth_attempts
        WHERE browser_hash = $1 AND provider = $2 AND state_hash = $3 AND expires_at > $4
        RETURNING nonce, verifier
      `, [digest(browserToken), provider.id, digest(state), now().getTime()])).rows
      : [];

    if (!attempt) {
      response.redirect('/#oauth?error=failed');
      return;
    }
    response.clearCookie(FLOW_COOKIE, flowCookie(secure));
    if (request.query.error === 'access_denied') {
      response.redirect('/#oauth?error=cancelled');
      return;
    }
    const { code } = request.query;
    if (request.query.error !== undefined || typeof code !== 'string' || !code || code.length > 2048) {
      response.redirect('/#oauth?error=failed');
      return;
    }

    try {
      const identity = await provider.redeemCode({ code, codeVerifier: attempt.verifier });
      if (identity.nonce !== attempt.nonce) {
        response.redirect('/#oauth?error=failed');
        return;
      }
      const grant = opaqueToken();
      await writeTransaction(db, async (tx) => {
        const user = await resolveUser(tx, provider.id, identity);
        await tx.query('INSERT INTO oauth_grants (grant_hash, origin, user_id, expires_at) VALUES ($1, $2, $3, $4)',
          [digest(grant), origin, user.id, now().getTime() + EXCHANGE_LIFETIME]);
      });
      response.cookie(EXCHANGE_COOKIE, grant, { ...exchangeCookie(secure), maxAge: EXCHANGE_LIFETIME });
      response.redirect('/#oauth');
    } catch (error) {
      // Provider errors may contain sensitive request metadata, so the browser receives only a fixed error.
      const reason = error instanceof ApiError && error.code === 'EMAIL_IN_USE' ? 'account_exists' : 'failed';
      response.redirect(`/#oauth?error=${reason}`);
    }
  });

  router.post('/oauth/exchange', async (request, response) => {
    const origin = request.get('origin');
    if (!providers.length) throw new ApiError(404, 'OAUTH_PROVIDER_UNAVAILABLE', 'OAuth sign-in is unavailable.');
    if (!origin || !allowedOrigins.has(origin)) throw new ApiError(403, 'FORBIDDEN', 'Invalid sign-in origin.');
    if (!request.is('application/json')) invalid('Send a JSON request.');
    objectInput(request.body);
    const grantToken = readCookie(request, EXCHANGE_COOKIE);
    const [user] = grantToken
      ? (await db.query<User>(`
        WITH consumed AS (
          DELETE FROM oauth_grants
          WHERE grant_hash = $1 AND origin = $2 AND expires_at > $3
          RETURNING user_id
        )
        SELECT users.id, users.name, users.email, users.role
        FROM users JOIN consumed ON consumed.user_id = users.id
      `, [digest(grantToken), origin, now().getTime()])).rows
      : [];
    response.clearCookie(EXCHANGE_COOKIE, exchangeCookie(origin.startsWith('https:')));
    if (!user) throw new ApiError(401, 'OAUTH_SESSION_EXPIRED', 'Sign-in expired. Start again to continue.');
    response.json(issueSession(user, jwtSecret));
  });

  return router;
}
