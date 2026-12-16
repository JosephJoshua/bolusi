// "Riwayat perubahan" in the visual harnesses (PC demo, phone web gallery): a few days of a busy
// store's log, read relative to `now` and narrowed in memory the way the server narrows it. NODE-SAFE.
import {
  AUDIT_DEFAULT_KINDS,
  zAuditQuery,
  type AuditEntry,
  type AuditPage,
  type AuditQuery,
} from '@bolusi/schemas';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const STORE = { id: '00000000-0000-4000-8000-0000000000c1', name: 'Toko Sorong Kota' };
const STORE_2 = { id: '00000000-0000-4000-8000-0000000000c2', name: 'Toko Jayapura Abepura' };
const PEOPLE = {
  andi: { id: '00000000-0000-4000-8000-0000000000a0', name: 'Andi Pratama' },
  yohanis: { id: '00000000-0000-4000-8000-0000000000a3', name: 'Yohanis Mandowen' },
  maria: { id: '00000000-0000-4000-8000-0000000000a4', name: 'Maria Kogoya' },
  daniel: { id: '00000000-0000-4000-8000-0000000000a5', name: 'Daniel Rumaropen' },
  selfina: { id: '00000000-0000-4000-8000-0000000000a1', name: 'Selfina Ayomi' },
};
const DEVICES = {
  counter: { id: '00000000-0000-4000-8000-0000000000d1', name: 'Komputer Kasir' },
  phone: { id: '00000000-0000-4000-8000-0000000000d2', name: 'HP Kasir Depan' },
  andi: { id: '00000000-0000-4000-8000-0000000000d3', name: 'HP Andi' },
};

type Person = (typeof PEOPLE)[keyof typeof PEOPLE];
type Device = (typeof DEVICES)[keyof typeof DEVICES];

interface Line {
  readonly type: string;
  readonly entityType: string;
  readonly entity?: number;
  readonly ago: number;
  readonly by: Person;
  readonly on?: Device | null;
  readonly store?: typeof STORE | null;
  readonly kind?: AuditEntry['kind'];
  readonly subject?: string | null;
  readonly amount?: number | null;
  readonly part?: AuditEntry['part'];
  readonly note?: string | null;
  readonly changes?: AuditEntry['changes'];
  readonly refusal?: AuditEntry['refusal'];
  readonly lateBy?: number;
  readonly clockOff?: boolean;
}

const TICKET = 1;
const TICKET_2 = 2;
const SELFINA_ENTITY = 3;

const LINES: readonly Line[] = [
  {
    type: 'repair.ticket_opened',
    entityType: 'repair_ticket',
    entity: TICKET,
    ago: 12 * MINUTE,
    by: PEOPLE.yohanis,
    subject: 'K7Q-0031',
  },
  {
    type: 'money.payment_received',
    entityType: 'money_entry',
    entity: 11,
    ago: 11 * MINUTE,
    by: PEOPLE.yohanis,
    subject: 'K7Q-0031',
    amount: 150_000,
  },
  {
    type: 'money.charge_reduced',
    entityType: 'money_entry',
    entity: 12,
    ago: 40 * MINUTE,
    by: PEOPLE.daniel,
    subject: 'K7Q-0028',
    amount: 50_000,
    note: 'Pelanggan langganan, layar ada goresan kecil',
  },
  {
    type: 'inventory.item_taken',
    entityType: 'inventory_item',
    entity: 13,
    ago: 55 * MINUTE,
    by: PEOPLE.maria,
    on: DEVICES.phone,
    subject: 'K7Q-0028',
    part: { name: 'LCD Samsung Galaxy A14 5G (Original copotan)', qty: 1 },
  },
  {
    type: 'repair.ticket_cancelled',
    entityType: 'repair_ticket',
    entity: TICKET_2,
    ago: 2 * HOUR,
    by: PEOPLE.andi,
    on: DEVICES.andi,
    subject: 'K7Q-0025',
    amount: 25_000,
    note: 'Pelanggan batal, sparepart tidak ada',
    changes: [{ field: 'cancelFeeCharged', of: null, before: 50_000, after: 25_000 }],
  },
  {
    type: 'money.cash_moved',
    entityType: 'money_entry',
    entity: 14,
    ago: 3 * HOUR,
    by: PEOPLE.yohanis,
    amount: 75_000,
    note: 'Beli air galon dan lakban',
    refusal: { code: 'RULE_VIOLATED', reason: 'money.refusal.receiptRequired' },
    kind: 'refused',
  },
  {
    type: 'inventory.stock_counted',
    entityType: 'inventory_item',
    entity: 15,
    ago: 4 * HOUR,
    by: PEOPLE.daniel,
    subject: 'Tempered glass iPhone 13',
    part: { name: 'Tempered glass iPhone 13', qty: -3 },
    note: 'Pecah di etalase',
    changes: [{ field: 'stockCount', of: null, before: 12, after: 9 }],
  },
  {
    type: 'sales.prices_set',
    entityType: 'inventory_item',
    entity: 16,
    ago: 4 * HOUR + 20 * MINUTE,
    by: PEOPLE.andi,
    on: DEVICES.andi,
    store: null,
    subject: 'Charger Samsung 25W',
    changes: [
      { field: 'sellPrice', of: 'Umum', before: 120_000, after: 135_000 },
      { field: 'sellPrice', of: 'Grosir', before: 95_000, after: 105_000 },
    ],
  },
  {
    type: 'role_limits.changed',
    entityType: 'role',
    ago: 5 * HOUR,
    by: PEOPLE.andi,
    on: null,
    store: null,
    kind: 'admin',
    subject: 'Manajer',
    changes: [
      { field: 'priceDrop', of: null, before: 50_000, after: 100_000 },
      { field: 'refund', of: null, before: 0, after: 50_000 },
    ],
  },
  {
    type: 'sales.sale_recorded',
    entityType: 'sales_sale',
    entity: 16,
    ago: 20 * HOUR,
    by: PEOPLE.selfina,
    on: DEVICES.phone,
    subject: 'J-0412',
    amount: 85_000,
    lateBy: 9 * HOUR,
  },
  {
    type: 'user.deactivated',
    entityType: 'user',
    entity: SELFINA_ENTITY,
    ago: 26 * HOUR,
    by: PEOPLE.andi,
    on: null,
    store: null,
    kind: 'admin',
    subject: PEOPLE.selfina.name,
    changes: [{ field: 'status', of: null, before: 'active', after: 'deactivated' }],
  },
  {
    type: 'repair.quote_changed',
    entityType: 'repair_ticket',
    entity: TICKET,
    ago: 27 * HOUR,
    by: PEOPLE.maria,
    on: DEVICES.phone,
    subject: 'K7Q-0019',
    amount: 450_000,
    clockOff: true,
  },
  {
    type: 'auth.pin_locked_out',
    entityType: 'user_credential',
    ago: 28 * HOUR,
    by: PEOPLE.selfina,
    on: DEVICES.counter,
    kind: 'access',
    subject: PEOPLE.selfina.name,
  },
  {
    type: 'money.cash_counted',
    entityType: 'money_entry',
    entity: 17,
    ago: 30 * HOUR,
    by: PEOPLE.yohanis,
    amount: 2_315_000,
  },
  {
    type: 'inventory.stock_received',
    entityType: 'inventory_item',
    entity: 18,
    ago: 52 * HOUR,
    by: PEOPLE.daniel,
    part: { name: 'Baterai iPhone 11 (Desay)', qty: 5 },
  },
];

