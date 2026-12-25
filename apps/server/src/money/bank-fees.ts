// "Biaya bank" (owner decision 2026-12-24): each night, for every store, the server records what
// the banks kept of the QRIS and card payments of the days before (@bolusi/modules money
// bank-fees.ts), signed by the business's system device into the owners' book. Payments made through
// Xendit take the fee Xendit reports, asked for here.
//
// A day is counted again on every run while it is within the window, and only what changed is
// written: a restart, a second server or a missed night neither records a fee twice nor loses one.
import { createServerProjectionEngine, type DB, type TenantDb } from '@bolusi/db-server';
import {
  MONEY_OP,
  MONEY_OWNER_ENTRY_ENTITY,
  feeWindow,
  feesToRecord,
  type FeeToRecord,
} from '@bolusi/modules/money';
import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import type { AuthDirectory } from '../auth/directory.js';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { appendSystemOp } from '../oplog/system-op.js';
import { fetchPaymentFees, type QrisServiceDeps } from '../qris/service.js';
import { announceChange } from '../realtime/announce.js';
import { loadSystemIdentity, type SystemKeyStore } from '../sync/conflict-wiring.js';
import { systemRuleContext } from '../sync/system-writes.js';

/** How often the server looks whether a night's count is due. */
const LOOK_EVERY_MS = 5 * 60_000;
/** The count starts at 01:00 store time, when the stores are closed and their day has synced. */
const RUN_AFTER_MS = 60 * 60_000;

export interface BankFeeDeps extends QrisServiceDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
}

/** What Xendit kept of the store's payments in the window, by the reference each was recorded with. */
async function keptByXendit(
  db: TenantDb,
  storeId: string,
  now: number,
): Promise<Map<string, number>> {
  const { from, before } = feeWindow(now);
  const rows = await db
    .selectFrom('qrisCharges')
    .select(['paymentId', 'environment', 'fee'])
    .where('storeId', '=', storeId)
    .where('fee', 'is not', null)
    .where('paidAt', '>=', String(from))
    .where('paidAt', '<', String(before))
    .execute();
  return new Map(
    rows.map((row) => [
      row.environment === 'test' ? `test:${row.paymentId!}` : row.paymentId!,
      Number(row.fee),
    ]),
  );
}

/** Records every fee of the store that does not stand as it should; how many it wrote. */
async function recordStore(
  deps: BankFeeDeps & { readonly systemKeyStore: SystemKeyStore },
  tenantId: string,
  storeId: string,
): Promise<number> {
  return deps.tenantPushQueue(tenantId, () =>
    deps.forTenant(tenantId, async (db) => {
      // The push pipeline's lock order: the tenant counter, then the system chain (system-op.ts).
      await lockTenantCounter(db, tenantId);
      const now = deps.now();
      const fees: readonly FeeToRecord[] = await feesToRecord(
        db as never,
        { tenantId, storeId },
        now,
        await keptByXendit(db, storeId, now),
      );
      if (fees.length === 0) return 0;
      const identity = await loadSystemIdentity(db, tenantId, deps.systemKeyStore);
      const engine = createServerProjectionEngine<DB>(db, tenantId, deps.projections, {
        batchWatermarks: true,
      });
      for (const { entryId, payload } of fees) {
        const { op } = await appendSystemOp(
          db,
          { crypto: deps.serverCrypto, now: deps.now, newId: deps.newOpLogId },
          {
            tenantId,
            ...identity,
            storeId,
            otherStoreId: null,
            type: MONEY_OP.bankFeeRecorded,
            entityType: MONEY_OWNER_ENTRY_ENTITY,
            entityId: entryId ?? deps.newOpLogId(),
            schemaVersion: 1,
            payload,
            timestamp: now,
          },
        );
        // Judged by its own rule; a refusal takes the whole store's night back.
        await deps.opRegistry.checkRule(op, systemRuleContext(db, deps.serverCrypto, now));
        await engine.applyPulledOp(op);
      }
      await engine.advancePulledWatermarks();
      return fees.length;
    }),
  );
}

/** One business's night: Xendit's figures first, then each store's fees. */
export async function recordBankFees(deps: BankFeeDeps, tenantId: string): Promise<void> {
  const { systemKeyStore } = deps;
  if (systemKeyStore === undefined) return;
  const methods = await deps.forTenant(tenantId, async (db) => ({
    stores: await db.selectFrom('stores').select('id').execute(),
    rated: await db.selectFrom('moneyFeeRates').select('id').limit(1).executeTakeFirst(),
    xendit: await db
      .selectFrom('qrisCharges')
      .select('id')
      .where('paidAt', '>=', String(feeWindow(deps.now()).from))
      .limit(1)
      .executeTakeFirst(),
  }));
  if (methods.rated === undefined && methods.xendit === undefined) return;
  if (methods.xendit !== undefined) {
    await fetchPaymentFees(deps, tenantId, feeWindow(deps.now()).from);
  }
  for (const { id } of methods.stores) {
    if ((await recordStore({ ...deps, systemKeyStore }, tenantId, id)) > 0) {
      announceChange(deps, [{ tenantId, storeId: id }]);
    }
  }
}

/** Counts every business's fees once a night until stopped; one's trouble never stops the others. */
export function startBankFees(deps: BankFeeDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  let counted = '';
  const run = async (): Promise<void> => {
    const now = deps.now();
    const day = storeDayOf(now);
    if (day === counted || now < storeDayBounds(now).start + RUN_AFTER_MS) return;
    let failed = false;
    for (const tenantId of await deps.authDirectory.findEveningTenants()) {
      try {
        await recordBankFees(deps, tenantId);
      } catch (error) {
        failed = true;
        console.error('bank fees failed', { tenantId, day, error });
      }
    }
    // A business that failed is counted again on the next look: what is right already is not written.
    if (!failed) counted = day;
  };
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    run()
      .catch((error: unknown) => console.error('bank fees failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
