// `money:no_record`: money a kasbon, a repayment or a supplier payment moves goes first, and its record
// follows in the same command and requires it (money payouts.ts). The record's rule may still refuse
// it (a limit, a cancel no longer allowed), and then the money stands alone in Kas: it left or came
// into the drawer with nothing in Gaji or Belanja saying why. The server sees the whole push, so once
// the batch is in it flags such money for an owner to look at in Perlu dicek; it never refuses the
// money, which did move.
import { MONEY_CONFLICT_KEY, MONEY_OP } from '@bolusi/modules/money';
import { PAY_OP } from '@bolusi/modules/pay';
import { PURCHASING_OP } from '@bolusi/modules/purchasing';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import type { InvariantCheck } from './conflict-detection.js';

/** Each money change another module's record moves, and the record that must come with it. */
const RECORD_OF: Readonly<Record<string, string>> = {
  [MONEY_OP.kasbonGranted]: PAY_OP.advanceGranted,
  [MONEY_OP.kasbonGrantedVoided]: PAY_OP.advanceVoided,
  [MONEY_OP.kasbonSettled]: PAY_OP.advanceSettled,
  [MONEY_OP.kasbonSettledVoided]: PAY_OP.repaymentVoided,
  [MONEY_OP.supplierPaid]: PURCHASING_OP.supplierPaid,
  [MONEY_OP.supplierPaymentVoided]: PURCHASING_OP.supplierPaymentVoided,
};

/**
 * Whether no record of this money was accepted: detection runs after the whole batch, so a record
 * pushed with it (or before it, as a month's pay holds back an installment) counts.
 */
async function hasNoRecord(db: TenantDb, op: SignedOperation): Promise<boolean> {
  const type = RECORD_OF[op.type];
  if (type === undefined) return false;
  const row = await db
    .selectFrom('operations')
    .select('id')
    .where('entityId', '=', op.entityId)
    .where('type', '=', type)
    .executeTakeFirst();
  return row === undefined;
}

export const MONEY_WITHOUT_RECORD: InvariantCheck = {
  name: 'money:no_record',
  appliesTo: Object.keys(RECORD_OF),
  conflictKey: MONEY_CONFLICT_KEY.noRecord,
  severity: 'significant',
  fires: hasNoRecord,
};
