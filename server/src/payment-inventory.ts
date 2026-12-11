import type { DatabaseSync } from 'node:sqlite';
import { writeTransaction } from './database.ts';
import { ApiError } from './errors.ts';
import type { EventRow } from './events.ts';
import { releaseLayout } from './layouts.ts';
import type { PaymentMethod, PaymentProvider } from './payment-gateway.ts';

export type HoldStatus = 'held' | 'confirmed' | 'expired' | 'cancelled' | 'failed';
export type HoldRow = {
  id: string;
  quote_id: string;
  user_id: string;
  event_id: string;
  tickets: number;
  total_price_cents: number;
  amount_minor: number;
  provider: PaymentProvider | 'free';
  expires_at: string;
  status: HoldStatus;
  seat_allocation: string | null;
  method: PaymentMethod | null;
  order_id: string | null;
  payment_reference: string | null;
  booking_id: string | null;
};

type HoldToRelease = Pick<HoldRow, 'id' | 'event_id' | 'tickets' | 'seat_allocation'>;

export function releasePaymentHold(db: DatabaseSync, hold: HoldToRelease, status: 'expired' | 'cancelled' | 'failed') {
  const changed = db.prepare("UPDATE payment_holds SET status = ? WHERE id = ? AND status = 'held'").run(status, hold.id);
  if (!changed.changes) return;
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(hold.event_id) as EventRow;
  releaseLayout(db, event, { holdId: hold.id }, hold.tickets, hold.seat_allocation);
  db.prepare('UPDATE events SET seats_available = seats_available + ? WHERE id = ?').run(hold.tickets, hold.event_id);
}

function expireHeldStock(db: DatabaseSync, timestamp: string) {
  const due = db.prepare(`
    SELECT id, event_id, tickets, seat_allocation FROM payment_holds WHERE status = 'held' AND expires_at <= ?
  `).all(timestamp) as HoldToRelease[];
  for (const hold of due) releasePaymentHold(db, hold, 'expired');
}

export function refreshPaymentAvailability(db: DatabaseSync, now: () => Date) {
  const due = db.prepare("SELECT 1 FROM payment_holds WHERE status = 'held' AND expires_at <= ? LIMIT 1").get(now().toISOString());
  if (due) writeTransaction(db, () => expireHeldStock(db, now().toISOString()));
}

export function writeInventory<T>(db: DatabaseSync, now: () => Date, update: (current: Date, timestamp: string) => T): T {
  refreshPaymentAvailability(db, now);
  return writeTransaction(db, () => {
    const current = now();
    const timestamp = current.toISOString();
    expireHeldStock(db, timestamp);
    return update(current, timestamp);
  });
}

export function requireNoEventHolds(db: DatabaseSync, eventId: string) {
  if (db.prepare("SELECT 1 FROM payment_holds WHERE event_id = ? AND status = 'held' LIMIT 1").get(eventId)) {
    throw new ApiError(409, 'HOLD_IN_USE', 'Wait for active payment holds to finish before changing this listing.');
  }
}
