import type { DatabaseSync } from 'node:sqlite';
import { ApiError, invalid } from './errors.ts';
import type { EventRow } from './events.ts';
import { MAX_PRICE } from './input.ts';

const SECTION_ORDER = ['floor', 'front', 'balcony'] as const;
const DEFAULT_PRIORITY = ['floor', 'balcony', 'front'] as const;
export type SectionId = typeof SECTION_ORDER[number];
export type SectionInventory = Record<SectionId, number>;

const SECTIONS: Record<SectionId, { name: string; multiplier: number; description: string }> = {
  floor: { name: 'Standing Floor', multiplier: 100, description: 'General admission on the main floor.' },
  front: { name: 'Front Row', multiplier: 135, description: 'Closest to the stage.' },
  balcony: { name: 'Balcony', multiplier: 115, description: 'Raised seating with a view of the stage.' },
};

function readSections(db: DatabaseSync, event: EventRow): SectionInventory {
  const stored = db.prepare('SELECT floor, front, balcony FROM live_section_inventory WHERE event_id = ?')
    .get(event.id) as SectionInventory | undefined;
  if (stored) return stored;
  const floor = Math.ceil(event.seats_available / 2);
  const front = Math.ceil((event.seats_available - floor) / 2);
  return { floor, front, balcony: event.seats_available - floor - front };
}

function writeSections(db: DatabaseSync, event: EventRow, inventory: SectionInventory) {
  db.prepare(`
    INSERT INTO live_section_inventory (event_id, floor, front, balcony) VALUES (?, ?, ?, ?)
    ON CONFLICT (event_id) DO UPDATE SET floor = excluded.floor, front = excluded.front, balcony = excluded.balcony
  `).run(event.id, inventory.floor, inventory.front, inventory.balcony);
}

function sectionPrice(event: EventRow, id: SectionId) {
  return Math.min(MAX_PRICE * 100, Math.round(event.ticket_price_cents * SECTIONS[id].multiplier / 100));
}

export function liveSections(db: DatabaseSync, event: EventRow) {
  const inventory = readSections(db, event);
  return SECTION_ORDER.map((id) => ({
    id,
    name: SECTIONS[id].name,
    description: SECTIONS[id].description,
    seatsAvailable: inventory[id],
    ticketPrice: sectionPrice(event, id) / 100,
  }));
}

function takeSections(inventory: SectionInventory, tickets: number, priority: readonly SectionId[]) {
  const taken: SectionInventory = { floor: 0, front: 0, balcony: 0 };
  let remaining = tickets;
  for (const id of priority) {
    taken[id] = Math.min(inventory[id], remaining);
    inventory[id] -= taken[id];
    remaining -= taken[id];
  }
  return taken;
}

export function reserveFromSections(db: DatabaseSync, event: EventRow, tickets: number, requestedSection: unknown) {
  const inventory = readSections(db, event);
  if (requestedSection === undefined) {
    const allocation = takeSections(inventory, tickets, DEFAULT_PRIORITY);
    writeSections(db, event, inventory);
    return { allocation, priceCents: event.ticket_price_cents };
  }
  const id = SECTION_ORDER.find((section) => section === requestedSection);
  if (!id) invalid('Choose a valid venue section.');
  if (inventory[id] < tickets) throw new ApiError(409, 'SECTION_UNAVAILABLE', 'This section no longer has enough tickets.');
  const allocation = takeSections(inventory, tickets, [id]);
  writeSections(db, event, inventory);
  return {
    allocation,
    priceCents: sectionPrice(event, id),
    selection: { kind: 'live' as const, sectionId: id, sectionName: SECTIONS[id].name },
  };
}

export function releaseSections(db: DatabaseSync, event: EventRow, tickets: number, allocation?: SectionInventory) {
  const inventory = readSections(db, event);
  if (allocation) {
    for (const id of SECTION_ORDER) inventory[id] += allocation[id];
  } else {
    inventory.floor += tickets;
  }
  writeSections(db, event, inventory);
}

export function resizeSections(db: DatabaseSync, event: EventRow, difference: number) {
  if (difference > 0) {
    // New events split their initial capacity on first use. Later increases preserve existing section allocations.
    releaseSections(db, event, difference);
  } else if (difference < 0) {
    const inventory = readSections(db, event);
    takeSections(inventory, -difference, DEFAULT_PRIORITY);
    writeSections(db, event, inventory);
  }
}
