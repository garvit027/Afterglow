import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { googleOAuthSettings } from '../src/config.ts';
import { createGoogleOAuth } from '../src/google-oauth.ts';
import { NOW, TEST_SECRET, testDatabase } from './support.ts';

const browserOrigin = 'http://127.0.0.1:5173';
const signIn = '/api/auth/oauth/google';
const callback = '/api/auth/oauth/google/callback';
const exchange = '/api/auth/oauth/exchange';

function cookie(response: Response, name: string) {
  return response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`))?.split(';')[0];
}

async function oauthFixture(t: TestContext, enabled = true) {
  let timestamp = Date.parse(NOW);
  let nonce = '';
  let redemptionCount = 0;
  let redeemedVerifier: string | undefined;
  let claims = { subject: 'customer-123', name: 'Aditi Kapoor', email: 'aditi@example.com', emailVerified: true };
  const provider = {
    id: 'google',
    name: 'Google',
    redirectUri: `${browserOrigin}${callback}`,
    authorizationUrl(fields: { state: string; nonce: string; codeChallenge: string }) {
      nonce = fields.nonce;
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        state: fields.state, nonce: fields.nonce, code_challenge: fields.codeChallenge, code_challenge_method: 'S256',
      }).toString();
      return url.toString();
    },
    async redeemCode({ code, codeVerifier }: { code: string; codeVerifier: string }) {
      redemptionCount++;
      redeemedVerifier = codeVerifier;
      assert.equal(code, 'provider-code');
      return { ...claims, nonce };
    },
  };
  const db = await testDatabase(t);
  const app = createApp({ db, jwtSecret: TEST_SECRET, now: () => new Date(timestamp), oauthProviders: enabled ? [provider] : [] });
  const server = createServer(app).listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const { port } = address;

  function request(path: string, init?: RequestInit) {
    return fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...init });
  }

  async function begin() {
    const response = await request(signIn);
    assert.equal(response.status, 302);
    assert.match(response.headers.get('referrer-policy') ?? '', /no-referrer/i);
    const flowCookie = cookie(response, 'afterglow_oauth_flow');
    assert.ok(flowCookie);
    assert.match(response.headers.get('set-cookie') ?? '', /HttpOnly/i);
    assert.match(response.headers.get('set-cookie') ?? '', /SameSite=Lax/i);
    const location = new URL(response.headers.get('location') ?? '');
    assert.equal(location.origin, 'https://accounts.google.com');
    return {
      flowCookie,
      state: location.searchParams.get('state'),
      challenge: location.searchParams.get('code_challenge'),
    };
  }

  function callbackRequest(state: string | null, flowCookie?: string, providerResult = 'code=provider-code') {
    return request(`${callback}?state=${encodeURIComponent(state ?? '')}&${providerResult}`, {
      headers: flowCookie ? { cookie: flowCookie } : {},
    });
  }

  function sessionRequest(sessionCookie?: string, origin = browserOrigin) {
    const headers = new Headers({ origin, 'content-type': 'application/json' });
    if (sessionCookie) headers.set('cookie', sessionCookie);
    return request(exchange, { method: 'POST', headers, body: '{}' });
  }

  return {
    begin, callbackRequest, request, sessionRequest, db,
    advance(ms: number) { timestamp += ms; },
    changeClaims(change: Partial<typeof claims>) { claims = { ...claims, ...change }; },
    invalidateNonce() { nonce = 'incorrect-nonce'; },
    get redemptionCount() { return redemptionCount; },
    get redeemedVerifier() { return redeemedVerifier; },
  };
}

test('reports no providers and rejects OAuth endpoints when the provider is disabled', async (t) => {
  const client = await oauthFixture(t, false);
  assert.deepEqual(await (await client.request('/api/auth/providers')).json(), { providers: [] });
  assert.equal((await client.request(signIn)).status, 404);
});

test('builds the Google consent URL with PKCE and limits plain HTTP callbacks to loopback', () => {
  const environment = {
    GOOGLE_CLIENT_ID: 'oauth-test-client',
    GOOGLE_CLIENT_SECRET: 'oauth-test-secret',
    GOOGLE_REDIRECT_URI: `${browserOrigin}${callback}`,
  };
  assert.equal(googleOAuthSettings({}), undefined);
  assert.throws(() => googleOAuthSettings({ GOOGLE_CLIENT_ID: environment.GOOGLE_CLIENT_ID }), /together/);
  assert.throws(() => googleOAuthSettings({
    ...environment, GOOGLE_REDIRECT_URI: `http://checkout.example${callback}`,
  }), /HTTPS app origin/);
  assert.throws(() => googleOAuthSettings({
    ...environment, GOOGLE_REDIRECT_URI: 'https://checkout.example/wrong-path',
  }), /OAuth callback/);
  const settings = googleOAuthSettings(environment);
  assert.ok(settings);
  const provider = createGoogleOAuth(settings);
  const url = new URL(provider.authorizationUrl({ state: 'state-token', nonce: 'nonce-token', codeChallenge: 'pkce-digest' }));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('client_id'), environment.GOOGLE_CLIENT_ID);
  assert.equal(url.searchParams.get('client_secret'), null);
  assert.equal(url.searchParams.get('redirect_uri'), environment.GOOGLE_REDIRECT_URI);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('state'), 'state-token');
  assert.equal(url.searchParams.get('nonce'), 'nonce-token');
});

