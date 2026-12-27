/**
 * Where this device keeps its own choices for Kas, in `meta_kv` and never synced: the cash drawer it
 * takes cash into (money drawer-choice.ts), so a shared counter PC stays on its drawer for whoever
 * signs in, and the bank account each QRIS is paid into (money statement-check.tsx).
 */
import { readMeta, writeMeta } from '@bolusi/core';
import type { DrawerChoiceStorage } from '@bolusi/modules/money';
import type { Kysely } from 'kysely';

/** Device-local: the drawer (`cash` or `account:<id>`) this device was last set to. */
export const CASH_DRAWER_META_KEY = 'money.drawer';

/** Device-local: JSON of each QRIS's bank account. */
const STATEMENT_QRIS_META_KEY = 'money.statementQris';

const storageOf =
  (key: string) =>
  <DB>(db: Kysely<DB>): DrawerChoiceStorage => ({
    read: () => readMeta(db, key),
    write: (choice) => writeMeta(db, key, choice),
  });

export const drawerChoiceStorage = storageOf(CASH_DRAWER_META_KEY);
export const statementQrisStorage = storageOf(STATEMENT_QRIS_META_KEY);
