// What the app's own screens read, read on the server for Tanya AI: a module's query runs here as
// the person asking, so what they may see and how it is counted is the screen's by construction
// (docs/ai.md, "What it can look up").
import { readOnlyDb, type QueryContext, type QueryPage } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals';
import APPROVALS_EN from '@bolusi/modules/approvals/i18n/en.json' with { type: 'json' };
import APPROVALS_ID from '@bolusi/modules/approvals/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '@bolusi/modules/inventory';
import INVENTORY_EN from '@bolusi/modules/inventory/i18n/en.json' with { type: 'json' };
import INVENTORY_ID from '@bolusi/modules/inventory/i18n/id.json' with { type: 'json' };
import { MONEY_PERMISSION, registerMoneyCatalog } from '@bolusi/modules/money';
import MONEY_EN from '@bolusi/modules/money/i18n/en.json' with { type: 'json' };
import MONEY_ID from '@bolusi/modules/money/i18n/id.json' with { type: 'json' };
import { registerNotesCatalog } from '@bolusi/modules/notes';
import NOTES_EN from '@bolusi/modules/notes/i18n/en.json' with { type: 'json' };
import NOTES_ID from '@bolusi/modules/notes/i18n/id.json' with { type: 'json' };
import { PAY_PERMISSION, registerPayCatalog, shiftRange, withWorkDay } from '@bolusi/modules/pay';
import PAY_EN from '@bolusi/modules/pay/i18n/en.json' with { type: 'json' };
import PAY_ID from '@bolusi/modules/pay/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '@bolusi/modules/purchasing';
import PURCHASING_EN from '@bolusi/modules/purchasing/i18n/en.json' with { type: 'json' };
import PURCHASING_ID from '@bolusi/modules/purchasing/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '@bolusi/modules/repair';
import REPAIR_EN from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import REPAIR_ID from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '@bolusi/modules/sales';
import SALES_EN from '@bolusi/modules/sales/i18n/en.json' with { type: 'json' };
import SALES_ID from '@bolusi/modules/sales/i18n/id.json' with { type: 'json' };
import { sql } from 'kysely';
import type { z } from 'zod';

import { SEES_DRAWER } from '../auth/permissions.js';
import { dayStart } from './catalog.js';
import { ToolRefusal, type AskRead, type ToolRun } from './tool-kit.js';
import { movedAwayFrom } from '../identity/departures.js';
import { serverWords } from '../words.js';

const DAY_MS = 86_400_000;

/**
 * Every word of the app. The modules word their own records. The server never switches language, so they come out in
 * Indonesian, as the answers they stand under do.
 */
export function appWords(): ReturnType<typeof serverWords> {
  const words = serverWords();
  if (words.exists('pay.leave.kind.cuti')) return words;
  registerApprovalsCatalog({ id: APPROVALS_ID, en: APPROVALS_EN });
  registerInventoryCatalog({ id: INVENTORY_ID, en: INVENTORY_EN });
  registerPayCatalog({ id: PAY_ID, en: PAY_EN });
  registerPurchasingCatalog({ id: PURCHASING_ID, en: PURCHASING_EN });
  registerSalesCatalog({ id: SALES_ID, en: SALES_EN });
  registerRepairCatalog({ id: REPAIR_ID, en: REPAIR_EN });
  registerNotesCatalog({ id: NOTES_ID, en: NOTES_EN });
  registerMoneyCatalog({ id: MONEY_ID, en: MONEY_EN });
  return words;
}

/** A module's query as its manifest declares it. */
interface AppQuery<In, Out, Page extends QueryPage<unknown>, DB> {
  readonly name: string;
  readonly permission: string;
  readonly input: z.ZodType<Out, In>;
  readonly handler: (input: Out, qctx: QueryContext<DB>) => Promise<Page>;
}

/**
 * The server's tables as a module's query reads a device's: the same, but for the names of people,
 * which a device keeps in a directory of its own.
 */