test('creates a customer account and exchanges a browser grant once without putting a token in the URL', async (t) => {
  const client = await oauthFixture(t);
  assert.deepEqual(await (await client.request('/api/auth/providers')).json(), { providers: [{ id: 'google', name: 'Google' }] });
  const attempt = await client.begin();
  assert.ok(attempt.state && attempt.challenge && !attempt.flowCookie.includes(attempt.state));
  const callbacks = await Promise.all([
    client.callbackRequest(attempt.state, attempt.flowCookie),
    client.callbackRequest(attempt.state, attempt.flowCookie),
  ]);
  assert.deepEqual(callbacks.map((response) => response.status), [302, 302]);
  assert.deepEqual(callbacks.map((response) => response.headers.get('location')).sort(), ['/#oauth', '/#oauth?error=failed']);
  assert.equal(client.redemptionCount, 1);
  const response = callbacks.find((reply) => reply.headers.get('location') === '/#oauth');
  assert.ok(response);
  assert.equal(createHash('sha256').update(client.redeemedVerifier ?? '').digest('base64url'), attempt.challenge);
  const grant = cookie(response, 'afterglow_oauth_exchange');
  assert.ok(grant);
  assert.equal((await client.sessionRequest()).status, 401);
  assert.equal((await client.sessionRequest(grant, 'https://different.example')).status, 403);

  const exchanges = await Promise.all([client.sessionRequest(grant), client.sessionRequest(grant)]);
  assert.deepEqual(exchanges.map(({ status }) => status).sort(), [200, 401]);
  const session = exchanges.find(({ status }) => status === 200);
  assert.ok(session);
  const { user, token } = await session.json();
  assert.equal(user.email, 'aditi@example.com');
  assert.equal(user.role, 'user');
  const me = await client.request('/api/auth/me', { headers: { authorization: `Bearer ${token}` } });
  assert.deepEqual(await me.json(), { user });
  assert.equal((await client.sessionRequest(grant)).status, 401);
  assert.equal((await client.callbackRequest(attempt.state, attempt.flowCookie)).headers.get('location'), '/#oauth?error=failed');

  const loginAgain = await client.begin();
  const approved = await client.callbackRequest(loginAgain.state, loginAgain.flowCookie);
  const secondSession = await client.sessionRequest(cookie(approved, 'afterglow_oauth_exchange'));
  assert.deepEqual((await secondSession.json()).user, user);
});

test('validates cookie binding, state, deadlines, and the provider identity nonce', async (t) => {
  const client = await oauthFixture(t);
  const first = await client.begin();
  assert.equal((await client.callbackRequest(first.state)).headers.get('location'), '/#oauth?error=failed');
  assert.equal((await client.callbackRequest('wrong-state', first.flowCookie)).headers.get('location'), '/#oauth?error=failed');
  client.advance(11 * 60 * 1000);
  assert.equal((await client.callbackRequest(first.state, first.flowCookie)).headers.get('location'), '/#oauth?error=failed');
  assert.equal(client.redemptionCount, 0);

  const second = await client.begin();
  client.invalidateNonce();
  assert.equal((await client.callbackRequest(second.state, second.flowCookie)).headers.get('location'), '/#oauth?error=failed');
  const { rows: [users] } = await client.db.query<{ total: number }>('SELECT count(*)::int AS total FROM users');
  assert.equal(users.total, 0);

  const third = await client.begin();
  const response = await client.callbackRequest(third.state, third.flowCookie);
  const grant = cookie(response, 'afterglow_oauth_exchange');
  assert.ok(grant);
  client.advance(2 * 60 * 1000);
  assert.equal((await client.sessionRequest(grant)).status, 401);
});

test('rejects unverified identities and preserves an existing account when emails match', async (t) => {
  const client = await oauthFixture(t);
  const password = 'local-password';
  const registration = await client.request('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Local user', email: 'aditi@example.com', password }),
  });
  assert.equal(registration.status, 201);
  client.changeClaims({ emailVerified: false });
  const unverified = await client.begin();
  assert.equal((await client.callbackRequest(unverified.state, unverified.flowCookie)).headers.get('location'), '/#oauth?error=failed');
  client.changeClaims({ emailVerified: true });
  const existing = await client.begin();
  assert.equal((await client.callbackRequest(existing.state, existing.flowCookie)).headers.get('location'), '/#oauth?error=account_exists');
  const login = await client.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'aditi@example.com', password }),
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.name, 'Local user');

  const denied = await client.begin();
  assert.equal((await client.callbackRequest(denied.state, denied.flowCookie, 'error=access_denied')).headers.get('location'), '/#oauth?error=cancelled');
});
