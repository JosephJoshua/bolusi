// Changes in the log at one store, written straight into the server's tables: a selling price set
// twice, a salary raised, a servisan cancelled, a customer renamed, one change refused, and a
// person's role changed. The eval's business and the server's tests both start from these.
import { PAY_EMPLOYEE_ENTITY, PAY_OP } from '@bolusi/modules/pay';
import { REPAIR_CUSTOMER_ENTITY, REPAIR_OP, REPAIR_TICKET_ENTITY } from '@bolusi/modules/repair';
import { SALES_OP, SALES_PRICES_ENTITY } from '@bolusi/modules/sales';

import { uuidv7 } from '../src/uuidv7.js';
import type { IdentityHarness } from '../test/helpers/identity-app.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const CHANGES = {
  priceBefore: 450_000,
  priceAfter: 475_000,
  salaryBefore: 3_200_000,
  salary: 3_500_000,
  reason: 'tidak jadi diperbaiki',
} as const;

export async function seedChanges(
  db: IdentityHarness['idb']['db'],
  at: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly deviceId: string;
    readonly owner: string;
    readonly manager: string;
    /** Whose salary is raised, and who tried what they may not. */
    readonly technician: string;
    readonly ticket: {
      readonly id: string;
      readonly customerId: string;
      /** Named in the reason it is cancelled for. */
      readonly customer: string;
    };
    readonly itemId: string;
    readonly now: number;
  },
): Promise<void> {
  const { tenantId, deviceId, owner, now } = at;
  let seq = 0;
  const change = async (
    type: string,
    [entityType, entityId]: readonly [string, string],
    userId: string,
    when: number,
    payload: object,
    storeId: string | null = at.storeId,
  ): Promise<void> => {
    seq += 1;
    await db
      .insertInto('operations')
      .values({
        id: uuidv7(when),
        tenantId,
        storeId,
        userId,
        deviceId,
        // Past what a test's own device sends.
        seq: String(900_000 + seq),
        type,
        entityType,
        entityId,
        schemaVersion: 1,
        payload: JSON.stringify(payload),
        timestampMs: String(when),
        source: 'ui',
        previousHash: '0'.repeat(64),
        hash: String(seq).padStart(64, '0'),
        signature: 'sig',
        signedCoreJcs: '{}',
        serverSeq: String(900_000 + seq),
        receivedAt: String(when),
      })
      .execute();
  };
  const price = (amount: number) => ({ prices: [{ categoryId: tenantId, price: amount }] });
  const item = [SALES_PRICES_ENTITY, at.itemId] as const;
  await change(
    SALES_OP.pricesSet,
    item,
    owner,
    now - 40 * DAY_MS,
    price(CHANGES.priceBefore),
    null,
  );
  await change(SALES_OP.pricesSet, item, owner, now - 2 * DAY_MS, price(CHANGES.priceAfter), null);
  const pay = [PAY_EMPLOYEE_ENTITY, at.technician] as const;
  const terms = (salary: number) => ({ salary, commissionPercent: null });
  await change(PAY_OP.termsSet, pay, owner, now - 50 * DAY_MS, terms(CHANGES.salaryBefore));
  await change(PAY_OP.termsSet, pay, owner, now - 3 * DAY_MS, terms(CHANGES.salary));
  await change(
    REPAIR_OP.ticketCancelled,
    [REPAIR_TICKET_ENTITY, at.ticket.id],
    at.manager,
    now - 5 * HOUR_MS,
    { reason: `${at.ticket.customer} ${CHANGES.reason}` },
  );
  await change(
    REPAIR_OP.quoteChanged,
    [REPAIR_TICKET_ENTITY, at.ticket.id],
    at.manager,
    now - 7 * HOUR_MS,
    {},
  );
  await change(
    REPAIR_OP.customerEdited,
    [REPAIR_CUSTOMER_ENTITY, at.ticket.customerId],
    at.manager,
    now - 6 * HOUR_MS,
    {},
  );
  await db
    .insertInto('refusedOperations')
    .values({
      id: uuidv7(now - 4 * HOUR_MS),
      tenantId,
      deviceId,
      userId: at.technician,
      seq: '900100',
      type: SALES_OP.pricesSet,
      entityType: SALES_PRICES_ENTITY,
      entityId: at.itemId,
      hash: 'f'.repeat(64),
      code: 'PERMISSION_DENIED',
      reason: '',
      receivedAt: String(now - 4 * HOUR_MS),
    })
    .execute();
  await db
    .insertInto('identityAudit')
    .values({
      id: uuidv7(now - DAY_MS),
      tenantId,
      action: 'user.updated',
      actorUserId: owner,
      entityType: 'user',
      entityId: at.technician,
      before: JSON.stringify({ name: 'Andy' }),
      after: JSON.stringify({ name: 'Andi' }),
      at: String(now - DAY_MS),
    })
    .execute();
}
