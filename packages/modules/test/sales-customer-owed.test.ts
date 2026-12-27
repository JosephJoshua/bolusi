import { registerMoneyCatalog } from '../src/money/i18n.js';
import moneyEn from '../src/money/i18n/en.json' with { type: 'json' };
import moneyId from '../src/money/i18n/id.json' with { type: 'json' };
import { initI18n, keepCodeWhole } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { bonDueAt } from '../src/sales/bon-due.js';
import { MONEY_PERMISSION } from '../src/money/constants.js';
import enMoneyCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idMoneyCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import {
  customerBill,
  owedBackLine,
  owedLine,
  theirDebts,
  type CustomerDebt,
} from '../src/sales/customer-owed.js';
import { billDocument } from '../src/sales/bill-document.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: moneyId, en: moneyEn });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
});

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16, 3);

function debt(over: Partial<CustomerDebt>): CustomerDebt {
  return {
    documentKind: 'sales.sale',
    documentId: 'd',
    documentLabel: 'J-K7Q-0042',
    balance: 50_000,
    since: NOW - 3 * DAY,
    awaiting: null,
    customer: 'Yakobus Mandowen',
    dueOn: null,
    ...over,
  };
}

const dueIn = (days: number) => ({ dueOn: bonDueAt(NOW - 3 * DAY, days) });

describe('a customer debt as their page lists it', () => {
  test('a bon from before Bolusi that fell due before a sale is paid first, though entered later', () => {
    const sale = debt({ documentId: 'sale', since: NOW - 3 * DAY });
    const opening = {
      ...sale,
      documentKind: 'sales.opening_bon',
      documentId: 'opening',
      since: NOW - DAY,
    };
    const listed = theirDebts(
      [sale, opening].map((row) => ({ ...row, customer: null })),
      [
        { documentKind: sale.documentKind, documentId: 'sale', dueOn: null },
        { documentKind: opening.documentKind, documentId: 'opening', dueOn: NOW - 9 * DAY },
      ],
      new Set(),
      'Yakobus Mandowen',
    );
    expect(listed.map((row) => row.documentId)).toEqual(['opening', 'sale']);
  });

  test('a sale on bon falls due on its day and opens its sale', () => {
    const line = owedLine(debt(dueIn(14)), NOW);
    expect(line).toMatchObject({
      label: `Bon ${keepCodeWhole('J-K7Q-0042')}`,
      overdue: false,
      saleId: 'd',
    });
    expect(owedLine(debt(dueIn(2)), NOW).overdue).toBe(true);
  });

  test('a bon from before Bolusi falls due on its own day and opens nothing', () => {
    const opening = debt({
      documentKind: 'sales.opening_bon',
      documentLabel: 'Bon sebelum Bolusi',
      dueOn: NOW - DAY,
    });
    expect(owedLine(opening, NOW)).toMatchObject({
      label: 'Bon sebelum Bolusi',
      overdue: true,
      saleId: null,
      ticketId: null,
    });
  });

  test('a servisan on bon falls due like any bon', () => {
    const repair = debt({ documentKind: 'repair.ticket', documentLabel: 'K7Q-0010' });
    expect(owedLine({ ...repair, ...dueIn(2) }, NOW).overdue).toBe(true);
    // An owner's one-off word has no day to pay by.
    expect(owedLine(repair, NOW).overdue).toBe(false);
  });

  test('a bon is on time all of the day it falls due, at the store', () => {
    // Noon at the store (WIT, UTC+9), taken three days ago for three days.
    expect(owedLine(debt(dueIn(3)), NOW).overdue).toBe(false);
    const midnight = Date.UTC(2026, 11, 16, 15);
    expect(owedLine(debt(dueIn(3)), midnight - 2).overdue).toBe(false);
    expect(owedLine(debt(dueIn(3)), midnight).overdue).toBe(true);
  });

  test('Titipan spent past what was in it is owed with no due date', () => {
    const short = debt({ documentKind: 'customer_deposit', documentLabel: 'Titipan' });
    expect(owedLine(short, NOW)).toMatchObject({
      label: 'Kekurangan titipan',
      overdue: false,
      saleId: null,
    });
  });

  test('the WhatsApp bill names each debt, with a due date only where one applies', () => {
    const bill = customerBill(
      { name: 'Yakobus', phone: '0813-4455-6677' },
      [
        debt(dueIn(14)),
        debt({
          documentKind: 'sales.opening_bon',
          documentId: 'o',
          documentLabel: 'Bon sebelum Bolusi',
          dueOn: NOW + DAY,
        }),
        debt({ documentKind: 'customer_deposit', documentId: 'c', documentLabel: 'Titipan' }),
      ],
      null,
      [{ bank: 'BCA', number: '1234567890', holder: 'Bolusi Cell' }],
    );
    const lines = bill!.text.split('\n');
    expect(lines[1]).toMatch(/^- Bon J-K7Q-0042: Rp 50\.000, jatuh tempo /);
    // A message is read later: its due day is a full date, even tomorrow's.
    expect(lines[2]).toMatch(/^- Bon sebelum Bolusi: Rp 50\.000, jatuh tempo 17\/12\/2026$/);
    expect(lines[3]).toBe('- Kekurangan titipan: Rp 50.000');
    expect(lines[4]).toBe('Total: Rp 150.000');
    expect(lines[5]).toBe('Transfer ke BCA\u00a01234567890 a.n.\u00a0Bolusi Cell');
  });
});

