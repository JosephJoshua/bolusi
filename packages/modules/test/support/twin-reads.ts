/**
 * What the lists and records of a real store and of the made-up one (Latihan and the previews) show
 * as the same things are done in both. The made-up store is full from the start and the real one is
 * empty, so what is compared is how each read changes: the rows that came, went and moved.
 */
import { storeDayBounds } from '@bolusi/schemas';

import type { DemoRepairRole } from '../../src/repair/demo.js';
import { ROLES, type TwinPort, type TwinStore } from './twin-stores.js';

type Fields = Readonly<Record<string, unknown>>;
export type Module =
  'repair' | 'money' | 'inventory' | 'sales' | 'purchasing' | 'pay' | 'approvals';

/** A read as its screen asks it, by the owner unless said otherwise. */
export interface Watched<W> {
  readonly of: Module;
  readonly query: string;
  /** Null while what it asks about is not made yet. */
  readonly input?: (world: W, said: Said) => Fields | null;
  readonly by?: DemoRepairRole;
  /** The rows to compare, where the read cannot be asked for them: all when left out. */
  readonly rows?: (row: Fields, world: W) => boolean;
}

/** When a screen reads: later than everything recorded. */
export const soon = (store: TwinStore): number => store.now() + 60_000;

/** What each step answered, by the step's name: later steps name records by it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each command has an answer of its own
export type Said = Readonly<Record<string, any>>;
export type Steps<W> = Readonly<Record<string, (world: W, said: Said) => Promise<unknown>>>;

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/;
/** A barcode the shop gives, worked out from the item's own id. */
const SHOP_BARCODE = /^2\d{15}$/;
/** The code of a public link, made up anew each time. */
const LINK_CODE = /^[0-9A-Z]{12}$/;
const KEYS = [
  'id',
  'documentId',
  'ticketId',
  'saleId',
  'ref',
  'itemId',
  'userId',
  'supplierId',
  'customerId',
  'account',
  'categoryId',
  'key',
  'brand',
  'technicianId',
];

const isRow = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every text a command answered with, by where in the answer it stood: ids and numbers. */
function* texts(value: unknown, at: string): Generator<readonly [string, string]> {
  if (typeof value === 'string' && value !== '') yield [value, at];
  else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) yield* texts(inner, `${at}.${key}`);
  }
}

/** Says a store's values so the other store's read the same: records by the step that made them. */
class Teller {
  readonly #names = new Map<string, string>();
  readonly #dayStart: number;

  constructor(store: TwinStore) {
    this.#dayStart = storeDayBounds(store.now()).start;
    for (const role of ROLES) this.learn(store.userOf(role), `<${role}>`);
    this.learn(store.tenantId, '<business>');
    this.learn(store.storeId, '<store>');
    this.learn(store.gudangId, '<gudang>');
    this.learn(store.technicians, '<technicians>');
    // What the world itself names, such as the records both stores begin with.
    this.learn(store, 'world');
  }

  learn(value: unknown, as: string): void {
    for (const [text, at] of texts(value, as)) {
      if (!this.#names.has(text)) this.#names.set(text, at);
    }
  }

  /** Whether a record is none of the steps': only the made-up store has any from the start. */
  isOther(id: string): boolean {
    const told = String(this.tell(id));
    return id.includes('-') && (told === id || told.includes('<id>'));
  }

  tell(value: unknown): unknown {
    if (typeof value === 'string') {
      const known = this.#names.get(value);
      if (known !== undefined) return known;
      if (SHOP_BARCODE.test(value)) return '<barcode>';
      return value.replaceAll(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g, (part) => {
        const name = this.#names.get(part);
        if (name !== undefined) return name;
        return UUID.test(part) ? '<id>' : part;
      });
    }
    if (typeof value === 'number' && value > 1e12) {
      return `day ${String(Math.floor((value - this.#dayStart) / DAY))}`;
    }
    if (Array.isArray(value)) return value.map((one) => this.tell(one));
    if (!isRow(value)) return value;
    // Each store takes photos of its own.
    if ('sha256' in value) return '<photo>';
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, one]) => one !== null && one !== undefined)
        .map(([key, one]) => [key, this.#told(key, one)]),
    );
  }

  /** An id no step answered with is only known to be one: each store has its own. */
  #told(key: string, value: unknown): unknown {
    // Each store makes up its own status links and takes photos of its own.
    if (
      key === 'statusCode' ||
      key === 'mediaSha256' ||
      (key === 'code' && LINK_CODE.test(String(value)))
    )
      return `<${key}>`;
    // The history entries an undo took back, which no step names.
    if (key === 'undoes' && Array.isArray(value)) return value.map(() => '<id>');
    const isId = key === 'id' || key.endsWith('Id');
    return isId && typeof value === 'string' && !this.#names.has(value) ? '<id>' : this.tell(value);
  }
}

/** A row's own key among the rows of each list, or null when they have none. */
function keyOf(...lists: readonly (readonly unknown[])[]): ((row: Fields) => string) | null {
  const key = KEYS.find((one) =>
    lists.every((rows) => {
      const values = rows.map((row) => (isRow(row) ? row[one] : null));
      return values.every((v) => typeof v === 'string') && new Set(values).size === values.length;
    }),
  );
  return key === undefined ? null : (row) => row[key] as string;
}

