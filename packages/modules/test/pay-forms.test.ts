// What Gaji's forms and pages work out before anything is saved: the percent typed, how a kasbon is
// paid off with what is owed already, what a cancel names, what a correction leaves, and what the
// year's PPh 21 covers. Read from the real store's own records where a rule is behind it.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { formatMoney, initI18n } from '@bolusi/i18n';

import type { ApprovalRow } from '../src/approvals/queries.js';
import { registerApprovalsCatalog } from '../src/approvals/i18n.js';
import approvalsEn from '../src/approvals/i18n/en.json' with { type: 'json' };
import approvalsId from '../src/approvals/i18n/id.json' with { type: 'json' };
import { kasbonPlan } from '../src/pay/advances.js';
import { describePayApproval } from '../src/pay/approval-copy.js';
import {
  kasbonWith,
  nextPayMonth,
  percentMissing,
  percentOf,
  percentTyped,
  refusedKasbon,
  type PayRow,
} from '../src/pay/forms.js';
import { registerPayCatalog, tpay } from '../src/pay/i18n.js';
import payEn from '../src/pay/i18n/en.json' with { type: 'json' };
import payId from '../src/pay/i18n/id.json' with { type: 'json' };
import type { PayStatement } from '../src/pay/queries.js';
import type { PayRuntime } from '../src/pay/runtime.js';
import { paySheet } from '../src/pay/sheets.js';
import {
  adjustCopy,
  correctionsOf,
  handedTax,
  kasbonPlanText,
  refusedText,
  taxYearNote,
  undoCopy,
  undoFacts,
} from '../src/pay/statement-view.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const OWNER_CAN = {
  view: true,
  kasbon: true,
  givesKasbon: true,
  pay: true,
  manage: true,
  bpjs: true,
};
/** What people read, with the hard spaces that keep names and dates whole as plain ones. */
const plain = (text: string): string => text.replace(/\u00A0/g, ' ');

const open: RepairHarness[] = [];
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: payId, en: payEn });
  registerApprovalsCatalog({ id: approvalsId, en: approvalsEn });
});
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.cashierId);
  return h;
}

async function statementOf(h: RepairHarness, month?: string): Promise<PayStatement> {
  return (
    await h.payQuery(
      'payPerson',
      { userId: h.technicianId, at: h.now(), ...(month === undefined ? {} : { month }) },
      h.storeOwnerId,
    )
  ).rows[0] as PayStatement;
}

describe('a percent typed', () => {
  test('keeps its comma and is refused, never read as ten times as much', () => {
    expect(percentTyped('7,5')).toBe('7,5');
    expect(percentTyped('7,5 %')).toBe('7,5');
    expect(percentOf('7,5')).toBeNull();
    expect(percentOf('7.5')).toBeNull();
    expect(percentMissing('7,5')).toBe('pay.terms.percentWhole');
    expect(percentMissing('7,')).toBe('pay.terms.percentWhole');
  });

  test('is a whole one from 1 to 100, as the record takes', () => {
    expect(percentOf('10')).toBe(10);
    expect(percentMissing('100')).toBeNull();
    for (const text of ['', '0', '101']) {
      expect(percentMissing(text), text).toBe('pay.terms.missingPercent');
    }
  });
});

describe('how a kasbon is paid off', () => {
  /** The months pay by pay, as Bayar gaji takes them: the figure the plan must agree with. */
  function walked(advances: Parameters<typeof kasbonPlan>[0], repaid: number): number {
    let back = repaid;
    for (let months = 0; ; months += 1) {
      const { balance, installment } = kasbonPlan(advances, back);
      if (balance <= 0) return months;
      back += installment;
    }
  }

  test('counts what they owe already, each kasbon with its own installment', () => {
    const before = {
      // Newest first, as the statement lists them.
      advances: [
        { amount: 300_000, installment: 100_000, voidedAt: null },
        { amount: 900_000, installment: 100_000, voidedAt: 5 },
        { amount: 1_000_000, installment: 250_000, voidedAt: null },
      ],
      repayments: [
        { amount: 500_000, voidedAt: null },
        { amount: 400_000, voidedAt: 9 },
      ],
    } as unknown as Parameters<typeof kasbonWith>[0];
    // Owed 500.000 and 300.000, and 600.000 more: 250 + 100 + 200 off the next pay, less once
    // the older ones are paid.
    const plan = kasbonWith(before, { amount: 600_000, installment: 200_000 });
    expect(plan).toEqual({ balance: 1_400_000, installment: 550_000, months: 5 });
    expect(plain(kasbonPlanText(800_000, plan))).toBe(
      'Total kasbon Rp 1.400.000. Potongan gaji berikutnya Rp 550.000. Lunas dalam 5 bulan.',
    );
  });

  test('agrees with paying month by month, also when an older one ends partway', () => {
    const cases: [Parameters<typeof kasbonPlan>[0], number][] = [
      [[{ amount: 1_000_000, installment: 300_000 }], 0],
      [
        [
          { amount: 100_000, installment: 90_000 },
          { amount: 2_000_000, installment: 50_000 },
          { amount: 70_000, installment: 7_000 },
        ],
        35_000,
      ],
      [
        [
          { amount: 5_000, installment: 5_000 },
          { amount: 1_000_000, installment: 1_000 },
        ],
        4_999,
      ],
      [[{ amount: 100_000, installment: 50_000 }], 150_000],
    ];
    for (const [advances, repaid] of cases) {
      expect(kasbonPlan(advances, repaid).months).toBe(walked(advances, repaid));
    }
    // A long one is counted, not walked a million times.
    expect(kasbonPlan([{ amount: 500_000_000, installment: 1 }], 0).months).toBe(500_000_000);
  });

  test('the owner answering a request reads the total cut and where the money comes from', () => {
    const row = {
      kind: 'pay.advance',
      targetName: 'Budi',
      amount: 600_000,
      counted: 1_400_000,
      reason: 'Darurat',
      input: { installment: 200_000, reason: 'Darurat' },
    } as unknown as ApprovalRow;
    const notes = describePayApproval(row, {
      from: 'Laci: Depan',
      cut: 550_000,
      salary: 500_000,
    }).notes.map(plain);
    expect(notes).toContain('Total kasbon jika disetujui: Rp 1.400.000');
    expect(notes).toContain('Potongan gaji berikutnya jika disetujui: Rp 550.000');
    expect(notes).toContain('Laci: Depan');
    // A cut of the whole salary leaves nothing to live on: said before the owner says yes.
    expect(notes.some((note) => note.includes('Rp 500.000'))).toBe(true);
  });
});

