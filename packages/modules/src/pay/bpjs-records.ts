// The BPJS records as of a moment: the business's setting and one person's programmes at a store.
// Read by the payout rule and by the statements, so both work out the same month (bpjs.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';

import {
  BPJS_PROGRAMMES,
  bpjsFigures,
  type BpjsFigures,
  type BpjsProgramme,
  type BpjsRates,
  type BpjsSetting,
  type BpjsTerms,
} from './bpjs.js';
import type { PayDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<PayDatabase>;

/** The business's BPJS setting in force at `at`: off until the main owner first turns it on. */
export async function bpjsSettingAt(
  db: Db,
  tenantId: string,
  at: number,
): Promise<BpjsSetting & { readonly rates?: BpjsRates }> {
  const row = await db
    .selectFrom('payBpjsSettings')
    .select(['enabled', 'ratesJson'])
    .where('tenantId', '=', tenantId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return { on: false };
  const rates = JSON.parse(row.ratesJson) as BpjsRates;
  return Number(row.enabled) === 1 ? { on: true, rates } : { on: false, rates };
}

/** Someone's BPJS at a store as of `at`; null while an owner has set none. */
export async function bpjsTermsAt(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  at: number,
): Promise<BpjsTerms | null> {
  const row = await db
    .selectFrom('payBpjsTerms')
    .select(['programmesJson', 'wage'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return null;
  const listed = JSON.parse(row.programmesJson) as string[];
  return {
    programmes: BPJS_PROGRAMMES.filter((programme: BpjsProgramme) => listed.includes(programme)),
    wage: row.wage === null ? null : Number(row.wage),
  };
}

/** The salary set for someone at a store as of `at` (0 while none is set). */
export async function salaryAt(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  at: number,
): Promise<number> {
  const row = await db
    .selectFrom('payTerms')
    .select('salary')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return row === undefined ? 0 : Number(row.salary);
}

/** Someone's BPJS for a month paid at `at`: the shares on the wage reported, else their salary. */
export async function bpjsMonthAt(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  at: number,
): Promise<BpjsFigures> {
  const setting = await bpjsSettingAt(db, scope.tenantId, at);
  if (!setting.on) return bpjsFigures(setting, null, 0);
  const terms = await bpjsTermsAt(db, scope, userId, at);
  return bpjsFigures(setting, terms, await salaryAt(db, scope, userId, at));
}
