// Names and numbers that open their record: what opens where (src/repair/record-kinds.tsx), and who
// each Kas record's money went to or came from (src/repair/money-parties.tsx).
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { MOVEMENT_RECORD } from '../src/inventory/constants.js';
import { DEPOSIT_DOCUMENT_KIND } from '../src/money/constants.js';
import { entryLink, type PartyEntry } from '../src/money/kas.js';
import { BOOKING_RECORD_KIND, CUSTOMER_RECORD_KIND } from '../src/repair/everywhere.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
import { moneyParties } from '../src/repair/money-parties.js';
import type { Place } from '../src/repair/place-map.js';
import { everywhereSources, recordOpener } from '../src/repair/record-kinds.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND } from '../src/sales/constants.js';
import { byNumber } from '../src/screen-kit/everywhere.js';
import { PERSON_RECORD_KIND } from '../src/screen-kit/record-opener.js';

type Answers = Readonly<Record<string, readonly unknown[]>>;
/** A module's port that answers the queries given and refuses every other. */
const port = (answers: Answers) => ({
  hasPermission: () => true,
  query: (name: string) =>
    name in answers
      ? Promise.resolve({ rows: answers[name], nextCursor: null })
      : Promise.reject(new Error('PERMISSION_DENIED')),
});
const runtimeOf = (modules: { repair?: Answers } & Record<string, unknown>): RepairRuntime =>
  ({ ...port(modules.repair ?? {}), ...modules }) as unknown as RepairRuntime;

const EVERYWHERE: readonly Place[] = [
  { key: 'sell', sections: ['history', 'customers'] },
  { key: 'repair', sections: ['board', 'bookings'] },
  { key: 'items', sections: ['stock', 'orders', 'transfers', 'opname'] },
  { key: 'team', sections: ['pay'] },
];

describe('what opens a record', () => {
  test('a person is offered only the records of places they have', () => {
    const counter = recordOpener([{ key: 'repair', sections: ['board'] }], {}, () => undefined);
    expect([...counter.kinds].sort()).toEqual(
      [REPAIR_DOCUMENT_KIND, MOVEMENT_RECORD.ticket].sort(),
    );
    const noBuying = recordOpener(
      EVERYWHERE,
      { purchasing: { hasPermission: () => false } as never },
      () => undefined,
    );
    expect(noBuying.kinds).toContain(PERSON_RECORD_KIND);
    expect(noBuying.kinds).not.toContain(MOVEMENT_RECORD.receipt);
  });

  test('a Titipan opens its customer, a delivery its order', async () => {
    const opened: unknown[] = [];
    const { open } = recordOpener(
      EVERYWHERE,
      {
        purchasing: port({ receiptOrders: [{ receiptId: 'r-1', orderId: 'po-1' }] }) as never,
      },
      (record) => opened.push(record),
    );
    open({ kind: DEPOSIT_DOCUMENT_KIND, id: 'c-1', at: 5 });
    open({ kind: MOVEMENT_RECORD.receipt, id: 'r-1', at: 5 });
    open({ kind: SALES_DOCUMENT_KIND, id: 's-1', at: 7 });
    // Only the delivery is looked up first.
    expect(opened).toHaveLength(2);
    await vi.waitFor(() => expect(opened).toHaveLength(3));
    expect(opened).toEqual(
      expect.arrayContaining([
        { kind: CUSTOMER_RECORD_KIND, id: 'c-1', at: 5 },
        { kind: 'purchasing.order', id: 'po-1', at: 5 },
        { kind: SALES_DOCUMENT_KIND, id: 's-1', at: 7 },
      ]),
    );
  });
});

describe('a record with no page of its own', () => {
  test('a claim opens its sale on the day it sold, an answer its return', async () => {
    const opened: unknown[] = [];
    const { open } = recordOpener(
      EVERYWHERE,
      {
        purchasing: port({ answeredReturn: [{ returnId: 'rt-1' }] }) as never,
        sales: port({ claimedSale: [{ saleId: 's-1', soldAt: 3 }] }) as never,
      },
      (record) => opened.push(record),
    );
    open({ kind: MOVEMENT_RECORD.warranty, id: 'cl-1', at: 9 });
    open({ kind: MOVEMENT_RECORD.returnReplaced, id: 'a-1', at: 9 });
    open({ kind: MOVEMENT_RECORD.returnRefused, id: 'a-2', at: 9 });
    await vi.waitFor(() => expect(opened).toHaveLength(3));
    expect(opened).toEqual(
      expect.arrayContaining([
        { kind: SALES_DOCUMENT_KIND, id: 's-1', at: 3 },
        { kind: MOVEMENT_RECORD.supplierReturn, id: 'rt-1', at: 9 },
      ]),
    );
  });

  test('a stock count and a booking open only where those sections show', () => {
    const { kinds } = recordOpener(EVERYWHERE, {}, () => undefined);
    expect(kinds).toEqual(expect.arrayContaining([MOVEMENT_RECORD.opname, BOOKING_RECORD_KIND]));
    const board = recordOpener([{ key: 'repair', sections: ['board'] }], {}, () => undefined).kinds;
    expect(board).not.toContain(BOOKING_RECORD_KIND);
    expect(board).not.toContain(MOVEMENT_RECORD.opname);
  });
});

