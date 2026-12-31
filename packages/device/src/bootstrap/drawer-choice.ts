/**
 * Where this device keeps the cash drawer it takes cash into (money drawer-choice.ts), in `meta_kv`
 * and never synced, so a shared counter PC stays on its drawer for whoever signs in.
 */
import { readMeta, writeMeta } from '@bolusi/core';
import type { DrawerChoiceStorage } from '@bolusi/modules/money';
import type { Kysely } from 'kysely';

/** Device-local: the drawer (`cash` or `account:<id>`) this device was last set to. */
export const CASH_DRAWER_META_KEY = 'money.drawer';

export const drawerChoiceStorage = <DB>(db: Kysely<DB>): DrawerChoiceStorage => ({
  read: () => readMeta(db, CASH_DRAWER_META_KEY),
  write: (choice) => writeMeta(db, CASH_DRAWER_META_KEY, choice),
});
