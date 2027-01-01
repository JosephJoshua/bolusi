/**
 * Perlu dicek's read: every request this person may answer comes with its servisan, however many
 * there are, and the servisan ids are read a page at a time; and when each row says it happened.
 */
import { storeTime } from '@bolusi/schemas';
import { beforeAll, describe, expect, test } from 'vitest';

import { formatMoney, initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { APPROVAL_PERMISSION } from '../src/approvals/constants.js';
import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { APPROVALS_VIEW_MAX } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { DEMO_COST_ENTRY_ID, DEMO_COST_NOTA_ID } from '../src/money/demo.js';
import { DEMO_OVER_RECEIPT_ID } from '../src/purchasing/demo.js';
import { CASH_ACCOUNT, MONEY_APPROVAL_KIND, MONEY_PERMISSION } from '../src/money/constants.js';
import { tm } from '../src/money/i18n.js';
import { answersInPlace, describeRepairApproval } from '../src/repair/approval-copy.js';
import type { ApprovalRow } from '../src/approvals/queries.js';
import {
  attentionCount,
  attentionEmpty,
  attentionGroups,
  attentionTime,
  describeAttentionRequest,
  readAttention,
  readWaitingHere,
  requestsToAnswer,
} from '../src/repair/attention.js';
import { DEMO_NOW, demoRepairRuntime } from '../src/repair/demo.js';
import { TWO_DEVICE_KEYS } from '../src/repair/below-list-flags.js';
import { repairModule } from '../src/repair/manifest.js';
import { payModule } from '../src/pay/manifest.js';
import { purchasingModule } from '../src/purchasing/manifest.js';
import { salesModule } from '../src/sales/manifest.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import salesEnCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import salesIdCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { ITEM_RECORD_KIND, TRANSFER_RECORD_KIND } from '../src/inventory/everywhere.js';
import { SALES_APPROVAL_KIND, SALES_DOCUMENT_KIND } from '../src/sales/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';

const COUNT = APPROVALS_VIEW_MAX * 2 + 5;

function runtime(): { readonly rt: RepairRuntime; readonly pages: number[] } {
  const pages: number[] = [];
  const requests = Array.from({ length: COUNT }, (_, n) => ({
    id: `req-${String(n)}`,
    targetId: `t-${String(n)}`,
    canDecide: true,
    requestedAt: n,
  }));
  const rt = {
    userId: 'u-owner',
    hasPermission: () => false,
    limitOf: () => 0,
    colleagueHasPermission: () => false,
    money: { hasPermission: () => false },
    approvals: {
      hasPermission: (id: string) => id === APPROVAL_PERMISSION.use,
      query: async () => ({ rows: requests }),
    },
    query: async (name: string, input: { filter: { ids: readonly string[] }; limit: number }) => {
      // Phones long out for repair elsewhere are counted, not listed.
      if (name === 'lateDays') return { rows: [{ days: 3 }] };
      if (name === 'countTickets') return { rows: [{ count: 0 }] };
      expect(name).toBe('listTickets');
      expect(input.filter.ids.length).toBeLessThanOrEqual(input.limit);
      pages.push(input.filter.ids.length);
      return { rows: input.filter.ids.map((id) => ({ id, ticketNumber: id })) };
    },
  } as unknown as RepairRuntime;
  return { rt, pages };
}

test('the count on Mulai leaves out a request above what this person may allow', () => {
  const asked = [
    { id: 'small', canDecide: true, limitedBy: 'p', countsInDay: true, counted: 40_000 },
    { id: 'large', canDecide: true, limitedBy: 'p', countsInDay: true, counted: 60_000 },
    { id: 'own', canDecide: false, limitedBy: 'p', countsInDay: true, counted: 10_000 },
  ] as unknown as ApprovalRow[];
  expect(
    requestsToAnswer(asked, () => ({ amount: 50_000, byDay: false, perRecord: 50_000 })).map(
      (row) => row.id,
    ),
  ).toEqual(['small']);
  expect(requestsToAnswer(asked, () => ({ amount: 0, byDay: true, perRecord: 50_000 }))).toEqual(
    [],
  );
});

describe('Perlu dicek', () => {
  test('reads the servisan of every request, a page of ids at a time', async () => {
    const { rt, pages } = runtime();
    const attention = await readAttention(rt, 0);
    expect(attention.requests).toHaveLength(COUNT);
    expect(attention.requests.every((row) => row.ticket !== null)).toBe(true);
    expect(pages).toEqual([APPROVALS_VIEW_MAX, APPROVALS_VIEW_MAX, 5]);
  });
});

test('the sidebar counts the requests the page lists, never the person’s own', async () => {
  const { rt } = runtime();
  const asked = [
    { id: 'theirs', targetId: 't-1', canDecide: true, requestedAt: 1 },
    { id: 'own', targetId: 't-2', canDecide: false, requestedAt: 2 },
  ];
  const mine = {
    ...rt,
    approvals: { ...rt.approvals, query: async () => ({ rows: asked }) },
  } as unknown as RepairRuntime;
  expect(await readWaitingHere(mine)).toBe(1);
  expect((await readAttention(mine, 0)).requests).toHaveLength(1);
});

describe('transfers to settle', () => {
  function withInventory(settles: boolean, stages: readonly string[]) {
    const asked: unknown[] = [];
    const { rt } = runtime();
    const inventory = {
      userId: 'u-owner',
      hasPermission: (id: string) => settles && id === INVENTORY_PERMISSION.settleTransfer,
      limitOf: () => 0,
      colleagueHasPermission: () => false,
      query: async (name: string, input: unknown) => {
        expect(name).toBe('listTransfers');
        asked.push(input);
        return { rows: stages.map((stage, n) => ({ id: `tr-${String(n)}`, stage })) };
      },
    };
    return { rt: { ...rt, inventory } as unknown as RepairRuntime, asked };
  }

  test('counts the sent transfers that came over, for whoever settles them', async () => {
    const { rt, asked } = withInventory(true, ['sent', 'over', 'partial', 'over']);
    expect((await readAttention(rt, 0)).transfersOver).toBe(2);
    expect(asked).toEqual([{ direction: 'out', filter: 'open' }]);
  });

  test('tells nobody who cannot settle them', async () => {
    const { rt, asked } = withInventory(false, ['over']);
    expect((await readAttention(rt, 0)).transfersOver).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('attentionTime', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });
  // Local times, so the day boundaries are the device's, as the screen reads them.
  const now = storeTime(2026, 11, 28, 15, 0);

  test('names today and yesterday, then the date without its year, then with it', () => {
    expect(attentionTime(storeTime(2026, 11, 28, 9, 5), now)).toBe('Hari ini 09.05');
    expect(attentionTime(storeTime(2026, 11, 27, 20, 31), now)).toBe('Kemarin 20.31');
    expect(attentionTime(storeTime(2026, 11, 18, 0, 30), now)).toBe('18 Nov 00.\u206030');
    // Another year's date keeps its year, joined to its time as the shorter form is.
    expect(attentionTime(storeTime(2025, 12, 31, 23, 0), now).replace(/\u2060/g, '')).toBe(
      '31 Des 2025\u00A023.00',
    );
  });
});

describe('a store cost its nota does not back', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('reads as its cost with what the nota says, and opens on the nota’s facts', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const group = attention.flagged.find((row) => row.kind === 'nota');
    expect(group?.rows).toHaveLength(1);
    const row = group!.rows[0]!;
    expect(row.entityId).toBe(DEMO_COST_ENTRY_ID);
    expect(row.line.value?.replace(/ /g, ' ')).toBe('−Rp 25.000');
    expect(row.line.note?.replace(/ /g, ' ')).toBe('Total nota Rp 20.000, selisih Rp 5.000');
    // The total is on the row already; the opened record adds the rest.
    expect(row.facts.map((fact) => fact.label)).toEqual(['Tanggal nota', 'Dicatat', 'Oleh']);
    expect(row.photo?.mediaId).toBe(DEMO_COST_NOTA_ID);
    // Its own section, after the cash that came in late and before the counts.
    expect(attentionGroups(attention, DEMO_NOW).map((g) => g.section)).toContain('nota');
  });

  test('a Kasir, who cannot mark it checked, is not shown it', async () => {
    const attention = await readAttention(demoRepairRuntime('counter'), DEMO_NOW);
    expect(attention.flagged.find((row) => row.kind === 'nota')).toBeUndefined();
  });
});