describe('the one search', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
  });
  const keys = (places: readonly Place[]): string[] => {
    const runtime = runtimeOf({ inventory: port({}), purchasing: port({}) });
    return everywhereSources(places, runtime, port({}) as never).map((source) => source.key);
  };

  test('it looks in every place this person has, and in no other', () => {
    expect(keys([{ key: 'repair', sections: ['board'] }])).toEqual(['repair.tickets']);
    // Gudang takes in no servisan, and still finds its buyers.
    expect(
      keys([
        { key: 'sell', sections: ['sale', 'quotes', 'history', 'customers'] },
        { key: 'items', sections: ['stock', 'transfers'] },
      ]),
    ).toEqual([
      'repair.customers',
      'sales.sales',
      'sales.quotes',
      'inventory.items',
      'inventory.transfers',
    ]);
    expect(keys(EVERYWHERE)).toContain('purchasing.bills');
  });

  test('words are never asked of the records found by number', async () => {
    const asked: string[] = [];
    const find = byNumber((typed) => {
      asked.push(typed);
      return Promise.resolve([]);
    });
    for (const text of ['lcd', 'Redmi 12', 'k7', '7', 'k7q-0012']) await find(text);
    expect(asked).toEqual(['K7', 'K7Q0012']);
  });
});

describe('who a Kas record is with', () => {
  const entry = (id: string, more: Partial<PartyEntry>): PartyEntry => ({
    id,
    kind: 'payment_received',
    subKind: null,
    documentKind: null,
    documentId: null,
    ...more,
  });
  const ENTRIES = [
    entry('e-servisan', { documentKind: REPAIR_DOCUMENT_KIND, documentId: 't-1' }),
    entry('e-bon', { documentKind: OPENING_BON_DOCUMENT_KIND, documentId: 'b-1' }),
    entry('e-supplier', { kind: 'supplier_paid' }),
    entry('e-gudang', { kind: 'gudang_paid' }),
    entry('e-kasbon', { kind: 'kasbon_granted' }),
    entry('e-bonus', { kind: 'salary_paid' }),
    entry('e-outside', { kind: 'cash_moved', subKind: 'expense' }),
  ];
  const person = (id: string) => ({ id, userId: 'u-1', name: 'Maria' });
  const all = runtimeOf({
    repair: {
      listTickets: [{ id: 't-1', customerName: 'Ibu Ani' }],
      outsidePayments: [
        { entryId: 'e-outside', technician: 'Pak Budi', ticketId: 't-2', ticketNumber: 'K7Q-0002' },
      ],
    },
    sales: port({ openingBonCustomers: [{ bonId: 'b-1', customerId: 'c-1', name: 'Pak Yos' }] }),
    purchasing: {
      ...port({
        paymentParties: [
          { id: 'e-supplier', kind: 'supplier', partyId: 'sup-1', name: 'Sumber Jaya' },
          { id: 'e-gudang', kind: 'gudang', partyId: 'g-1', name: null },
        ],
      }),
      gudangs: () => Promise.resolve([{ id: 'g-1', name: 'Gudang Sorong' }]),
    },
    pay: port({
      kasbonPeople: [person('e-kasbon')],
      paidPeople: [person('e-bonus')],
    }),
  });

  test('each record names the other side, and opens it', async () => {
    const parties = await moneyParties(all, ENTRIES);
    expect(Object.fromEntries([...parties].map(([id, one]) => [id, one.name]))).toEqual({
      'e-servisan': 'Ibu Ani',
      'e-bon': 'Pak Yos',
      'e-supplier': 'Sumber Jaya',
      'e-gudang': 'Gudang Sorong',
      'e-kasbon': 'Maria',
      'e-bonus': 'Maria',
      'e-outside': 'Pak Budi',
    });
    const opened: unknown[] = [];
    const opener = recordOpener(
      EVERYWHERE,
      { purchasing: { hasPermission: () => true } as never },
      ({ kind, id }) => opened.push([kind, id]),
    );
    const link = (id: string, documentLabel: string | null = null) => {
      const one = ENTRIES.find((row) => row.id === id)!;
      return entryLink({ ...one, documentLabel, createdAt: 5 }, parties.get(id), opener);
    };
    expect(link('e-servisan', 'K7Q-0001')?.label).toBe('K7Q-0001');
    expect(link('e-outside')?.label).toBe('K7Q-0002');
    expect(link('e-bon')?.label).toBe('Pak Yos');
    expect(link('e-gudang')).toBeNull();
    for (const id of ['e-outside', 'e-bon', 'e-supplier', 'e-kasbon']) link(id)?.open();
    expect(opened).toEqual([
      [REPAIR_DOCUMENT_KIND, 't-2'],
      [CUSTOMER_RECORD_KIND, 'c-1'],
      ['purchasing.supplier', 'sup-1'],
      [PERSON_RECORD_KIND, 'u-1'],
    ]);
  });

  test('what a reader may not see is not even asked for, so no attempt is written down', async () => {
    const asked: string[] = [];
    const closed = {
      hasPermission: () => false,
      query: (name: string) => {
        asked.push(name);
        return Promise.reject(new Error('PERMISSION_DENIED'));
      },
    };
    const counter = runtimeOf({
      repair: { listTickets: [{ id: 't-1', customerName: 'Ibu Ani' }] },
      purchasing: { ...closed, gudangs: () => Promise.resolve([]) },
      pay: closed,
    });
    expect([...(await moneyParties(counter, ENTRIES)).keys()]).toEqual(['e-servisan']);
    expect(asked).toEqual([]);
  });
});
