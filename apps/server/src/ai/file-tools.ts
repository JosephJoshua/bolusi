// What Tanya AI can do with a file sent to it (docs/ai.md, "Files in a question"): read on in a long
// one, and hold its prices against the business's own. Offered only in a conversation with a file.
import type { TenantDb } from '@bolusi/db-server';
import { formatNumber } from '@bolusi/i18n';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { notaWord } from '@bolusi/modules/purchasing';
import { loadPrices, SALES_PERMISSION, sellPrice } from '@bolusi/modules/sales';
import { ASK_RECORDS_MAX } from '@bolusi/schemas';
import { sql } from 'kysely';
import { z } from 'zod';

import type { FileRow } from '../files/content.js';
import { serverWords } from '../words.js';
import { partName, rowText, type FileAsked } from './ask-files.js';
import { figure, type EntryOf } from './entry-kit.js';
import { goodsMatcher, rupiahIn, type GoodsMatch } from './price-match.js';
import {
  at,
  listed,
  says,
  storeIds,
  storesFor,
  tool,
  ToolRefusal,
  type ToolOutcome,
  type ToolRun,
} from './tool-kit.js';

const ROWS_READ = 60;
const CHARS_READ = 8_000;
/** The most rows of a file compared in one go: matching them holds up nobody else for long. */
const COMPARED_MAX = 3_000;
/** Rows matched before others get their turn. */
const MATCHED_AT_ONCE = 40;
/** Rows named back when they are none of the business's goods. */
const UNKNOWN_TOLD = 10;
const NAME_MAX = 120;

const FILE = z.string().describe('the file by its F-name');
const PART = z.number().int().optional().describe('only this part (sheet or page) of it, from 1');

function fileOf({ files }: ToolRun, ref: string): FileAsked {
  const asked = ref.trim().toLowerCase();
  const file = files.find((one) => one.ref.toLowerCase() === asked);
  if (file !== undefined) return file;
  throw new ToolRefusal(
    files.length === 0
      ? 'No file was sent in this conversation, or it is too long ago: they can send it again.'
      : `There is no such file; there are ${files.map((one) => one.ref).join(', ')}.`,
  );
}

/** The rows of one part, or of all, each with its part. */
function rowsOf(file: FileAsked, part: number | undefined): { part: number; row: FileRow }[] {
  const { parts } = file.content;
  if (part !== undefined && parts[part - 1] === undefined) {
    throw new ToolRefusal(`${file.ref} has parts 1 to ${String(parts.length)}.`);
  }
  return parts.flatMap(({ rows }, i) =>
    part === undefined || part === i + 1 ? rows.map((row) => ({ part: i, row })) : [],
  );
}

/**
 * What each of these goods was last bought for in any of the stores: a piece's price on the nota of the
 * last delivery that stands, as a price list says it, without the nota's ongkir and discount. Where no
 * nota says it, the cost typed when it came in or was first counted. Goods from another store, and
 * those a supplier sent back or replaced, came at an average and were not bought.
 */
async function lastBought(
  db: TenantDb,
  stores: readonly string[],
  items: readonly string[],
): Promise<Map<string, OwnPrice>> {
  if (items.length === 0) return new Map();
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .innerJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .distinctOn('m.itemId')
    .select([
      'm.itemId',
      'm.storeId',
      'm.at',
      sql<string>`coalesce((
        SELECT round(l.unit_price::numeric / l.pack_size)
        FROM purchasing_receipts AS d
        JOIN purchasing_bills AS b ON b.order_id = d.order_id AND b.voided_at IS NULL
        JOIN purchasing_bill_lines AS l ON l.bill_id = b.id AND l.item_id = m.item_id
        WHERE m.use_kind = 'purchase_receipt' AND d.id = m.use_id AND l.unit_price > 0
        ORDER BY b.billed_on DESC, b.id DESC, l.position
        LIMIT 1
      ), c.unit_cost)`.as('rp'),
    ])
    .where(
      sql<boolean>`(m.kind = 'counted' OR (m.kind = 'received' AND coalesce(m.use_kind, 'purchase_receipt') = 'purchase_receipt'))`,
    )
    .where('c.unitCost', '>', '0')
    .where('m.storeId', 'in', [...stores])
    .where('m.itemId', 'in', [...items])
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('inventoryMovements as r')
            .select('r.id')
            .whereRef('r.itemId', '=', 'm.itemId')
            .whereRef('r.storeId', '=', 'm.storeId')
            .whereRef('r.useId', '=', 'm.useId')
            .where('r.kind', '=', 'reversed'),
        ),
      ),
    )
    .orderBy('m.itemId')
    .orderBy('m.at', 'desc')
    .orderBy('m.id', 'desc')
    .execute();
  return new Map(
    rows.map((row) => [
      row.itemId,
      { rp: Number(row.rp), storeId: row.storeId, at: Number(row.at) },
    ]),
  );
}