describe('a delivery that came in over its order', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('reads as the part over and by how many, and opens its order', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const group = attention.flagged.find((row) => row.kind === 'order');
    expect(group?.rows).toHaveLength(1);
    const row = group!.rows[0]!;
    expect(row.entityId).toBe(DEMO_OVER_RECEIPT_ID);
    expect(row.line.value).toBe('Lebih 1');
    expect(row.line.on).toMatch(/^PO-.+ · /);
    expect(row.line.note).toBe('Datang satu lagi, katanya susulan');
    expect(row.orderId).toBeDefined();
    expect(row.facts.slice(0, 2)).toEqual([
      { label: 'Dipesan', value: '2' },
      { label: 'Datang', value: '3' },
    ]);
    expect(attentionGroups(attention, DEMO_NOW).map((g) => g.section)).toContain('order');
  });

  test('nobody who cannot mark it checked is shown it', async () => {
    for (const role of ['counter', 'technician'] as const) {
      const attention = await readAttention(demoRepairRuntime(role), DEMO_NOW);
      expect(attention.flagged.find((row) => row.kind === 'order')).toBeUndefined();
    }
  });
});

describe('a priced servisan finished with no repair type', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('reads as the job and its price, then who finished it', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const group = attention.flagged.find((row) => row.kind === 'noRepairType');
    expect(group?.rows).toHaveLength(1);
    const row = group!.rows[0]!;
    expect(row.entityId).toBe('t-9');
    expect(row.line.what).toBe('Port cas longgar');
    expect(row.line.value?.replace(/\u00A0/g, ' ')).toBe('Rp 450.000');
    expect(row.line.meta).toMatch(/^Budi Santoso · /);
    expect(row.facts.map((fact) => fact.label)).toEqual(['Selesai', 'Oleh']);
    expect(attentionGroups(attention, DEMO_NOW).map((g) => g.section)).toContain('noRepairType');
  });

  test('nobody who cannot mark it checked is shown it', async () => {
    for (const role of ['counter', 'technician'] as const) {
      const attention = await readAttention(demoRepairRuntime(role), DEMO_NOW);
      expect(attention.flagged.find((row) => row.kind === 'noRepairType')).toBeUndefined();
    }
  });
});

