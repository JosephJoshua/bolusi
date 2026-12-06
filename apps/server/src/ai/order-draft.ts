// A supplier order drafted in Tanya AI (docs/ai.md, "Drafted work"): the model names the supplier
// from the business's list and each part in the person's words; the server finds each part in the
// business's own parts list. Only a part one name clearly points to is filled in; any other is
// named back for the person to add on Belanja, where the order is checked and placed.
import { AI_ORDER_DRAFT_MAX_LINES, type SupplierOrderDraft } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

import type { AskPlan } from './ask.js';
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
  return db
    .selectFrom('inventoryItems')
    .select(['id', 'name'])
    .where('archived', '=', 0)
    .where(wordsIn(sql.ref('name'), words))
    .orderBy(sql`lower(name) = lower(${words.trim()})`, 'desc')
    .orderBy(sql`length(name)`)
    .orderBy('name')
    .limit(CANDIDATES)
    .execute();
}

/**
 * The order the plan drafted, as the Belanja form takes it; null when none, or when the person may
 * not order (`suppliers` null). A name that matches no part, or several equally, is left unmatched.
 */
export async function plannedOrder(
  db: TenantDb,
  plan: AskPlan,
  suppliers: readonly { readonly id: string; readonly name: string }[] | null,
): Promise<SupplierOrderDraft | null> {
  if (plan.order === null || suppliers === null) return null;
  const supplier = suppliers.find((one) => one.id === plan.order?.supplierId) ?? null;
  const lines: { itemId: string; name: string; qty: number }[] = [];
  const unmatched: string[] = [];
  for (const line of plan.order.lines.slice(0, AI_ORDER_DRAFT_MAX_LINES)) {
    const said = line.part.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (said === '') continue;
    const qty = Math.min(MAX_QTY, Math.max(1, Math.round(line.qty)));
    const found = await partsNamed(db, said);
    const exact = found.find((part) => part.name.toLowerCase() === said.toLowerCase());
    const part = exact ?? (found.length === 1 ? found[0] : undefined);
    if (part === undefined) {
      unmatched.push(said);
      continue;
    }
    // The same part named twice is one line.
    const at = lines.findIndex((one) => one.itemId === part.id);
    if (at >= 0) lines[at] = { ...lines[at]!, qty: Math.min(MAX_QTY, lines[at]!.qty + qty) };
    else lines.push({ itemId: part.id, name: part.name, qty });
  }
  if (lines.length === 0 && unmatched.length === 0) return null;
  return {
    kind: 'purchasing.order',
    supplierId: supplier?.id ?? null,
    supplierName: supplier?.name ?? null,
    lines,
    unmatched,
  };
}

/** The business's suppliers still in use, to name in the plan. */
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