interface OwnPrice {
  readonly rp: number;
  readonly storeId: string;
  readonly at: number | null;
}

/** What each of these goods sells for to everyone (Umum, whose id is the business's) at the person's store. */
async function soldFor(
  { db, person }: ToolRun,
  items: readonly string[],
): Promise<Map<string, OwnPrice>> {
  const { tenantId, storeId } = person;
  const prices = await loadPrices(db as never, { tenantId, storeId }, items);
  return new Map(
    items.flatMap((id) => {
      const rp = sellPrice(prices, id, tenantId, tenantId);
      return rp === null ? [] : [[id, { rp, storeId, at: null }] as const];
    }),
  );
}

interface Compared {
  readonly row: FileRow;
  readonly part: number;
  readonly name: string;
  readonly fileRp: number;
  readonly match: GoodsMatch | null;
  /** Whether the price surely stands in the price column: a printed line can lose its columns. */
  readonly placed: boolean;
}

/** Whether both the item and its price in the file are beyond doubt. */
const isSure = ({ match, placed }: Pick<Compared, 'placed'> & { match: GoodsMatch }): boolean =>
  match.sure && placed;

/** "Naik 8,3%" against what was paid last. */
function changeText(change: number): string {
  if (change === 0) return 'Harga sama';
  const percent = Math.abs(change) * 100;
  const said = percent < 0.05 ? '<0,1' : formatNumber(Math.round(percent * 10) / 10);
  return `${change > 0 ? 'Naik' : 'Turun'} ${said}%`;
}