test('money, stock, a Kiriman and a sale flagged each name the record to open', async () => {
  const { flagged } = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
  const kindOf = (kind: string) =>
    flagged.find((group) => group.kind === kind)?.rows.map((row) => row.record?.kind);
  // The made-up cash records are on made-up servisan the preview does not hold.
  expect(kindOf('paidAfterCancel')).toEqual(['demo.ticket']);
  expect(new Set(kindOf('stock'))).toEqual(new Set([ITEM_RECORD_KIND]));
  expect(new Set(kindOf('rusak'))).toEqual(new Set([ITEM_RECORD_KIND]));
  expect(new Set(kindOf('transferLost'))).toEqual(new Set([TRANSFER_RECORD_KIND]));
  expect(new Set(kindOf('arrivalVoided'))).toEqual(new Set([TRANSFER_RECORD_KIND]));
  const lost = flagged.find((group) => group.kind === 'arrivalVoided')!.rows[0]!;
  expect(lost.record!.id).not.toBe(lost.entityId);
  expect(kindOf('arrivedLate')).toEqual([SALES_DOCUMENT_KIND]);
});

describe('a servisan two devices changed at once', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('every kind the server flags for an owner is listed', () => {
    const flagged = [repairModule, salesModule, purchasingModule, payModule]
      .flatMap((module) => Object.values(module.operations))
      .flatMap(({ conflict }) => (conflict?.severity === 'significant' ? [conflict.key] : []));
    expect([...new Set(flagged)].sort()).toEqual([...TWO_DEVICE_KEYS].sort());
  });

  test('names both changes, who made them, and where it ended up', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const [row, ...rest] = attention.flagged.find((group) => group.kind === 'twoDevices')!.rows;
    expect(rest).toEqual([]);
    expect(row!.ticketId).toBe('t-6');
    expect(row!.line.what).toBe('Servisan dibatalkan dan mulai dikerjakan');
    expect(row!.line.note).toBe(
      'Dua perangkat mengubahnya tanpa saling tahu. Sekarang: Sudah diambil.',
    );
    expect(row!.line.meta).toMatch(/^Yosua .*, Budi Santoso · /);
    expect(row!.facts.map((fact) => fact.label)).toEqual(['Yosua Wonda', 'Budi Santoso']);
    expect(row!.facts[1]!.value.replace(/\u00A0/g, ' ')).toMatch(/^Mulai dikerjakan · /);
  });
});