function asDevice(db: TenantDb): unknown {
  return new Proxy(db, {
    get(target, property) {
      if (property === 'selectFrom') {
        return (from: unknown) =>
          from === 'usersDirectory'
            ? target.selectFrom(
                target.selectFrom('users').select(['id', 'name']).as('usersDirectory'),
              )
            : from === 'visitedPeople'
              ? target.selectFrom(
                  target
                    .selectFrom('users')
                    .select(['id', 'name'])
                    .where(sql<boolean>`false`)
                    .as('visitedPeople'),
                )
              : target.selectFrom(from as 'users');
      }
      const value = Reflect.get(target, property) as unknown;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}

/** One of the app's queries over the server's tables, read as `as`; whoever calls it has checked them. */
export function readQuery<In, Out, Page extends QueryPage<unknown>, DB>(
  db: TenantDb,
  query: AppQuery<In, Out, Page, DB>,
  input: In,
  as: Omit<QueryContext<DB>, 'db'>,
): Promise<Page> {
  return query.handler(query.input.parse(input), {
    ...as,
    db: readOnlyDb(asDevice(db) as Parameters<typeof readOnlyDb>[0]) as never,
  });
}

/** The app's reads for one call of a tool, and every permission they used. */
export interface AppReads {
  /** Whether the person holds a permission in a store; the answer then stands on it. */
  readonly holds: (permission: string, storeId: string) => boolean;
  /** Reads one of the app's queries in a store, as the person. */
  readonly read: <In, Out, Page extends QueryPage<unknown>, DB>(
    query: AppQuery<In, Out, Page, DB>,
    storeId: string,
    input: In,
  ) => Promise<Page>;
  /** What the answer was read with. */
  readonly reads: () => AskRead[];
}

export function appReads({ db, person }: ToolRun): AppReads {
  appWords();
  const used = new Map<string, Set<string>>();
  const holds = (permission: string, storeId: string): boolean => {
    if (!person.holds(permission, storeId)) return false;
    const stores = used.get(permission) ?? new Set();
    used.set(permission, stores.add(storeId));
    return true;
  };
  return {
    holds,
    async read(query, storeId, input) {
      if (!holds(query.permission, storeId)) {
        throw new ToolRefusal('Bolusi records this, but this person is not allowed to read it.');
      }
      return readQuery(db, query, input, {
        tenantId: person.tenantId,
        storeId,
        userId: person.userId,
        hasPermission: (permission) => holds(permission, storeId),
        limitOf(permission) {
          const limit = person.limitOf(permission, storeId);
          // What a limit lets someone see is a drawer's figure: it goes again with the limit.
          if (permission === MONEY_PERMISSION.voidPayment && limit !== 0) {
            holds(SEES_DRAWER, storeId);
          }
          return limit;
        },
        rolesHeld: () => person.rolesIn(storeId),
      });
    },
    reads: () => [...used].map(([permission, ids]) => ({ permission, storeIds: [...ids] })),
  };
}

/**
 * People no longer active and those who moved from `storeId` to another store, as its Gaji and a
 * past month's Absensi still name them.
 */
export async function formerStaff(db: TenantDb, storeId: string): Promise<Staff[]> {
  const moved = await movedAwayFrom(db, storeId);
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where((eb) =>
      moved.length === 0
        ? eb('status', '=', 'deactivated')
        : eb.or([eb('status', '=', 'deactivated'), eb('id', 'in', moved)]),
    )
    .where('isSystem', '=', false)
    .orderBy('name')
    .execute();
}

/** What each person's monthly salary at a store was at a moment; who had none yet is left out. */
export async function salariesAt(
  db: TenantDb,
  storeId: string,
  moment: number,
): Promise<ReadonlyMap<string, number>> {
  const rows = await db
    .selectFrom('payTerms')
    .distinctOn('userId')
    .select(['userId', 'salary'])
    .where('storeId', '=', storeId)
    .where('setAt', '<=', String(moment))
    .orderBy('userId')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return new Map(rows.map((row) => [row.userId, Number(row.salary)]));
}

/**
 * The days each person clocked in or had leave at any store of the business, so nobody at work in
 * one store is called missing in another. It says only that they were not missing.
 */
export async function accountedFor(
  db: TenantDb,
  userIds: readonly string[],
  during: { readonly from: string; readonly to: string },
): Promise<(userId: string, day: string) => boolean> {
  if (userIds.length === 0) return () => false;
  // By working day, as Absensi counts them: going home after midnight is no next day at work.
  const range = shiftRange({ from: dayStart(during.from), to: dayStart(during.to) + DAY_MS });
  const clocks = await db
    .selectFrom('payAttendance')
    .select(['userId', 'kind', 'at'])
    .where('userId', 'in', userIds)
    .where('at', '>=', String(range.from))
    .where('at', '<', String(range.to))
    .execute();
  const added = await db
    .selectFrom('payClockCorrections')
    .select(['userId', 'kind', 'at'])
    .where('userId', 'in', userIds)
    .where('voidedAt', 'is', null)
    .where('at', '>=', String(range.from))
    .where('at', '<', String(range.to))
    .execute();
  const leaves = await db
    .selectFrom('payLeaves')
    .select(['userId', 'fromDay', 'toDay'])
    .where('userId', 'in', userIds)
    .where('voidedAt', 'is', null)
    // An izin of some hours leaves the rest of the day to come in.
    .where('fromMinutes', 'is', null)
    .where('fromDay', '<=', during.to)
    .where('toDay', '>=', during.from)
    .execute();
  const clocked = new Set(
    withWorkDay(
      [...clocks, ...added].map((row) => ({
        userId: row.userId,
        kind: row.kind === 'out' ? ('out' as const) : ('in' as const),
        at: Number(row.at),
      })),
    ).map(({ clock, day }) => `${clock.userId}|${day}`),
  );
  return (userId, day) =>
    clocked.has(`${userId}|${day}`) ||
    leaves.some((row) => row.userId === userId && row.fromDay <= day && row.toDay >= day);
}

/** Someone paid at a store. */
export interface Staff {
  readonly id: string;
  readonly name: string;
}

/**
 * Who is paid at a store, by name, as Gaji and Absensi list them: active people who hold their own
 * pay there, without its owners.
 */
export async function staffOf(db: TenantDb, storeId: string): Promise<Staff[]> {
  const holding = (permission: string) =>
    db
      .selectFrom('userRoles as g')
      .innerJoin('rolePermissions as p', 'p.roleId', 'g.roleId')
      .select('g.userId')
      .where('p.permissionId', '=', permission)
      .where((eb) => eb.or([eb('g.storeId', 'is', null), eb('g.storeId', '=', storeId)]));
  return db
    .selectFrom('users as u')
    .innerJoin('userStores as s', 's.userId', 'u.id')
    .select(['u.id', 'u.name'])
    .where('s.storeId', '=', storeId)
    .where('u.status', '=', 'active')
    .where('u.isSystem', '=', false)
    .where('u.id', 'in', holding(PAY_PERMISSION.own))
    .where('u.id', 'not in', holding(PAY_PERMISSION.manage))
    .orderBy('u.name')
    .execute();
}
