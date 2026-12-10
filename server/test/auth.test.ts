import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { diskDatabase, fixture, GUEST_PASSWORD, TEST_SECRET } from './support.ts';
import { openDatabase } from '../src/database.ts';

test('registers a normalized user, hashes passwords, and never accepts a public role', async (t) => {
  const { api, db } = await fixture(t);
  const response = await api('/auth/register', {
    method: 'POST',
    body: { name: '  Guest Bookman  ', email: '  GUEST@Example.Com  ', password: GUEST_PASSWORD, role: 'admin' },
  });

  assert.equal(response.status, 201);
  assert.deepEqual(response.body.user, {
    id: response.body.user.id,
    name: 'Guest Bookman',
    email: 'guest@example.com',
    role: 'user',
  });
  assert.equal(typeof response.body.token, 'string');
  assert.equal((jwt.verify(response.body.token, TEST_SECRET) as jwt.JwtPayload).sub, response.body.user.id);
  const stored = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(response.body.user.id);
  assert.ok(stored?.password_hash);
  assert.notEqual(stored.password_hash, GUEST_PASSWORD);
});

test('validates registration, rejects duplicate email, and reports malformed JSON', async (t) => {
  const { api, register } = await fixture(t);
  for (const body of [
    {},
    { name: 'Guest', email: 'bad email', password: GUEST_PASSWORD },
    { name: 'Guest', email: 'guest@example.com', password: 'short' },
    { name: '  ', email: 'guest@example.com', password: GUEST_PASSWORD },
  ]) {
    const response = await api('/auth/register', { method: 'POST', body });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }

  assert.equal((await register()).status, 201);
  const duplicate = await register('GUEST@EXAMPLE.COM');
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_IN_USE');

  const malformed = await api('/auth/register', { method: 'POST', rawBody: '{"name":' });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'VALIDATION_ERROR');
});

test('logs in with the registered password and does not reveal which credential failed', async (t) => {
  const { login, register } = await fixture(t);
  await register();

  const valid = await login('GUEST@example.com', GUEST_PASSWORD);
  assert.equal(valid.status, 200);
  assert.equal(valid.body.user.email, 'guest@example.com');
  assert.equal(valid.body.user.role, 'user');

  const incorrect = await login('guest@example.com', 'incorrect123');
  const unknown = await login('unknown@example.com', GUEST_PASSWORD);
  assert.equal(incorrect.status, 401);
  assert.equal(incorrect.body.error.code, 'INVALID_CREDENTIALS');
  assert.deepEqual(unknown.body, incorrect.body);
});

test('health is public and protected routes reject invalid, expired, and missing authorization', async (t) => {
  const { api, register } = await fixture(t);
  const { body } = await register();
  const issuer = 'afterglow';
  const expired = jwt.sign({}, TEST_SECRET, { subject: body.user.id, issuer, expiresIn: -1 });
  const unregistered = jwt.sign({}, TEST_SECRET, { subject: 'unknown', issuer, expiresIn: '1h' });

  assert.deepEqual((await api('/health')).body, { status: 'ok' });
  for (const token of [undefined, 'invalid', expired, unregistered]) {
    const response = await api('/auth/me', { token });
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  }

  const response = await api('/auth/me', { token: body.token });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { user: body.user });
});

test('stores registered accounts in a persistent SQLite file', async (t) => {
  const databasePath = diskDatabase(t);
  const { register } = await fixture(t, { databasePath });
  const response = await register();
  assert.equal(response.status, 201);

  const reopened = openDatabase(databasePath);
  try {
    assert.equal(reopened.prepare('SELECT email FROM users WHERE id = ?').get(response.body.user.id)?.email, 'guest@example.com');
  } finally {
    reopened.close();
  }
});