describe('an accessory taken off a servisan', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('reads as what was removed, why, and who removed it', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const group = attention.flagged.find((row) => row.kind === 'accessory');
    expect(group?.rows).toHaveLength(1);
    const row = group!.rows[0]!;
    expect(row.entityId).toBe('t-2');
    expect(row.line.what).toBe('Casing');
    expect(row.line.note).toBe('Casing dibawa pulang pelanggan');
    expect(row.line.meta).toMatch(/^Siti Rahayu · /);
    expect(row.facts.map((fact) => fact.label)).toEqual(['Dihapus', 'Oleh']);
    expect(attentionGroups(attention, DEMO_NOW).map((g) => g.section)).toContain('accessory');
  });

  test('nobody who cannot mark it checked is shown it', async () => {
    for (const role of ['counter', 'technician'] as const) {
      const attention = await readAttention(demoRepairRuntime(role), DEMO_NOW);
      expect(attention.flagged.find((row) => row.kind === 'accessory')).toBeUndefined();
    }
  });
});

describe('a cash-out asked of a store owner', () => {
  test('is answered in Perlu dicek itself, naming its kind, drawer and amount', async () => {
    const rt = demoRepairRuntime('counter');
    await rt.approvals.run('requestApproval', {
      kind: MONEY_APPROVAL_KIND.cashOut,
      input: {
        entryId: '01920000-0000-7000-8000-00000000cb01',
        kind: 'expense',
        amount: 800_000,
        reason: 'Ganti kaca etalase',
        drawer: CASH_ACCOUNT,
        account: null,
        category: null,
      },
      reason: 'Ganti kaca etalase',
    });
    rt.actAs('owner');
    const attention = await readAttention(rt, DEMO_NOW);
    const item = attention.requests.find(
      (row) => row.request.kind === MONEY_APPROVAL_KIND.cashOut && row.request.status === 'waiting',
    )!;
    expect(answersInPlace(item.request)).toBe(true);
    const described = describeAttentionRequest(item);
    // The store's one drawer keeps its built-in name, so it reads in the sentence.
    const from = item.places?.from ?? '';
    expect(from).toBe(tm('money.cashOut.fromCash'));
    const kind = tm('money.moveKind.expense');
    expect(described.title).toBe(kind);
    expect(described.amount).toBe(formatMoney(800_000));
    const book = (await rt.money.query('cashDrawer', { drawer: CASH_ACCOUNT })).rows[0]!;
    expect(book.expected).toBeGreaterThan(800_000);
    // What it is for, and what its asker had already spent on the store day it was asked.
    expect(item.places?.category).toBe('other');
    expect(described.notes).toEqual([
      tm('money.cashOut.category', { category: tm('money.category.other') }),
      from,
      tm('money.cashOut.spentBefore', {
        name: item.request.requestedByName!,
        amount: formatMoney(item.places?.spentBefore ?? -1),
      }),
      tm('money.cashOut.drawerNow', { amount: formatMoney(book.expected) }),
    ]);
    const line = attentionGroups(attention, DEMO_NOW)
      .find((group) => group.section === 'requests')!
      .items.find((row) => row.id === item.request.id)!.line;
    // On a drawer, not on a servisan the device cannot find.
    expect(line.on).toBe(`${kind} · ${tm('money.category.other')} · ${from}`);
  });

  test('warns when the drawer holds less than is asked', () => {
    const row = {
      kind: MONEY_APPROVAL_KIND.cashOut,
      amount: 600_000,
      input: { kind: 'withdrawal', amount: 600_000, drawer: CASH_ACCOUNT },
    } as unknown as ApprovalRow;
    const notes = (holds: number) =>
      describeRepairApproval(row, { from: null, to: null, category: null, holds }).notes;
    expect(notes(600_000)).toEqual([
      tm('money.cashOut.drawerNow', { amount: formatMoney(600_000) }),
    ]);
    expect(notes(599_999)).toEqual([
      tm('money.cashOut.aboveDrawer', { amount: formatMoney(599_999) }),
    ]);
  });

  test('says what the asker already spent that day', () => {
    const row = {
      requestedByName: 'Rina',
      kind: MONEY_APPROVAL_KIND.cashOut,
      amount: 600_000,
      input: { kind: 'expense', amount: 600_000, drawer: CASH_ACCOUNT },
    } as unknown as ApprovalRow;
    const notes = (spentBefore: number) =>
      describeRepairApproval(row, { from: null, to: null, category: null, spentBefore }).notes;
    expect(notes(0)).toEqual([tm('money.cashOut.spentNone', { name: 'Rina' })]);
    expect(notes(150_000)).toEqual([
      tm('money.cashOut.spentBefore', { name: 'Rina', amount: formatMoney(150_000) }),
    ]);
  });

  test('whoever gives kasbon but takes no payments still reads the list with one waiting', async () => {
    const { rt } = runtime();
    const kasbon = {
      id: 'k-1',
      kind: 'pay.advance',
      status: 'waiting',
      targetId: 'u-siti',
      amount: 100_000,
      counted: 100_000,
      requestedAt: 0,
      canDecide: true,
      input: { account: 'cash', installment: 50_000 },
    };
    const refusing = {
      ...rt,
      approvals: { ...rt.approvals, query: async () => ({ rows: [kasbon] }) },
      money: {
        ...rt.money,
        hasPermission: () => false,
        query: async (name: string) => {
          throw new Error(`may not read ${name}`);
        },
      },
      pay: {
        hasPermission: () => false,
        query: async () => ({ rows: [{ balance: 0, advances: [], repayments: [] }] }),
      },
    } as unknown as RepairRuntime;
    const { requests } = await readAttention(refusing, 0);
    expect(requests.map((row) => row.request.id)).toEqual(['k-1']);
  });

  test('a kasbon is answered in place too; a servisan request opens its servisan', () => {
    expect(answersInPlace({ kind: 'pay.advance', targetType: 'user' })).toBe(true);
    expect(answersInPlace({ kind: 'repair.discount', targetType: 'repair.ticket' })).toBe(false);
  });

  test('a payment asked to be cancelled is answered on its servisan, or in place on a sale', () => {
    const kind = MONEY_APPROVAL_KIND.voidPayment;
    expect(answersInPlace({ kind, targetType: 'repair.ticket' })).toBe(false);
    expect(answersInPlace({ kind, targetType: 'sales.sale' })).toBe(true);
    const row = {
      kind,
      targetType: 'sales.sale',
      amount: 50_000,
      counted: 50_000,
      input: {},
      subject: { label: 'J-K7Q-0004', lines: [] },
    } as unknown as ApprovalRow;
    expect(describeRepairApproval(row).notes).toEqual(['J-K7Q-0004']);
    expect(describeRepairApproval({ ...row, targetType: 'repair.ticket' }).notes).toEqual([]);
  });
});

