// Someone who sees Gaji but not kasbon (a bookkeeper's jabatan) holds no kasbon on their device, so
// the Gaji list must not read it to tell who worked here: it said "Perlu internet" while online.
import { describe, expect, test } from 'vitest';

import type { CommissionDb } from '../src/pay/commission.js';
import { abilitiesHere, type PayRow } from '../src/pay/forms.js';
import type { PayRuntime } from '../src/pay/runtime.js';
import { NO_BPJS } from '../src/pay/bpjs.js';
import { NO_EXTRAS, NO_TAX_CONTEXT } from '../src/pay/index.js';
import { lastPayRecord } from '../src/pay/leavers.js';
import { takeHome } from '../src/pay/statement-view.js';

/** A database that answers every max() with `at`, and names the tables asked for. */
function recordingDb(at: number | null): { db: CommissionDb; tables: string[] } {
  const tables: string[] = [];
  const chain = {
    select: () => chain,
    where: () => chain,
    executeTakeFirst: () => Promise.resolve({ at }),
  };
  const db = {
    selectFrom: (table: string) => {
      tables.push(table);
      return chain;
    },
  } as unknown as CommissionDb;
  return { db, tables };
}

const scope = { tenantId: 't', storeId: 's' };

describe('lastPayRecord', () => {
  test('reads kasbon given and repaid by default', async () => {
    const { db, tables } = recordingDb(5);
    expect(await lastPayRecord(db, scope, 'u', 10, { earned: [], sold: [] })).toBe(5);
    expect(tables).toEqual(
      expect.arrayContaining(['payTerms', 'payAdvances', 'payRepayments', 'payPayouts']),
    );
  });

  test('leaves kasbon unread for someone who may not see it', async () => {
    const { db, tables } = recordingDb(7);
    expect(await lastPayRecord(db, scope, 'u', 10, { earned: [], sold: [], kasbon: false })).toBe(
      7,
    );
    expect(tables).not.toContain('payAdvances');
    expect(tables).not.toContain('payRepayments');
  });
});

describe('Gaji bersih', () => {
  const row = (kasbon: PayRow['kasbon']): PayRow =>
    ({
      person: { id: 'u', name: 'Yosep' },
      terms: { salary: 3_000_000, commissionPercent: null },
      salary: 3_000_000,
      percent: null,
      commissionOwed: 0,
      commissionPending: 0,
      kasbon,
      paidThisMonth: false,
      paid: null,
      bpjs: NO_BPJS,
      tax: NO_TAX_CONTEXT,
      extras: NO_EXTRAS,
      asked: 0,
      former: false,
    }) as unknown as PayRow;

  test('takes the usual kasbon installment off', () => {
    expect(takeHome(row({ balance: 900_000, installment: 300_000 }))).toBe(2_700_000);
  });

  test('is not shown to a reader who does not see the kasbon that would come off it', () => {
    expect(takeHome(row(null))).toBeNull();
  });
});

test('a visited store shows its kasbon and gives none', () => {
  const at = (visiting: boolean) =>
    abilitiesHere({ hasPermission: () => true, visiting } as unknown as PayRuntime);
  expect(at(true)).toMatchObject({ kasbon: true, givesKasbon: false });
  expect(at(false)).toMatchObject({ kasbon: true, givesKasbon: true });
});