function idOf(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function entriesAt(now: number): readonly AuditEntry[] {
  return LINES.map((line, index): AuditEntry => {
    const at = now - line.ago;
    const kind = line.kind ?? (line.refusal === undefined ? 'work' : 'refused');
    const device = line.on === undefined ? DEVICES.counter : line.on;
    const store = line.store === undefined ? STORE : line.store;
    const server = kind === 'admin' && device === null;
    const receivedAt = server ? null : at + (line.lateBy ?? 2_000);
    return {
      id: idOf(1000 + index),
      kind,
      type: line.type,
      area: kind === 'admin' || kind === 'access' ? 'auth' : line.type.split('.')[0]!,
      at,
      receivedAt,
      late: line.lateBy !== undefined,
      clockOff: line.clockOff === true,
      storeId: store?.id ?? null,
      storeName: store?.name ?? null,
      userId: line.by.id,
      userName: line.by.name,
      deviceId: device?.id ?? null,
      deviceName: device?.name ?? null,
      entityType: line.entityType,
      entityId: line.entity === undefined ? null : idOf(line.entity),
      subject: line.subject ?? null,
      amount: line.amount ?? null,
      part: line.part ?? null,
      note: line.note ?? null,
      changes: line.changes ?? [],
      refusal: line.refusal ?? null,
      location:
        device === DEVICES.phone || device === DEVICES.andi
          ? { lat: -0.8762, lng: 131.2558, accuracyMeters: 18 }
          : null,
      byAssistant: false,
    };
  }).sort((a, b) => b.at - a.at);
}

/** The demo's log; `wait` stands in for the trip to the server. */
export function createDemoAuditLog(
  now: number,
  wait: () => Promise<void> = () => Promise.resolve(),
): (query: AuditQuery) => Promise<AuditPage> {
  const all = entriesAt(now);
  // A record the demo's log does not hold (a demo servisan, item or customer) reads as the demo's
  // own servisan, so its history is never empty in the demo.
  const recordOf = (id: string): string =>
    all.some((entry) => entry.entityId === id) ? id : idOf(TICKET);
  return async (asked) => {
    await wait();
    const raw =
      asked.entityId === undefined ? asked : { ...asked, entityId: recordOf(asked.entityId) };
    const query = zAuditQuery.parse(
      Object.fromEntries(
        Object.entries(raw)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [
            key,
            Array.isArray(value) ? value.join(',') : String(value as string | number),
          ]),
      ),
    );
    const kinds = query.kinds ?? AUDIT_DEFAULT_KINDS;
    const matching = all.filter(
      (entry) =>
        kinds.includes(entry.kind) &&
        (query.storeIds === undefined || query.storeIds.includes(entry.storeId ?? '')) &&
        (query.userIds === undefined || query.userIds.includes(entry.userId ?? '')) &&
        (query.entityId === undefined || entry.entityId === query.entityId) &&
        (query.areas === undefined || query.areas.includes(entry.area)) &&
        (query.from === undefined || entry.at >= query.from) &&
        (query.to === undefined || entry.at < query.to),
    );
    const start =
      query.before === undefined
        ? 0
        : matching.findIndex((entry) => `${entry.at}:${entry.id}` === query.before) + 1;
    const limit = query.limit ?? 50;
    const entries = matching.slice(start, start + limit);
    const last = entries.at(-1);
    return {
      entries,
      next: start + limit < matching.length && last !== undefined ? `${last.at}:${last.id}` : null,
      stores: [STORE_2, STORE].sort((a, b) => a.name.localeCompare(b.name)),
      people: Object.values(PEOPLE).sort((a, b) => a.name.localeCompare(b.name)),
    };
  };
}
