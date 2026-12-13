import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { emailInput, hashPassword, insertUser, passwordInput } from './auth.ts';
import type { User } from './auth.ts';
import { openConfiguredDatabase } from './config.ts';
import { writeTransaction } from './database.ts';
import { createEvent } from './events.ts';

type DemoEvent = {
  eventCode: string;
  daysFromToday: number;
  hourUtc?: number;
};

async function prepareDemoUser(role: User['role'], name: string, email: string, password: string) {
  const user = { id: randomUUID(), name, email: emailInput(email), role };
  return { user, passwordHash: await hashPassword(passwordInput(password)) };
}

function demoAccounts() {
  const production = process.env.NODE_ENV === 'production';
  return ([
    { role: 'admin', name: 'Afterglow Admin', prefix: 'DEMO_ADMIN', email: 'admin@afterglow.test', password: 'AfterglowAdmin123!' },
    { role: 'user', name: 'Alex Morgan', prefix: 'DEMO_USER', email: 'guest@afterglow.test', password: 'AfterglowGuest123!' },
  ] as const).flatMap((defaults) => {
    const email = process.env[`${defaults.prefix}_EMAIL`];
    const password = process.env[`${defaults.prefix}_PASSWORD`];
    if (production && !email && !password) return [];
    if (production && (!email || !password || password === defaults.password)) {
      throw new Error(`Set a custom ${defaults.prefix}_EMAIL and ${defaults.prefix}_PASSWORD together for production seeding.`);
    }
    return [prepareDemoUser(defaults.role, defaults.name, email ?? defaults.email, password ?? defaults.password)];
  });
}

function demoDate(now: Date, { daysFromToday, hourUtc = 18 }: DemoEvent) {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date.toISOString();
}

const events: DemoEvent[] = JSON.parse(readFileSync(new URL('../data/demo-events.json', import.meta.url), 'utf8'));
const accounts = await Promise.all(demoAccounts());
const now = new Date();
const db = await openConfiguredDatabase();

try {
  const result = await writeTransaction(db, async (tx) => {
    let usersAdded = 0;
    let eventsAdded = 0;
    for (const { user, passwordHash } of accounts) {
      const { rows: [existing] } = await tx.query<{ role: User['role'] }>('SELECT role FROM users WHERE lower(email) = lower($1)', [user.email]);
      if (existing && existing.role !== user.role) {
        throw new Error(`An account for the demo ${user.role} email already exists with a different role.`);
      }
      if (!existing) {
        await insertUser(tx, user, passwordHash);
        usersAdded++;
      }
    }

    for (const event of events) {
      const exists = await tx.query('SELECT 1 FROM events WHERE event_code = $1', [event.eventCode]);
      if (!exists.rowCount) {
        await createEvent(tx, { ...event, dateTime: demoDate(now, event) });
        eventsAdded++;
      }
    }
    return { usersAdded, eventsAdded };
  });
  console.log(`Demo data ready. Added ${result.usersAdded} accounts and ${result.eventsAdded} events.`);
} finally {
  await db.end();
}
