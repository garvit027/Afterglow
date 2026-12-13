import { randomUUID, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Queryable } from './database.ts';
import { ApiError, invalid, isUniqueViolation } from './errors.ts';
import { objectInput, textInput } from './input.ts';

const derive = promisify(scrypt);
const KEY_LENGTH = 64;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, KEY_LENGTH) as Buffer;
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, hash: string) {
  const [saltHex, keyHex] = hash.split(':');
  const salt = Buffer.from(saltHex, 'hex');
  const key = Buffer.from(keyHex, 'hex');
  const attemptedKey = await derive(password, salt, KEY_LENGTH) as Buffer;
  return key.length === attemptedKey.length && timingSafeEqual(key, attemptedKey);
}

export type User = { id: string; name: string; email: string; role: 'user' | 'admin' };
type UserRow = User & { password_hash: string };

function publicUser({ id, name, email, role }: UserRow): User {
  return { id, name, email, role };
}

export function emailInput(value: unknown) {
  const email = textInput(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Enter a valid email address.');
  return email;
}

export function passwordInput(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    invalid('Password must contain 8 to 128 characters.');
  }
  return value;
}

export async function insertUser(db: Queryable, user: User, passwordHash: string) {
  try {
    await db.query(
      'INSERT INTO users (id, name, email, role, password_hash) VALUES ($1, $2, $3, $4, $5)',
      [user.id, user.name, user.email, user.role, passwordHash],
    );
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, 'EMAIL_IN_USE', 'That email is already registered.');
    throw error;
  }
}

const TOKEN_OPTIONS = { algorithm: 'HS256' as const, issuer: 'afterglow' };
const NULL_PASSWORD_HASH = `${'00'.repeat(16)}:${'00'.repeat(KEY_LENGTH)}`;
export const OAUTH_ONLY_PASSWORD = 'oauth-only';

export function issueSession(user: User, secret: string) {
  return {
    user,
    token: jwt.sign({}, secret, { ...TOKEN_OPTIONS, subject: user.id, expiresIn: '8h' }),
  };
}

export function authenticate(db: Queryable, secret: string): RequestHandler {
  return async (request, response, next) => {
    const token = request.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    let subject: string | undefined;
    if (token) {
      try {
        const claims = jwt.verify(token, secret, {
          algorithms: [TOKEN_OPTIONS.algorithm],
          issuer: TOKEN_OPTIONS.issuer,
        });
        if (typeof claims === 'object' && typeof claims.exp === 'number' && typeof claims.sub === 'string') {
          subject = claims.sub;
        }
      } catch {
        // Invalid and expired tokens receive the same response as missing tokens.
      }
    }

    const [user] = subject
      ? (await db.query<User>('SELECT id, name, email, role FROM users WHERE id = $1', [subject])).rows
      : [];
    if (!user) {
      response.set('WWW-Authenticate', 'Bearer');
      throw new ApiError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
    }
    response.locals.user = user;
    next();
  };
}

export function adminOnly<Params>(_request: Request<Params>, response: Response, next: NextFunction) {
  if (response.locals.user.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'An administrator account is required.');
  next();
}

export function authRoutes(db: Queryable, secret: string) {
  const router = Router();

  router.post('/register', async (request, response) => {
    const body = objectInput(request.body);
    const name = textInput(body.name, 'Name', 100);
    const email = emailInput(body.email);
    const hash = await hashPassword(passwordInput(body.password));
    const user: User = { id: randomUUID(), name, email, role: 'user' };
    await insertUser(db, user, hash);
    response.status(201).json(issueSession(user, secret));
  });

  router.post('/login', async (request, response) => {
    const body = objectInput(request.body);
    const email = emailInput(body.email);
    const password = passwordInput(body.password);
    const { rows: [user] } = await db.query<UserRow>(
      'SELECT id, name, email, role, password_hash FROM users WHERE lower(email) = $1',
      [email],
    );
    const hash = user?.password_hash;
    const passwordEnabled = hash !== undefined && hash !== OAUTH_ONLY_PASSWORD;

    if (!(await verifyPassword(password, passwordEnabled ? hash : NULL_PASSWORD_HASH)) || !user || !passwordEnabled) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    response.json(issueSession(publicUser(user), secret));
  });

  router.get('/me', authenticate(db, secret), (_request, response) => {
    response.json({ user: response.locals.user });
  });

  return router;
}
