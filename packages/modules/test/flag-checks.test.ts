// Who a flag is told to (server push/fanout.ts) and who finds it in Perlu dicek are one rule: for
// each kind the server raises, the readers behind Perlu dicek list it exactly when `mayCheckFlag`
// says this person may check it.
import { PLATFORM_PERMISSION, type ModulePort, type platformModule } from '@bolusi/core';
import { describe, expect, test } from 'vitest';

import { INVENTORY_CONFLICT_KEY, INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { readIntoRusak } from '../src/inventory/into-rusak.js';
import { readFlaggedCounts } from '../src/inventory/lowered-counts.js';
import { readOftenFaulty } from '../src/inventory/often-faulty.js';
import { readFlaggedTransfers } from '../src/inventory/transfers/flags.js';
import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from '../src/money/constants.js';
import { readCountChanges } from '../src/money/count-changes.js';
import { readFarClocks } from '../src/pay/attendance-flags.js';
import { readOverpaidCommission } from '../src/pay/commission-flags.js';
import { PAY_CONFLICT_KEY, PAY_PERMISSION } from '../src/pay/constants.js';
import { readOverpaidKasbon } from '../src/pay/kasbon-flags.js';
import { readStandingPay, standsKey } from '../src/pay/stands-flags.js';
import {
  PURCHASING_CONFLICT_KEY,
  PURCHASING_PERMISSION,
  opensPurchasing,
} from '../src/purchasing/constants.js';
import { readOddCosts } from '../src/purchasing/odd-costs.js';
import { readOverDeliveries } from '../src/purchasing/over-orders.js';
import { readRepricedDeliveries } from '../src/purchasing/repriced.js';
import {
  flaggedTickets,
  readClaimPartsMissing,
  readPartsAfterCancel,
  readShopDamage,
  readTakenBackStoreJobs,
} from '../src/repair/below-list-flags.js';
import { readArrivedLate } from '../src/repair/arrived-late-flags.js';
import { readQuotesSoldTwice } from '../src/repair/quote-sold-twice-flags.js';
import { REPAIR_CONFLICT_KEY, REPAIR_PERMISSION } from '../src/repair/constants.js';
import { mayCheckFlag } from '../src/repair/flag-checks.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import { SALES_CONFLICT_KEY, SALES_PERMISSION } from '../src/sales/constants.js';

const NOW = 1_790_000_000_000;

/** The kinds asked for with these permissions, by the readers themselves. */
async function listed(held: ReadonlySet<string>): Promise<ReadonlySet<string>> {
  const asked = new Set<string>();
  const port = {
    userId: 'u1',
    hasPermission: (id: string) => held.has(id),
    query: (name: string, input: { conflictKey?: string }) => {
      if (name === 'listConflicts' && input.conflictKey !== undefined) {
        asked.add(input.conflictKey);
      }
      return Promise.resolve({ rows: [], nextCursor: null });
    },
  };
  const conflicts = port as unknown as ModulePort<typeof platformModule>;
  const rt = {
    ...port,
    money: port,
    inventory: port,
    purchasing: port,
    pay: port,
    sales: port,
    conflicts,
  } as unknown as RepairRuntime;
  await Promise.all([
    ...Object.values(MONEY_CONFLICT_KEY).map((key) => readCountChanges(rt.money, conflicts, key)),
    readFlaggedCounts(rt.inventory, conflicts, INVENTORY_CONFLICT_KEY.stockLowered),
    readFlaggedCounts(rt.inventory, conflicts, INVENTORY_CONFLICT_KEY.oddCount),
    readOddCosts(rt.inventory, rt.purchasing, conflicts),
    readIntoRusak(rt.inventory, conflicts),
    readOftenFaulty(rt.inventory, rt.purchasing, conflicts),
    readFlaggedTransfers(rt.inventory, conflicts),
    ...(opensPurchasing(rt.inventory, rt.purchasing)
      ? [
          readOverDeliveries(rt.purchasing, conflicts),
          readRepricedDeliveries(rt.purchasing, conflicts),
        ]
      : []),
    readFarClocks(rt.pay, conflicts),
    readOverpaidKasbon(rt.pay, conflicts),
    readOverpaidCommission(rt.pay, conflicts, NOW),
    readStandingPay(rt.pay, conflicts, NOW),
    readArrivedLate(rt, conflicts),
    readQuotesSoldTwice(rt, conflicts),
    readClaimPartsMissing(rt, conflicts),
    readPartsAfterCancel(rt, conflicts),
    readTakenBackStoreJobs(rt, conflicts),
    readShopDamage(rt, conflicts),
    ...[
      REPAIR_CONFLICT_KEY.belowList,
      REPAIR_CONFLICT_KEY.noRepairType,
      REPAIR_CONFLICT_KEY.cancelFeeLow,
      REPAIR_CONFLICT_KEY.unrepairable,
      REPAIR_CONFLICT_KEY.accessoryRemoved,
      REPAIR_CONFLICT_KEY.handoverOtherPhone,
      REPAIR_CONFLICT_KEY.handoverNewDamage,
    ].map((key) => flaggedTickets(rt, conflicts, key)),
  ]);
  return asked;
}

const KINDS = [
  ...Object.values(MONEY_CONFLICT_KEY),
  ...Object.values(INVENTORY_CONFLICT_KEY),
  ...Object.values(PURCHASING_CONFLICT_KEY),
  ...Object.values(PAY_CONFLICT_KEY),
  ...Object.values(SALES_CONFLICT_KEY),
  ...Object.values(REPAIR_CONFLICT_KEY),
  standsKey('monthPaid'),
  standsKey('thrPaid'),
  standsKey('overLimit'),
  standsKey('notStaff'),
  'note.archived',
];

/** Whoever opens Perlu dicek at all: they read servisan and decide on discounts. */
const OPENS = [REPAIR_PERMISSION.read, REPAIR_PERMISSION.discount];
const CHECKS = [
  ...OPENS,
  PLATFORM_PERMISSION.conflictView,
  PLATFORM_PERMISSION.conflictAcknowledge,
];
const EVERYTHING = [
  ...CHECKS,
  MONEY_PERMISSION.read,
  INVENTORY_PERMISSION.read,
  INVENTORY_PERMISSION.readCost,
  INVENTORY_PERMISSION.receive,
  PURCHASING_PERMISSION.buy,
  PAY_PERMISSION.manage,
  PAY_PERMISSION.read,
  PAY_PERMISSION.advances,
  PAY_PERMISSION.attendance,
  SALES_PERMISSION.read,
];

test('a bonus whose PPh 21 was worked out before a change is listed with the pay that was', async () => {
  const flag = (id: string, entityId: string) => ({
    id,
    entityId,
    detectedAt: NOW,
    authors: ['x'],
  });
  const extra = { id: 'bonus-1', kind: 'bonus' };
  const port = {
    userId: 'u1',
    hasPermission: () => true,
    query: (name: string, input: { conflictKey?: string }) =>
      Promise.resolve({
        nextCursor: null,
        rows:
          name === 'listConflicts'
            ? input.conflictKey === standsKey('taxNotAsSet')
              ? [flag('c1', 'bonus-1')]
              : []
            : name === 'extrasById'
              ? [extra]
              : [],
      }),
  };
  const read = await readStandingPay(
    port as unknown as RepairRuntime['pay'],
    port as unknown as ModulePort<typeof platformModule>,
    NOW,
  );
  expect(read).toMatchObject([{ kind: 'extra', why: 'taxNotAsSet', extra }]);
});

describe('who may check a flag', () => {
  test.each([
    ['everything', EVERYTHING],
    ['the servisan alone', CHECKS],
    ...EVERYTHING.filter((id) => !OPENS.includes(id as (typeof OPENS)[number])).map(
      (left) => [`everything but ${left}`, EVERYTHING.filter((id) => id !== left)] as const,
    ),
  ] as const)('is who Perlu dicek lists it for: %s', async (_name, held) => {
    const set = new Set<string>(held);
    const shown = await listed(set);
    const may = KINDS.filter((key) => mayCheckFlag(key, { hasPermission: (id) => set.has(id) }));
    // `conflict_view` gates the query itself, which these readers' stand-in does not check.
    expect(new Set(may)).toEqual(
      set.has(PLATFORM_PERMISSION.conflictView)
        ? new Set(KINDS.filter((key) => shown.has(key)))
        : new Set(),
    );
  });

  test('two changes at the same time are listed for nobody', () => {
    const all = { hasPermission: () => true };
    expect(mayCheckFlag(REPAIR_CONFLICT_KEY.outcome, all)).toBe(false);
    expect(mayCheckFlag(MONEY_CONFLICT_KEY.beforeCount, all)).toBe(true);
  });

  test('without Perlu dicek there is nothing to check', () => {
    const held = new Set<string>(
      EVERYTHING.filter(
        (id) => id !== REPAIR_PERMISSION.discount && id !== PAY_PERMISSION.advances,
      ),
    );
    expect(
      KINDS.filter((key) => mayCheckFlag(key, { hasPermission: (id) => held.has(id) })),
    ).toEqual([]);
  });
});
