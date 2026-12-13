import { DatabaseSync } from 'node:sqlite';
import { openConfiguredDatabase } from './config.ts';
import { writeTransaction } from './database.ts';
import type { Database } from './database.ts';

const tables = [
  'users', 'events', 'bookings', 'oauth_identities', 'checkout_quotes', 'payment_holds',
  'live_section_inventory', 'movie_layouts', 'movie_seat_blocks', 'movie_hold_blocks',
];

const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

export async function importSqlite(db: Database, path: string) {
  const source = new DatabaseSync(path, { readOnly: true });
  try {
    source.exec('BEGIN');
    const sourceTables = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .all().map(({ name }) => name));
    for (const table of ['users', 'events', 'bookings']) {
      if (!sourceTables.has(table)) throw new Error('The SQLite file is missing required Afterglow tables.');
    }
    return await writeTransaction(db, async (tx) => {
      for (const name of tables) {
        const { rows: [row] } = await tx.query<{ populated: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM ${identifier(name)}) AS populated`,
        );
        if (row.populated) throw new Error('Import into an empty Afterglow PostgreSQL database before seeding it.');
      }

      const counts: Record<string, number> = {};
      for (const name of tables.filter((table) => sourceTables.has(table))) {
        const table = identifier(name);
        const statement = source.prepare(`SELECT * FROM ${table}`);
        const columns = statement.columns().map(({ name: column }) => identifier(column));
        const values = columns.map((_, index) => `$${index + 1}`);
        const insert = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')})`;
        counts[name] = 0;
        for (const row of statement.iterate()) {
          await tx.query(insert, Object.values(row));
          counts[name]++;
        }
      }
      return counts;
    });
  } finally {
    source.close();
  }
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error('Provide the source SQLite file path.');
  const db = await openConfiguredDatabase();
  try {
    const counts = await importSqlite(db, path);
    console.log('Imported local records into PostgreSQL', counts);
  } finally {
    await db.end();
  }
}