describe('a cancel charging less than its record shows', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  /** One flagged cancel on servisan `t-1`, finished (Selesai) or not, at Rp 50.000. */
  function flagged(finished: boolean): RepairRuntime {
    const summary = {
      id: 't-1',
      ticketNumber: 'K7Q-0001',
      deviceBrand: 'Samsung',
      deviceModel: 'A14',
      customerName: 'Yohanis',
      complaint: 'Layar retak',
      quoteTotal: 750_000,
      cancelFee: 50_000,
      unrepairableReason: null,
      updatedAt: 0,
    };
    const events = [
      {
        id: 'e-1',
        kind: 'repair.work_started',
        actorId: 'u-budi',
        actorName: 'Budi',
        at: 1,
        detail: {},
      },
      ...(finished
        ? [
            {
              id: 'e-2',
              kind: 'repair.marked_repaired',
              actorId: 'u-budi',
              actorName: 'Budi',
              at: 2,
              detail: {},
            },
          ]
        : []),
      {
        id: 'e-3',
        kind: 'repair.work_started',
        actorId: 'u-budi',
        actorName: 'Budi',
        at: 3,
        detail: {},
      },
      {
        id: 'e-4',
        kind: 'repair.ticket_cancelled',
        actorId: 'u-mgr',
        actorName: 'Manajer Ani',
        at: 4,
        detail: {},
      },
    ];
    const queries: Record<string, unknown[]> = {
      listTickets: [summary],
      cancelFees: [{ beforeWork: 25_000, afterWork: 100_000, unrepairable: 0 }],
      getTicket: [
        { ...summary, outcome: 'cancelled', workStarted: true, claimOfTicketId: null, events },
      ],
    };
    return {
      userId: 'u-owner',
      hasPermission: () => true,
      query: async (name: string) => ({ rows: queries[name] ?? [] }),
      conflicts: {
        userId: 'u-owner',
        hasPermission: () => true,
        query: async (_name: string, input: { conflictKey: string }) => ({
          rows:
            input.conflictKey === 'repair_ticket.cancel_fee_low'
              ? [{ id: 'c-1', entityId: 't-1', opAId: 'e-4', detectedAt: 5, authors: ['u-mgr'] }]
              : [],
        }),
      },
    } as unknown as RepairRuntime;
  }

  test('a finished servisan reads against its price, after its work was reopened', async () => {
    const { readCancelFeesLow } = await import('../src/repair/below-list-flags.js');
    const rt = flagged(true);
    const [low] = (await readCancelFeesLow(rt, rt.conflicts))!;
    expect(low).toMatchObject({ fee: 50_000, base: 750_000, finished: true, by: 'Manajer Ani' });
  });

  test('an unfinished one reads against the store fee for work started', async () => {
    const { readCancelFeesLow } = await import('../src/repair/below-list-flags.js');
    const rt = flagged(false);
    const [low] = (await readCancelFeesLow(rt, rt.conflicts))!;
    expect(low).toMatchObject({ fee: 50_000, base: 100_000, finished: false, at: 4 });
  });
});

