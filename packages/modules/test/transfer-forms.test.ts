import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { settleCountSet, settleStart } from '../src/inventory/transfers/form.js';
import type { TransferDetailRow } from '../src/inventory/transfers/queries.js';
import { requestLines } from '../src/inventory/transfers/request-forms.js';
import type { StockRequestRow } from '../src/inventory/transfers/requests.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

/** A Kiriman whose 4 LCDs never arrived. */
const MISSING = {
  stage: 'missing',
  lines: [{ itemId: 'lcd', name: 'LCD Redmi Note 10', sent: 4, arrived: 0, missing: 4 }],
} as unknown as TransferDetailRow;

describe('Selesaikan kiriman', () => {
  test('writing off what opened as all back lowers what goes back, instead of staying at 0', () => {
    const start = settleStart(MISSING);
    expect(start.back).toEqual({ lcd: 4 });
    const lost = settleCountSet(MISSING, start, 'lost', 'lcd', 4);
    expect(lost.lost).toEqual({ lcd: 4 });
    expect(lost.back).toEqual({ lcd: 0 });
    const split = settleCountSet(MISSING, lost, 'back', 'lcd', 1);
    expect(split).toMatchObject({ back: { lcd: 1 }, lost: { lcd: 3 } });
    // Never beyond what is missing, nor below zero.
    expect(settleCountSet(MISSING, start, 'lost', 'lcd', 9).lost).toEqual({ lcd: 4 });
    expect(settleCountSet(MISSING, start, 'back', 'lcd', -2).back).toEqual({ lcd: 0 });
  });
});

describe('a request from another store', () => {
  const row: StockRequestRow = {
    id: 'r1',
    direction: 'in',
    storeId: 'gudang',
    fromStoreId: 'toko',
    lineCount: 1,
    qty: 4,
    note: null,
    createdAt: Date.UTC(2026, 11, 13, 6, 0),
    createdByName: null,
    closedAs: 'sent',
    closedAt: Date.UTC(2026, 11, 13, 7, 0),
    closedByName: null,
    closeReason: null,
    transferId: 't1',
  };

  test('names no one this device does not know, rather than "oleh" and nothing', () => {
    const lines = requestLines(row);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toMatch(/oleh\s*$/);
    expect(requestLines({ ...row, createdByName: 'Sari Mandacan' })[0]).toMatch(
      /oleh Sari Mandacan$/,
    );
  });
});