describe('money the store owes a customer back', () => {
  const credit = debt({
    documentKind: 'repair.ticket',
    documentLabel: 'K7Q-0010',
    balance: -150_000,
  });
  const may =
    (...held: string[]) =>
    (id: string) =>
      held.includes(id);

  test('opens giving it back in Kas for who may, and only the board for who may not', () => {
    const line = owedBackLine(credit, may(MONEY_PERMISSION.receive));
    expect(line).toMatchObject({
      label: `Servisan ${keepCodeWhole('K7Q-0010')}`,
      amount: 150_000,
      note: null,
      inKas: { kind: 'refund', target: { document: { id: 'd', label: 'K7Q-0010' } } },
    });
    expect(owedBackLine(credit, may()).inKas).toBeNull();
  });

  test('waits for an owner while its payment may be recorded twice', () => {
    const twice = { ...credit, awaiting: 'paidTwice' as const };
    const line = owedBackLine(twice, may(MONEY_PERMISSION.receive));
    expect(line.note).toContain('dua kali');
    expect(line.inKas).toBeNull();
    expect(
      owedBackLine(twice, may(MONEY_PERMISSION.receive, MONEY_PERMISSION.refund)).inKas,
    ).not.toBeNull();
  });
});

test('the printed bill lists every debt, the total and where to transfer it', () => {
  const doc = billDocument(
    { name: 'Konter Mandiri', phone: null },
    [
      debt({ documentId: 'a', balance: 50_000, dueOn: NOW - DAY }),
      debt({ documentId: 'b', documentLabel: 'J-K7Q-0050', balance: 125_000 }),
    ],
    [{ bank: 'BCA', number: '1234567890', holder: 'Bolusi Cell' }],
    NOW,
    { name: 'Toko Sorong Kota', lines: [], logo: null },
  );
  const text = JSON.stringify(doc).replaceAll('\u00a0', ' ');
  for (const said of [
    'Konter Mandiri',
    'J-K7Q-0042',
    'J-K7Q-0050',
    '13/12/2026',
    '15/12/2026',
    'Rp 175.000',
    '1234567890',
  ]) {
    expect(text).toContain(said);
  }
});

test('a bon from before Bolusi prints its due day only, not the day it was entered', () => {
  const doc = billDocument(
    { name: 'Konter Mandiri', phone: '081234567890' },
    [
      debt({ documentId: 'a', documentKind: 'sales.opening_bon', dueOn: NOW - 40 * DAY }),
      debt({ documentId: 'b', documentLabel: 'J-K7Q-0050', since: NOW - 5 * DAY }),
    ],
    [],
    NOW,
    { name: 'Toko Sorong Kota', lines: [], logo: null },
  );
  const text = JSON.stringify(doc);
  expect(text).not.toContain('13/12/2026');
  expect(text).toContain('06/11/2026');
  expect(text).toContain('11/12/2026');
});