test('no kasbon to a store owner, whom Gaji does not pay', async () => {
  const h = await harness(9401);
  const refused = await h
    .pay(
      'giveAdvance',
      {
        userId: h.storeOwnerId,
        amount: 100_000,
        account: 'cash',
        reason: 'Bensin',
        installment: 100_000,
      },
      h.ownerId,
    )
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(refused).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(refused)).toBe('pay.refusal.owners');
});

describe('a cancel', () => {
  test('tells two kasbon of one amount and day apart, and says whose, how much and why', async () => {
    const h = await harness(9402);
    const give = (reason: string) =>
      h.pay(
        'giveAdvance',
        { userId: h.technicianId, amount: 200_000, account: 'cash', reason, installment: 100_000 },
        h.storeOwnerId,
      );
    await give('Bensin');
    h.advance(60_000);
    await give('Sekolah anak');
    const { kasbon } = await statementOf(h);
    const items = correctionsOf(h.technicianId, null, kasbon!, OWNER_CAN);
    const labels = items.map((item) => plain(item.label));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels[0]).toMatch(/Rp 200\.000 \(.*, Sekolah anak\)$/);
    expect(labels[1]).toMatch(/Rp 200\.000 \(.*, Bensin\)$/);

    const facts = undoFacts(items[1]!.undo, 'Budi Santoso');
    expect(facts.map((fact) => plain(fact.value))).toEqual([
      'Budi Santoso',
      expect.any(String),
      'Bensin',
    ]);

    const writeOff = items.find((item) => item.undo.kind === 'writeOff')!.undo;
    expect(plain(undoCopy(writeOff).title)).toContain('Rp 400.000');
    expect(undoCopy(writeOff).message).toContain('tidak bisa dibatalkan');
  });

  test('of a month’s pay names the month', () => {
    const facts = undoFacts(
      { kind: 'payout', id: 'p', repaymentId: null, amount: 1, month: '2026-11' },
      'Budi',
    );
    expect(facts.map((fact) => [fact.key, plain(fact.value)])).toEqual([
      ['person', 'Budi'],
      ['month', 'November 2026'],
    ]);
  });
});

test('correcting commission says what it leaves, also when more is taken off than is owed', () => {
  const copy = (amount: number, result: number) =>
    adjustCopy({ direction: 'deduct', amount, owed: 150_000, result }, 'Budi');
  expect(plain(copy(50_000, 100_000).title)).toBe('Kurangi komisi Budi Rp 50.000?');
  expect(plain(copy(50_000, 100_000).message)).toContain('dari Rp 150.000 menjadi Rp 100.000');
  expect(plain(copy(200_000, -50_000).message)).toContain('Rp 50.000 dipotong dari gaji');
});

test('a bonus “Bersama gaji” goes with the first month still to be paid', () => {
  const statement = (over: Partial<PayStatement>) =>
    ({ month: '2026-12', paidThisMonth: false, unpaid: [], ...over }) as PayStatement;
  expect(nextPayMonth(statement({}))).toBe('2026-12');
  expect(nextPayMonth(statement({ paidThisMonth: true }))).toBe('2027-01');
  expect(
    nextPayMonth(
      statement({
        paidThisMonth: true,
        unpaid: [{ month: '2026-11' }] as unknown as PayStatement['unpaid'],
      }),
    ),
  ).toBe('2026-11');
});