export const FILE_TOOLS = {
  read_file: tool({
    description: `Read more rows of a file they sent: those holding some words, or on from a row. At most ${String(ROWS_READ)} rows at a time. This answers what the file itself says of something, such as its price there, also when it is none of our goods.`,
    args: z.object({
      file: FILE,
      part: PART,
      words: z.string().optional().describe('only rows holding every one of these words'),
      fromRow: z.number().int().optional().describe('only from this row number on'),
    }),
    private: true,
    look: () => ({ kind: 'file' }),

    async run(args, on): Promise<ToolOutcome> {
      const file = fileOf(on, args.file);
      const wanted = (args.words ?? '').trim();
      const holding = rowsOf(file, args.part).filter(
        ({ row }) =>
          row.at >= (args.fromRow ?? 0) &&
          (says(row.cells.join(' '), wanted) ||
            says(row.cells.join('').replace(/\s/g, ''), wanted)),
      );
      const told: string[] = [];
      let used = 0;
      let part = -1;
      for (const one of holding.slice(0, ROWS_READ)) {
        const heading = one.part === part ? '' : `[${partName(file, one.part)}]\n`;
        const line = `${heading}${rowText(one.row)}`;
        used += line.length;
        if (used > CHARS_READ && told.length > 0) break;
        part = one.part;
        told.push(line.slice(0, CHARS_READ));
      }
      return {
        result: {
          file: file.ref,
          found: holding.length,
          listed: told.length,
          rows: told.join('\n'),
          ...(holding.length === 0 && wanted !== ''
            ? { hint: 'Try fewer or other words before saying it is not in the file.' }
            : {}),
        },
      };
    },
  }),

  compare_prices: tool({
    description: `Hold the prices in a file they sent (a supplier's price list) against the business's own: every row is matched to our goods and compared here, never by you. against "bought" = what we last paid for it, to see what went up or down; "sold" = what we sell it for. Columns are counted from 1 as the rows show them ("7: a | b | c" has a in column 1). The result counts all rows and lists the largest differences first; rowsLeftOut are rows with a name but no price that could be read (headings are among them): name the goods among them when they ask about all. compared shows how the first rows were read, so call again with other columns if a name or price looks wrong.`,
    args: z.object({
      file: FILE,
      part: PART,
      nameColumns: z
        .array(z.number().int().min(1))
        .min(1)
        .max(6)
        .describe('the columns that together say what it is: type, brand, model, quality'),
      priceColumn: z.number().int().min(1),
      inThousands: z
        .boolean()
        .optional()
        .describe('true when the prices leave out the last three zeros (185 for 185.000)'),
      against: z.enum(['bought', 'sold']),
      only: z
        .enum(['higher', 'lower', 'unknown'])
        .optional()
        .describe('list only rows priced higher or lower than ours, or those we do not have'),
      words: z.string().optional().describe('only rows whose name holds every one of these words'),
      storeIds,
    }),
    private: true,
    look: () => ({ kind: 'file' }),
    async run(args, on): Promise<ToolOutcome> {
      serverWords();
      const file = fileOf(on, args.file);
      const permission =
        args.against === 'bought' ? INVENTORY_PERMISSION.readCost : SALES_PERMISSION.read;
      const stores = await storesFor(
        on,
        permission,
        args.against === 'bought' ? args.storeIds : [on.person.storeId],
      );
      const inventory = await storesFor(on, INVENTORY_PERMISSION.read, undefined);

      // Rows whose price is no price: told, so none goes missing in silence.
      const unread: [string, string][] = [];
      const priced = rowsOf(file, args.part).flatMap(({ part, row }) => {
        const name = args.nameColumns
          .map((column) => row.cells[column - 1]?.trim() ?? '')
          .filter((cell) => cell !== '')
          .join(' ')
          .slice(0, NAME_MAX);
        if (name === '' || !says(name, args.words)) return [];
        const price = priceIn(file, row, args.priceColumn, args.inThousands === true);
        if (price === null) {
          unread.push([name, row.cells[args.priceColumn - 1]?.trim() ?? '']);
          return [];
        }
        return [{ part, row, name, ...price }];
      });
      if (priced.length === 0) {
        throw new ToolRefusal(
          'No row has a name and a price in those columns. Look at the rows again and count the columns from 1.',
        );
      }
      const taken = priced.slice(0, COMPARED_MAX);
      const { names, compared } = await matched(on, taken);
      const items = [
        ...new Set(compared.flatMap(({ match }) => (match === null ? [] : [match.id]))),
      ];
      const ours =
        args.against === 'bought'
          ? await lastBought(on.db, stores, items)
          : await soldFor(on, items);

      const beside = compared.flatMap((one) => {
        const own = one.match === null ? undefined : ours.get(one.match.id);
        if (one.match === null || own === undefined) return [];
        return [{ ...one, match: one.match, own, change: (one.fileRp - own.rp) / own.rp }];
      });
      const sure = beside.filter(isSure);
      const unknown = compared.filter(({ match }) => match === null);
      const wanted = beside
        .filter(
          ({ change }) =>
            args.only === undefined || (args.only === 'higher' ? change > 0 : change < 0),
        )
        // What is surely the same thing first, the largest difference first.
        .sort(
          (a, b) =>
            Number(isSure(b)) - Number(isSure(a)) || Math.abs(b.change) - Math.abs(a.change),
        );
      const shown = args.only === 'unknown' ? [] : wanted;
      const listing = shown.slice(0, ASK_RECORDS_MAX);
      const rows = listing.map((one): EntryOf & { storeName: string } => {
        const title = names.get(one.match.id) ?? '';
        const up = one.change > 0;
        const over = one.fileRp - one.own.rp;
        const status =
          args.against === 'bought'
            ? {
                text: changeText(one.change),
                alert: up,
                ...(one.change === 0 ? {} : { trend: up ? ('up' as const) : ('down' as const) }),
              }
            : over >= 0
              ? { text: 'Tidak ada untung', alert: true }
              : { text: `Untung ${changeText(over / one.fileRp).split(' ')[1]!}`, alert: false };
        return {
          id: `${file.id}-${String(one.part)}-${String(one.row.at)}`,
          storeId: one.own.storeId,
          storeName: on.person.stores.find(({ id }) => id === one.own.storeId)?.name ?? '',
          title,
          at: one.own.at,
          value: null,
          // Of what may be another item nothing is told as good or bad.
          status: !one.match.sure
            ? { ...status, text: `${status.text}, jika barangnya sama`, alert: false }
            : status.alert || one.change === 0
              ? status
              : { ...status, good: true },
          facts: [
            // Said only where the file words it otherwise.
            ...(notaWord(one.name) === notaWord(title) ? [] : [`Di dokumen: ${one.name}`]),
            ...(one.placed ? [] : ['Harga perlu dicek di dokumen']),
          ],
          figures: [
            figure(args.against === 'bought' ? 'Harga beli terakhir' : 'Harga jual', one.own.rp),
            figure('Harga di dokumen', one.fileRp),
          ],
        };
      });
      const told = {
        file: file.ref,
        rowsWithAPrice: priced.length,
        ...(unread.length === 0
          ? {}
          : { rowsLeftOut: unread.length, leftOutFirst: unread.slice(0, UNKNOWN_TOLD) }),
        ...(taken.length < priced.length ? { onlyTheFirst: taken.length } : {}),
        surelyOurs: {
          higher: sure.filter(({ change }) => change > 0).length,
          lower: sure.filter(({ change }) => change < 0).length,
          same: sure.filter(({ change }) => change === 0).length,
        },
        maybeOurs: beside.length - sure.length,
        oursWithoutAPrice: compared.length - unknown.length - beside.length,
        notOurs: unknown.length,
        ...(unknown.length === 0
          ? {}
          : {
              notOursFirst: unknown
                .slice(0, args.only === 'unknown' ? ROWS_READ : UNKNOWN_TOLD)
                .map(({ name, fileRp }) => [name, fileRp]),
            }),
        compared: compared
          .slice(0, 2)
          .map(({ row, name, fileRp }) => ({ row: row.at, name, fileRp })),
      };
      return {
        result: listed(
          listing.map(({ name, fileRp, own, match, placed }, i) => ({
            ours: rows[i]!.title,
            inFile: name,
            fileRp,
            [args.against === 'bought' ? 'lastBoughtRp' : 'soldForRp']: own.rp,
            differenceRp: Math.abs(fileRp - own.rp),
            status: rows[i]!.status?.text,
            ...(own.at === null ? {} : { boughtOn: at(own.at), boughtAt: rows[i]!.storeName }),
            ...(match.sure ? {} : { maybeAnotherItem: true }),
            ...(placed ? {} : { priceMayBeOfAnotherColumn: true }),
          })),
          shown.length,
          told,
        ),
        ...(rows.length === 0
          ? {}
          : {
              source: {
                kind: 'filePrices' as const,
                about: file.name,
                found: shown.length,
                rows: rows.map((one) => ({
                  customerName: null,
                  at: null,
                  value: null,
                  status: null,
                  facts: [],
                  lines: [],
                  figures: [],
                  record: null,
                  ...one,
                })),
              },
            }),
        reads: [
          { permission, storeIds: stores },
          { permission: INVENTORY_PERMISSION.read, storeIds: inventory },
        ],
      };
    },
  }),
};

