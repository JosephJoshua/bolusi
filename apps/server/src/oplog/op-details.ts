// What a change is about, in words an owner reads: read from each op's own payload the way every
// module writes it, and from the records it names. Perlu dicek's held work and "Riwayat perubahan"
// both show changes this way.
import type { DB, TenantDb } from '@bolusi/db-server';

/** An op as these readers need it: its record and its payload. */
export interface OpForDetails {
  readonly id: string;
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface OpDetails {
  /** The servisan number, the item, the customer, the person: the record in words. */
  readonly subject: string | null;
  readonly part: { readonly name: string; readonly qty: number } | null;
  /** Rupiah, as recorded. */
  readonly amount: number | null;
  /** What tells two changes of one type apart, such as kasbon paid back or forgiven (`variantOf`). */
  readonly variant: string | null;
  /** The op's own kind word where it has one, such as a cash move's `expense` or `float`. */
  readonly kind: string | null;
  /** The reason or note the person wrote. */
  readonly note: string | null;
}

/** The payload of a stored op (the whole op, as JSON text or parsed). */
export function payloadOfOp(op: unknown): Record<string, unknown> {
  const parsed: unknown = typeof op === 'string' ? JSON.parse(op) : op;
  return asRecord(
    parsed !== null && typeof parsed === 'object'
      ? (parsed as { readonly payload?: unknown }).payload
      : undefined,
  );
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function labelIn(value: unknown): string | null {
  const label = asRecord(value)['label'];
  return typeof label === 'string' ? label : null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, 500);
}

type NameTable = {
  [T in keyof DB]: { readonly table: T; readonly label: keyof DB[T] & string };
}[keyof DB];

/** Where each kind of record keeps the words that name it. */
const RECORD_NAMES: Readonly<Record<string, NameTable>> = {
  repair_ticket: { table: 'repairTickets', label: 'ticketNumber' },
  repair_customer: { table: 'repairCustomers', label: 'name' },
  repair_booking: { table: 'repairBookings', label: 'customerName' },
  sales_customer: { table: 'repairCustomers', label: 'name' },
  inventory_item: { table: 'inventoryItems', label: 'name' },
  inventory_minimum: { table: 'inventoryItems', label: 'name' },
  sales_prices: { table: 'inventoryItems', label: 'name' },
  sales_price_rule: { table: 'inventoryCategories', label: 'name' },
  sales_sale: { table: 'salesSales', label: 'saleNumber' },
  purchasing_supplier: { table: 'purchasingSuppliers', label: 'name' },
  purchasing_bill: { table: 'purchasingBills', label: 'billNumber' },
  purchasing_order: { table: 'purchasingOrders', label: 'orderNumber' },
  user: { table: 'users', label: 'name' },
  pay_employee: { table: 'users', label: 'name' },
  pay_kasbon: { table: 'users', label: 'name' },
  approval_pin: { table: 'users', label: 'name' },
  pin_verifier: { table: 'users', label: 'name' },
  user_credential: { table: 'users', label: 'name' },
  pay_schedule: { table: 'users', label: 'name' },
  held_work: { table: 'users', label: 'name' },
  device_request: { table: 'deviceRequests', label: 'deviceName' },
  role: { table: 'roles', label: 'name' },
  device: { table: 'devices', label: 'name' },
  store: { table: 'stores', label: 'name' },
  inventory_category: { table: 'inventoryCategories', label: 'name' },
  inventory_transfer: { table: 'inventoryTransfers', label: 'transferNumber' },
  inventory_opname: { table: 'inventoryOpnames', label: 'opnameNumber' },
  purchasing_return: { table: 'purchasingReturns', label: 'returnNumber' },
  sales_quote: { table: 'salesQuotes', label: 'quoteNumber' },
  money_account: { table: 'moneyAccounts', label: 'name' },
  money_recurring_cost: { table: 'moneyRecurringCosts', label: 'name' },
  sales_price_categories: { table: 'salesPriceCategories', label: 'name' },
};

/** Each named record's words, keyed `entityType:id`, one read per kind of record. */
export async function recordNames(
  db: TenantDb,
  records: Iterable<{ readonly entityType: string; readonly entityId: string | null }>,
): Promise<ReadonlyMap<string, string>> {
  const idsByTable = new Map<NameTable, Set<string>>();
  for (const record of records) {
    const names = RECORD_NAMES[record.entityType];
    if (names === undefined || record.entityId === null) continue;
    idsByTable.set(names, (idsByTable.get(names) ?? new Set()).add(record.entityId));
  }
  const out = new Map<string, string>();
  const byTable = new Map<string, Map<string, string>>();
  for (const [names, ids] of idsByTable) {
    const read = byTable.get(names.table) ?? new Map<string, string>();
    byTable.set(names.table, read);
    // The tables share an `id` key; their names column is checked by RECORD_NAMES' type.
    const rows = (await db
      .selectFrom(names.table as 'users')
      .select(['id', `${names.label} as name` as 'name'])
      .where('id', 'in', [...ids])
      .execute()) as unknown as readonly { readonly id: string; readonly name: string | null }[];
    for (const row of rows) if (row.name !== null) read.set(row.id, row.name);
  }
  for (const [entityType, names] of Object.entries(RECORD_NAMES)) {
    for (const [id, name] of byTable.get(names.table) ?? []) out.set(`${entityType}:${id}`, name);
  }
  return out;
}

/** What records of any kind but a customer's are called, by their ids alone. */
export async function namesOfIds(
  db: TenantDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const kinds = Object.keys(RECORD_NAMES).filter((kind) => !/customer|booking/.test(kind));
  const names = await recordNames(
    db,
    kinds.flatMap((entityType) => ids.map((entityId) => ({ entityType, entityId }))),
  );
  return new Map([...names].map(([key, name]) => [key.slice(key.indexOf(':') + 1), name]));
}

/** The pay records money or a cancel names by id only, each kept for one person. */
export const PAY_RECORDS = [
  'payAdvances',
  'payRepayments',
  'payPayouts',
  'payExtras',
  'payAdjustments',
  'payLeaves',
  'payClockCorrections',
] as const satisfies readonly (keyof DB)[];

/** The person a pay change is for, by op id: said in its payload, or by the record it names. */
async function payPeople(
  db: TenantDb,
  ops: readonly OpForDetails[],
): Promise<ReadonlyMap<string, string>> {
  const userOf = new Map<string, string>();
  const byRecord = new Map<string, string[]>();
  for (const op of ops) {
    if (typeof op.payload['userId'] === 'string') userOf.set(op.id, op.payload['userId']);
    else if (
      op.entityId !== null &&
      (op.type.startsWith('pay.') || /^money\.(kasbon|salary)_/.test(op.type))
    ) {
      byRecord.set(op.entityId, [...(byRecord.get(op.entityId) ?? []), op.id]);
    }
  }
  if (byRecord.size > 0) {
    for (const table of PAY_RECORDS) {
      const rows = await db
        .selectFrom(table as 'payAdvances')
        .select(['id', 'userId'])
        .where('id', 'in', [...byRecord.keys()])
        .execute();
      for (const row of rows)
        for (const id of byRecord.get(row.id) ?? []) userOf.set(id, row.userId);
    }
  }
  const names = await recordNames(
    db,
    [...new Set(userOf.values())].map((entityId) => ({ entityType: 'user', entityId })),
  );
  const out = new Map<string, string>();
  for (const [opId, userId] of userOf) {
    const name = names.get(`user:${userId}`);
    if (name !== undefined) out.set(opId, name);
  }
  return out;
}

/** Rupiah a change moved: a month's pay says what was handed over as `paid`. */
function amountOf(payload: Readonly<Record<string, unknown>>): number | null {
  const amount = payload['amount'] ?? payload['paid'];
  return Number.isInteger(amount) ? (amount as number) : null;
}

/** Kasbon taken off without cash: held back from a month's pay, or forgiven by an owner. */
const KASBON_VARIANT: Readonly<Record<string, string>> = {
  salary: 'fromPay',
  salaries: 'fromPay',
  written_off: 'forgiven',
  expense: 'forgiven',
};

function variantOf({ type, payload }: OpForDetails): string | null {
  if (type === 'pay.advance_settled' || type === 'money.kasbon_settled') {
    const how = payload['via'] ?? payload['account'];
    return typeof how === 'string' ? (KASBON_VARIANT[how] ?? null) : null;
  }
  if (type === 'pay.extra_recorded' || type === 'pay.leave_recorded') {
    return typeof payload['kind'] === 'string' ? payload['kind'] : null;
  }
  return null;
}

/**
 * What each change is about: the label a money or stock line carries (a servisan number), the
 * record's own name, the part and how many, the amount, and the reason or note.
 */
export async function opDetails(
  db: TenantDb,
  ops: readonly OpForDetails[],
): Promise<ReadonlyMap<string, OpDetails>> {
  const names = new Map(await recordNames(db, ops));
  const people = await payPeople(db, ops);
  // A servisan opened in the same batch may not be applied yet (held work): its number is in the
  // op that opened it.
  for (const op of ops) {
    const number = op.payload['ticketNumber'];
    if (op.entityType === 'repair_ticket' && op.entityId !== null && typeof number === 'string') {
      names.set(`repair_ticket:${op.entityId}`, number);
    }
  }
  const itemIds = [
    ...new Set(
      ops.flatMap((op) => (typeof op.payload['itemId'] === 'string' ? [op.payload['itemId']] : [])),
    ),
  ];
  const itemNames = new Map(
    itemIds.length === 0
      ? []
      : (
          await db
            .selectFrom('inventoryItems')
            .select(['id', 'name'])
            .where('id', 'in', itemIds)
            .execute()
        ).map((item) => [item.id, item.name] as const),
  );
  const out = new Map<string, OpDetails>();
  for (const op of ops) {
    const { payload } = op;
    const itemName =
      typeof payload['itemId'] === 'string' ? itemNames.get(payload['itemId']) : undefined;
    const qty = payload['qty'];
    out.set(op.id, {
      subject:
        labelIn(payload['document']) ??
        labelIn(payload['use']) ??
        text(payload['saleNumber']) ??
        (op.entityId === null ? null : (names.get(`${op.entityType}:${op.entityId}`) ?? null)) ??
        text(payload['name']) ??
        // A stock movement is about its item: a count names the part it counted.
        itemName ??
        people.get(op.id) ??
        null,
      part:
        itemName !== undefined && Number.isInteger(qty)
          ? { name: itemName, qty: qty as number }
          : null,
      amount: amountOf(payload),
      variant: variantOf(op),
      kind: typeof payload['kind'] === 'string' ? payload['kind'] : null,
      note: text(payload['reason']) ?? text(payload['note']),
    });
  }
  return out;
}
