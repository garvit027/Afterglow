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

function demoDate(now: Date, { daysFromToday, hourUtc = 18 }: DemoEvent) {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date.toISOString();
}

const events: DemoEvent[] = JSON.parse(readFileSync(new URL('../data/demo-events.json', import.meta.url), 'utf8'));
const accounts = await Promise.all([
  prepareDemoUser('admin', 'Afterglow Admin', process.env.DEMO_ADMIN_EMAIL ?? 'admin@afterglow.test',
    process.env.DEMO_ADMIN_PASSWORD ?? 'AfterglowAdmin123!'),
  prepareDemoUser('user', 'Alex Morgan', process.env.DEMO_USER_EMAIL ?? 'guest@afterglow.test',
    process.env.DEMO_USER_PASSWORD ?? 'AfterglowGuest123!'),
]);
const now = new Date();
const db = openConfiguredDatabase();

try {
  const result = writeTransaction(db, () => {
    let usersAdded = 0;
    let eventsAdded = 0;
    const findUser = db.prepare('SELECT role FROM users WHERE email = ?');
    for (const { user, passwordHash } of accounts) {
      const existing = findUser.get(user.email);
      if (existing && existing.role !== user.role) {
        throw new Error(`An account for the demo ${user.role} email already exists with a different role.`);
      }
      if (!existing) {
        insertUser(db, user, passwordHash);
        usersAdded++;
      }
    }

    const findEvent = db.prepare('SELECT id FROM events WHERE event_code = ?');
    for (const event of events) {
      if (!findEvent.get(event.eventCode)) {
        createEvent(db, { ...event, dateTime: demoDate(now, event) });
        eventsAdded++;
      }
    }
    return { usersAdded, eventsAdded };
  });
  console.log(`Demo data ready. Added ${result.usersAdded} accounts and ${result.eventsAdded} events.`);
} finally {
  db.close();
}