describe('a request with no servisan', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    registerSalesCatalog({ id: salesIdCatalog, en: salesEnCatalog });
  });

  test('a sale discount names the sale, not a missing servisan', () => {
    const attention = {
      requests: [
        {
          request: {
            id: 'req-1',
            kind: SALES_APPROVAL_KIND.discount,
            targetId: 'cart-1',
            targetName: null,
            subject: null,
            input: { total: 35_000 },
            amount: 10_000,
            reason: 'Pelanggan langganan',
            requestedByName: 'Maria Kambu',
            requestedAt: DEMO_NOW,
            canDecide: true,
          },
          ticket: null,
          places: null,
        },
      ],
      flagged: [],
      margins: [],
    } as unknown as Parameters<typeof attentionGroups>[0];
    const row = attentionGroups(attention, DEMO_NOW)[0]!.items[0]!;
    expect(row.line.on?.replace(/ /g, ' ')).toBe('Penjualan Rp 35.000');
  });

  test('a sale return names the sale and each piece coming back', () => {
    const attention = {
      requests: [
        {
          request: {
            id: 'req-2',
            kind: SALES_APPROVAL_KIND.return,
            targetId: 'sale-1',
            targetName: null,
            subject: {
              label: 'J-K7Q-0012',
              lines: [
                { name: 'Tempered glass', qty: 1, damaged: true },
                { name: 'Softcase', qty: 2, damaged: false },
              ],
            },
            input: { lines: [{ qty: 1 }, { qty: 2 }] },
            amount: 35_000,
            reason: 'Retak di sudut',
            requestedByName: 'Maria Kambu',
            requestedAt: DEMO_NOW,
            canDecide: true,
          },
          ticket: null,
          places: null,
        },
      ],
      flagged: [],
      margins: [],
    } as unknown as Parameters<typeof attentionGroups>[0];
    const row = attentionGroups(attention, DEMO_NOW)[0]!.items[0]!;
    expect(row.line.on).toBe(
      'Retur 3 barang dari J-K7Q-0012 · 1 × Tempered glass, rusak · 2 × Softcase',
    );
  });
});

