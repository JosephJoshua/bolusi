// A supplier order drafted in Tanya AI (docs/ai.md, "Drafted work"): the model names the supplier
// from the business's list and each part in the person's words; the server finds each part in the
// business's own parts list. Only a part one name clearly points to is filled in; any other is
// named back for the person to add on Belanja, where the order is checked and placed.
import { AI_ORDER_DRAFT_MAX_LINES, type SupplierOrderDraft } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

import { wordsIn } from './catalog.js';

const MAX_QTY = 10_000;
/** Parts read per name: more than this many matches is not one part. */
const CANDIDATES = 5;

/** The parts of the list a name may mean, best first: the name itself, else the fewest letters. */
async function partsNamed(
  db: TenantDb,
  words: string,
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  if (words.trim() === '') return [];
  return (
    db
      .selectFrom('inventoryItems')
      .select(['id', 'name'])
      .where('archived', '=', 0)
      // Jasa has no stock to order or to send.
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('inventoryCategories as c')
              .select('c.id')
              .whereRef('c.id', '=', 'inventoryItems.categoryId')
              .where('c.service', '=', 1),
          ),
        ),
      )
      .where(wordsIn(sql.ref('name'), words))
      .orderBy(sql`lower(name) = lower(${words.trim()})`, 'desc')
      .orderBy(sql`length(name)`)
      .orderBy('name')
      .limit(CANDIDATES)
      .execute()
  );
}

export interface AskedPart {
  readonly part: string;
  readonly qty: number;
}

/**
 * The parts of the business's list the person's words name. A name that matches no part, or several
 * equally, is left unmatched; `readings`: the names the last such one may mean.
 */
export async function partsAsked(
  db: TenantDb,
  asked: readonly AskedPart[],
): Promise<{
  readonly lines: { itemId: string; name: string; qty: number }[];
  readonly unmatched: string[];
  readonly readings: readonly string[];
}> {
  const lines: { itemId: string; name: string; qty: number }[] = [];
  const unmatched: string[] = [];
  let readings: readonly string[] = [];
  for (const line of asked.slice(0, AI_ORDER_DRAFT_MAX_LINES)) {
    const said = line.part.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (said === '') continue;
    const qty = Math.min(MAX_QTY, Math.max(1, Math.round(line.qty)));
    const found = await partsNamed(db, said);
    const exact = found.find((part) => part.name.toLowerCase() === said.toLowerCase());
    const part = exact ?? (found.length === 1 ? found[0] : undefined);
    if (part === undefined) {
      unmatched.push(`${String(qty)} × ${said}`);
      if (found.length > 1) readings = found.map((one) => one.name);
      continue;
    }
    // The same part named twice is one line.
    const at = lines.findIndex((one) => one.itemId === part.id);
    if (at >= 0) lines[at] = { ...lines[at]!, qty: Math.min(MAX_QTY, lines[at]!.qty + qty) };
    else lines.push({ itemId: part.id, name: part.name, qty });
  }
  return { lines, unmatched, readings };
}

/**
 * The order as the Belanja form takes it; null when it names no part. `readings`: when the one part
 * asked for is several in the list, their names.
 */
export async function draftedOrder(
  db: TenantDb,
  asked: { readonly supplierId?: string | undefined; readonly lines: readonly AskedPart[] },
  suppliers: readonly { readonly id: string; readonly name: string }[],
): Promise<{ readonly draft: SupplierOrderDraft; readonly readings: readonly string[] } | null> {
  const supplier = suppliers.find((one) => one.id === asked.supplierId) ?? null;
  const { lines, unmatched, readings } = await partsAsked(db, asked.lines);
  if (lines.length === 0 && unmatched.length === 0) return null;
  return {
    draft: {
      kind: 'purchasing.order',
      supplierId: supplier?.id ?? null,
      supplierName: supplier?.name ?? null,
      lines,
      unmatched,
    },
    readings: lines.length === 0 && unmatched.length === 1 ? readings : [],
  };
}

/** The business's suppliers still in use, to name in the prompt. */
export async function activeSuppliers(
  db: TenantDb,
): Promise<{ readonly id: string; readonly name: string }[]> {
  return db
    .selectFrom('purchasingSuppliers')
    .select(['id', 'name'])
    .where('archived', '=', 0)
    .orderBy('name')
    .execute();
}