/** How `after` differs from `before`; undefined when it does not. */
function change(before: unknown, after: unknown, teller: Teller): unknown {
  if (JSON.stringify(before) === JSON.stringify(after)) return undefined;
  if (typeof before === 'number' && typeof after === 'number' && after < 1e12) {
    return `by ${String(after - before)}`;
  }
  if ((before ?? null) === null && (after ?? null) === null) return undefined;
  if (Array.isArray(before) && Array.isArray(after)) {
    const key = keyOf(before, after);
    if (key === null) {
      // One record and no list: what of it changed.
      if (before.length === 1 && after.length === 1) return change(before[0], after[0], teller);
      const had = before.map((one) => JSON.stringify(one));
      const has = after.map((one) => JSON.stringify(one));
      return {
        came: after.filter((_, i) => !had.includes(has[i]!)).map((one) => teller.tell(one)),
        went: before.filter((_, i) => !has.includes(had[i]!)).map((one) => teller.tell(one)),
      };
    }
    const old = new Map((before as Fields[]).map((row) => [key(row), row]));
    const now = new Map((after as Fields[]).map((row) => [key(row), row]));
    const moved = [...now]
      .filter(([id]) => old.has(id) && !teller.isOther(id))
      .map(([id, row]) => [id, change(old.get(id), row, teller)] as const)
      .filter(([, how]) => how !== undefined)
      .map(([id, how]) => [teller.tell(id), how]);
    const came = [...now].filter(([id]) => !old.has(id)).map(([, row]) => teller.tell(row));
    const went = [...old]
      .filter(([id]) => !now.has(id) && !teller.isOther(id))
      .map(([id]) => teller.tell(id));
    // Where the steps' own rows stand among each other.
    const ours = (rows: ReadonlyMap<string, Fields>) =>
      [...rows.keys()].filter((id) => !teller.isOther(id)).map((id) => teller.tell(id));
    const order = ours(now);
    const reordered =
      order.length > 1 && JSON.stringify(order) !== JSON.stringify(ours(old)) ? order : [];
    if (came.length + went.length + moved.length + reordered.length === 0) return undefined;
    return {
      ...(reordered.length > 0 && { order }),
      ...(came.length > 0 && { came }),
      ...(went.length > 0 && { went }),
      ...(moved.length > 0 && { moved }),
    };
  }
  // Another photo: each store takes its own, so only that it was taken again is compared.
  if (isRow(before) && isRow(after) && 'sha256' in after) return { now: teller.tell(after) };
  if (isRow(before) && isRow(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return Object.fromEntries(
      keys
        .map((key) => [key, change(before[key], after[key], teller)] as const)
        .filter(([, how]) => how !== undefined),
    );
  }
  return { now: teller.tell(after) };
}

/** Keys in one order, so two rows that say the same are the same text. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isRow(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted(value[key])]),
  );
}

/** Beside the reads: what each step's command answered. */
export const ANSWERS = 'answers';

/** What a read said after each step that changed it. */
export type Shown = Readonly<Record<string, unknown>>;

/** Does the steps one after another and tells, for each read, how it changed at each step. */
export async function shownBy<W extends TwinStore>(
  world: W,
  steps: Steps<W>,
  watched: Readonly<Record<string, Watched<W>>>,
): Promise<Readonly<Record<string, Shown>>> {
  const teller = new Teller(world);
  const said: Record<string, unknown> = {};
  const shown: Record<string, Record<string, unknown>> = {};
  const readAll = async () => {
    const all: Record<string, unknown> = {};
    for (const [name, { of, query, input, by, rows }] of Object.entries(watched)) {
      const port: TwinPort = world[of](by ?? 'owner');
      const asked = input === undefined ? {} : (input(world, said) ?? null);
      try {
        const read = asked === null ? [] : ((await port.query(query, asked)).rows as unknown[]);
        all[name] = sorted(
          rows === undefined ? read : read.filter((row) => isRow(row) && rows(row, world)),
        );
      } catch (error) {
        throw new Error(`${name}: ${String(error)}`, { cause: error });
      }
    }
    return all;
  };
  let before = await readAll();
  for (const [name, step] of Object.entries(steps)) {
    try {
      said[name] = await step(world, said);
    } catch (error) {
      throw new Error(`${name}: ${String(error)}`, { cause: error });
    }
    teller.learn(said[name], `<${name}>`);
    (shown[ANSWERS] ??= {})[name] = teller.tell(sorted(said[name]));
    const after = await readAll();
    for (const read of Object.keys(watched)) {
      const how = change(before[read], after[read], teller);
      if (how !== undefined) (shown[read] ??= {})[name] = how;
    }
    before = after;
  }
  await world.close();
  return shown;
}

/** The main drawer at Rp 2.000.000, as the real store's starts, so a count says the same in both. */
export async function levelled<W extends TwinStore>(world: W): Promise<W> {
  const money = world.money('owner');
  const over = (await money.query('cashDrawer', {})).rows[0].expected - 2_000_000;
  if (over !== 0) {
    await money.run('moveCash', {
      kind: over > 0 ? 'withdrawal' : 'float',
      amount: Math.abs(over),
      reason: 'Disamakan',
    });
  }
  return world;
}