describe('pieces that went into Rusak', () => {
  test('from a sale they name the sale and why the customer brought them back', async () => {
    const rt = demoRepairRuntime('owner');
    const inventory = rt.inventory!;
    const query = inventory.query.bind(inventory) as (name: string, input: never) => Promise<never>;
    Object.assign(inventory, {
      query: async (name: string, input: never) => {
        const page = (await query(name, input)) as { rows: object[] };
        if (name !== 'movementsById') return page;
        const sold = { kind: 'sold', useKind: 'sale', useLabel: 'J-0031', note: 'Layar bergaris' };
        return { ...page, rows: page.rows.map((row) => ({ ...row, ...sold })) };
      },
    });
    const attention = await readAttention(rt, DEMO_NOW);
    const row = attention.flagged.find((section) => section.kind === 'rusak')!.rows[0]!;
    expect(row.line.on).toContain('Dikembalikan dari J-0031');
    expect(row.line.note).toBe('Layar bergaris');
  });
});

describe('cash differences to settle', () => {
  function withDrawers(settles: boolean, counts: Record<string, readonly unknown[]>) {
    const { rt } = runtime();
    const money = {
      hasPermission: (id: string) => settles && id === MONEY_PERMISSION.adjustCash,
      query: async (name: string, input: { drawer?: string }) => {
        if (name === 'drawers') {
          return { rows: Object.keys(counts).map((ref) => ({ ref, active: true })) };
        }
        expect(name).toBe('cashDrawer');
        return { rows: [{ expected: 0, counts: counts[input.drawer!] ?? [] }] };
      },
    };
    return { ...rt, money } as unknown as RepairRuntime;
  }
  const off = { id: 'c-1', difference: -10_000, opening: 0, settled: 0 };
  const settled = { id: 'c-2', difference: 15_000, opening: 0, settled: 15_000 };
  const exact = { id: 'c-3', difference: 0, opening: 0, settled: 0 };
  const opening = { id: 'c-4', difference: 500_000, opening: 500_000, settled: 0 };

  test('counts each drawer whose last count is off and not settled, for whoever settles it', async () => {
    const rt = withDrawers(true, { cash: [off], 'drawer:2': [settled], 'drawer:3': [exact] });
    const attention = await readAttention(rt, 0);
    expect(attention.kasDifference).toBe(1);
    expect(attentionCount('kasDifference', attention, 0)).toBe(1);
    expect(attention.kasDifferenceAmount).toBe(10_000);
  });

  test('opening money still to confirm is its own row, never a difference', async () => {
    const attention = await readAttention(withDrawers(true, { cash: [opening] }), 0);
    expect(attention.kasDifference).toBe(0);
    expect(attention.kasOpening).toBe(1);
  });

  test('is not asked of someone who cannot settle a difference', async () => {
    const attention = await readAttention(withDrawers(false, { cash: [off] }), 0);
    expect(attention.kasDifference).toBeNull();
  });
});

describe('bon to follow up', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('each customer reads with what is overdue and how late, a state with nothing to check', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    expect(attention.bon).toHaveLength(1);
    const group = attentionGroups(attention, DEMO_NOW).find((g) => g.section === 'bon');
    const line = group!.items[0]!.line;
    expect(line.what).toBe('Yulianus Wenda');
    expect(line.value).toBe(formatMoney(350_000));
    expect(line.note).toMatch(/^Lewat jatuh tempo \d+ hari$/);
    expect(line.noteWarns).toBe(true);
    // Nothing to mark checked: it leaves once paid back.
    expect('flagged' in group!.items[0]!).toBe(false);
    expect(attentionEmpty(attention, 0)).toBe(false);
  });

  test('a Kasir, who does not keep customers’ terms, is not shown it', async () => {
    const attention = await readAttention(demoRepairRuntime('counter'), DEMO_NOW);
    expect(attention.bon).toBeNull();
  });
});