/** The price of a row. A printed line with too few cells has its last amount taken, as a doubtful one. */
function priceIn(
  file: FileAsked,
  row: FileRow,
  column: number,
  inThousands: boolean,
): Pick<Compared, 'fileRp' | 'placed'> | null {
  const cell = row.cells[column - 1];
  const said = rupiahIn(cell ?? '', inThousands);
  if (said !== null) return { fileRp: said, placed: row.loose !== true };
  if (cell !== undefined || file.kind !== 'pdf') return null;
  for (const cell of [...row.cells].reverse()) {
    const other = rupiahIn(cell, inThousands);
    if (other !== null && other >= 1_000) return { fileRp: other, placed: false };
  }
  return null;
}

/** Each row with the one of our goods it is: by a supplier's own words for it, else by its name. */
async function matched(
  { db }: ToolRun,
  rows: readonly Omit<Compared, 'match'>[],
): Promise<{ readonly names: ReadonlyMap<string, string>; readonly compared: Compared[] }> {
  const goods = await db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'code', 'barcode'])
    .where('archived', '=', 0)
    .orderBy('id')
    .execute();
  const names = new Map(goods.map((one) => [one.id, one.name]));
  // The words kept from receiving a nota; those that mean two things to two suppliers settle nothing.
  const kept = new Map<string, string | null>();
  for (const { word, itemId } of await db
    .selectFrom('purchasingSupplierWords')
    .select(['word', 'itemId'])
    .execute()) {
    kept.set(word, kept.has(word) && kept.get(word) !== itemId ? null : itemId);
  }
  const match = goodsMatcher(
    goods.map(({ id, name, code, barcode }) => ({
      id,
      name,
      codes: [code, barcode].filter((one): one is string => one !== null && one !== ''),
    })),
  );
  const compared: Compared[] = [];
  for (const [i, row] of rows.entries()) {
    if (i % MATCHED_AT_ONCE === 0) await new Promise((resolve) => setImmediate(resolve));
    const word = kept.get(notaWord(row.name));
    compared.push({
      ...row,
      match: word != null && names.has(word) ? { id: word, sure: true } : match(row.name),
    });
  }
  return { names, compared };
}