describe('PPh 21 of a year December settled', () => {
  test('warns before money is handed over, and says when it covers only the months recorded', async () => {
    const h = await harness(9403);
    h.advance(Date.UTC(2025, 11, 5) - h.now());
    const terms = { userId: h.technicianId, salary: 10_000_000, commissionPercent: null };
    await h.pay('setTerms', terms, h.storeOwnerId);
    const off = await statementOf(h);
    expect(handedTax(off, h.now())).toBe('none');
    await h.pay('setTax', { on: true }, h.ownerId);
    expect(handedTax(await statementOf(h), h.now())).toBe('nextPay');

    const at = h.now();
    const { payoutId } = (await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: '2025-12',
        salary: 10_000_000,
        deduction: 0,
        account: 'cash',
        note: null,
        at,
      },
      h.storeOwnerId,
    )) as { payoutId: string };
    const paid = await statementOf(h, '2025-12');
    expect(handedTax(paid, h.now())).toBe('yearSettled');
    // In January the money belongs to the new year.
    expect(handedTax(paid, Date.UTC(2026, 0, 3))).toBe('nextPay');
    // One month recorded of twelve worked, as far as Bolusi knows.
    expect(taxYearNote(paid)).toBe(tpay('pay.taxYear.partial', { months: 1 }));
    // Someone who started in December worked that one only.
    await h.pay(
      'setThrTerms',
      { userId: h.technicianId, holiday: 'natal', startDay: '2025-12-01' },
      h.storeOwnerId,
    );
    expect(taxYearNote(await statementOf(h, '2025-12'))).toBe(tpay('pay.taxYear.final'));

    await h.pay(
      'voidPayout',
      { payoutId, repaymentId: null, paid: paid.payouts[0]!.paid, reason: 'THR belum dicatat' },
      h.storeOwnerId,
    );
    expect(handedTax(await statementOf(h), h.now())).toBe('nextPay');
  });
});

test('the Excel row adds up to what is paid, BPJS and PPh 21 included', () => {
  const row = {
    person: { id: 'u', name: 'Budi' },
    month: '2026-12',
    kasbon: { balance: 500_000, installment: 100_000 },
    paidThisMonth: true,
    paid: {
      salary: 5_000_000,
      commission: 300_000,
      bonus: 200_000,
      bpjs: 150_000,
      pph21: 60_000,
      deduction: 100_000,
      paid: 5_190_000,
    },
  } as unknown as PayRow;
  const sum = (held: { bpjsOn: boolean; taxOn: boolean }) => {
    const { columns } = paySheet('2026-12', { view: true, kasbon: true }, held);
    const parts = ['salary', 'commission', 'bonus', 'bpjs', 'pph21', 'deduction'].map((part) =>
      tpay(`pay.desk.col.${part}` as 'pay.desk.col.salary'),
    );
    return columns
      .filter((column) => parts.includes(column.header))
      .reduce((total, column) => total + Number(column.value(row)), 0);
  };
  expect(sum({ bpjsOn: true, taxOn: true })).toBe(5_190_000);
  // Neither column while the business holds neither back.
  const plainSheet = paySheet(
    '2026-12',
    { view: true, kasbon: true },
    { bpjsOn: false, taxOn: false },
  );
  expect(plainSheet.columns.map((column) => column.header)).not.toContain(
    tpay('pay.desk.col.bpjs'),
  );
});

describe('a kasbon request turned down', () => {
  const DAY = 86_400_000;
  const NOW = 100 * DAY;
  const row = (over: Partial<ApprovalRow>): ApprovalRow =>
    ({
      id: 'r',
      kind: 'pay.advance',
      targetId: 'u-budi',
      status: 'rejected',
      amount: 700_000,
      decidedAt: NOW - DAY,
      decidedByName: 'Pak Yosep',
      note: 'Tunggu gajian',
      ...over,
    }) as ApprovalRow;
  const read = async (rows: readonly ApprovalRow[]) =>
    [
      ...(
        await refusedKasbon(
          {
            hasPermission: () => true,
            approvals: { query: async () => ({ rows }) },
          } as unknown as PayRuntime,
          NOW,
        )
      ).keys(),
    ] as string[];

  test('shows to whoever asked for a week, until they ask again', async () => {
    expect(await read([row({})])).toEqual(['u-budi']);
    expect(await read([row({ decidedAt: NOW - 8 * DAY })])).toEqual([]);
    // Newest first: a later request for them, still waiting, takes its place.
    expect(await read([row({ status: 'waiting', decidedAt: null }), row({})])).toEqual([]);
    expect(await read([row({ kind: 'pay.clock' }), row({})])).toEqual(['u-budi']);
  });

  test('says how much, by whom and why', () => {
    expect(plain(refusedText(row({})))).toBe(
      `Kasbon ${plain(formatMoney(700_000))} tidak disetujui. Ditolak oleh Pak Yosep: Tunggu gajian`,
    );
  });
});
