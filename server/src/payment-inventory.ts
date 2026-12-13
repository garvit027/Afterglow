import type { Database, Queryable } from './database.ts';
import { writeTransaction } from './database.ts';
import { ApiError } from './errors.ts';
import type { EventRow } from './events.ts';
import { releaseLayout } from './layouts.ts';

export const paymentProviderNames = { free: 'free', simulator: 'simulator', razorpay: 'legacy' } as const;
export type PaymentMethod = 'upi' | 'card';

export type HoldStatus = 'held' | 'confirmed' | 'expired' | 'cancelled' | 'failed';
export type HoldRow = {
  id: string;
  quote_id: string;
  user_id: string;
  event_id: string;
  tickets: number;
  total_price_cents: number;
  amount_minor: number;
  provider: keyof typeof paymentProviderNames;
  expires_at: string;
  status: HoldStatus;
  seat_allocation: string | null;
  method: PaymentMethod | null;
  order_id: string | null;
  payment_reference: string | null;
  booking_id: string | null;
};

type HoldToRelease = Pick<HoldRow, 'id' | 'event_id' | 'tickets' | 'seat_allocation'>;

export async function releasePaymentHold(db: Queryable, hold: HoldToRelease, status: 'expired' | 'cancelled' | 'failed') {
  const changed = await db.query("UPDATE payment_holds SET status = $1 WHERE id = $2 AND status = 'held'", [status, hold.id]);
  if (!changed.rowCount) return;
  const { rows: [event] } = await db.query<EventRow>('SELECT * FROM events WHERE id = $1', [hold.event_id]);
  await releaseLayout(db, event, { holdId: hold.id }, hold.tickets, hold.seat_allocation);
  await db.query('UPDATE events SET seats_available = seats_available + $1 WHERE id = $2', [hold.tickets, hold.event_id]);
}

async function releaseUnavailableStock(db: Queryable, timestamp: string) {
  const { rows: unavailable } = await db.query<HoldToRelease & { next_status: 'expired' | 'cancelled' }>(`
    SELECT id, event_id, tickets, seat_allocation, 'expired' AS next_status
    FROM payment_holds WHERE status = 'held' AND expires_at <= $1
    UNION ALL
    SELECT id, event_id, tickets, seat_allocation, 'cancelled' AS next_status
    FROM payment_holds WHERE status = 'held' AND provider = 'razorpay' AND expires_at > $1
  `, [timestamp]);
  for (const hold of unavailable) await releasePaymentHold(db, hold, hold.next_status);
}

export async function refreshPaymentAvailability(db: Database, now: () => Date) {
  const { rows } = await db.query(`
    SELECT 1 FROM payment_holds WHERE status = 'held' AND expires_at <= $1
    UNION ALL
    SELECT 1 FROM payment_holds WHERE status = 'held' AND provider = 'razorpay'
    LIMIT 1
  `, [now().toISOString()]);
  if (rows.length) await writeTransaction(db, (tx) => releaseUnavailableStock(tx, now().toISOString()));
}

export async function writeInventory<T>(
  db: Database,
  now: () => Date,
  update: (tx: Queryable, current: Date, timestamp: string) => Promise<T>,
): Promise<T> {
  await refreshPaymentAvailability(db, now);
  return writeTransaction(db, async (tx) => {
    const current = now();
    const timestamp = current.toISOString();
    await releaseUnavailableStock(tx, timestamp);
    return update(tx, current, timestamp);
  });
}

export async function requireNoEventHolds(db: Queryable, eventId: string) {
  const { rows } = await db.query("SELECT 1 FROM payment_holds WHERE event_id = $1 AND status = 'held' LIMIT 1", [eventId]);
  if (rows.length) {
    throw new ApiError(409, 'HOLD_IN_USE', 'Wait for active payment holds to finish before changing this listing.');
  }
}
