// Checking a photographed count sheet or nota on the phone: a marked row's boxes stay open while a
// number is typed, though its first digit already settles the row.
import { initI18n } from '@bolusi/i18n';
import idInventory from '@bolusi/modules/inventory/i18n/id.json';
import enInventory from '@bolusi/modules/inventory/i18n/en.json';
import {
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  SheetScanStep,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/screens';
import idPurchasing from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasing from '@bolusi/modules/purchasing/i18n/en.json';
import {
  PurchasingRuntimeProvider,
  ReceiveStep,
  registerPurchasingCatalog,
  type PurchasingRuntime,
} from '@bolusi/modules/purchasing/screens';
import { LeftAsProvider } from '@bolusi/modules/screen-kit';
import type { ComponentProps } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

import { fire } from '../../../../../packages/ui/test/render.js';
import { press, render, settle, text, type } from '../../../test/repair-support.js';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventory, en: enInventory });
  registerPurchasingCatalog({ id: idPurchasing, en: enPurchasing });
});

const chrome = {} as ComponentProps<typeof SheetScanStep>['chrome'];
const shared = {
  userId: 'u',
  subscribe: () => () => undefined,
  hasPermission: () => true,
};
const mediaRef = (mediaId: string) => ({
  mediaRef: { mediaId, sha256: 'x', mimeType: 'image/jpeg' },
});

test('opname: "12" typed in a marked row is saved as 12, and the next row closes it', async () => {
  const run = vi.fn((name: string, input: unknown) => Promise.resolve({ name, input }));
  const names = ['LCD iPhone 11', 'Baterai Oppo'];
  const lines = names.map((name, i) => ({
    itemId: `i${String(i)}`,
    name,
    categoryId: null,
    counted: null,
    countedRusak: null,
    recount: false,
    awaits: { stock: null, rusak: null },
    createdAt: 0,
  }));
  const reading = {
    reference: 'OP-1',
    lines: names.map((name, i) => ({
      row: i + 1,
      name,
      count: null,
      damaged: null,
      sure: false,
      top: null,
    })),
  };
  const runtime = {
    ...shared,
    run,
    query: (name: string) =>
      Promise.resolve({ rows: name === 'opnameSheet' ? [{ lines }] : [], nextCursor: null }),
    capturePhoto: () => Promise.resolve(mediaRef('m')),
    readCountSheet: () => Promise.resolve({ kind: 'read', result: { reading, repeatedRows: [] } }),
  } as unknown as InventoryRuntime;
  const S = 'inventory.opname.scan';
  const screen = render(
    <InventoryRuntimeProvider runtime={runtime}>
      <SheetScanStep
        chrome={chrome}
        opname={{ id: 'o', opnameNumber: 'OP-1' } as ComponentProps<typeof SheetScanStep>['opname']}
        typing={{ sheetId: 's', printedAt: 1 } as ComponentProps<typeof SheetScanStep>['typing']}
        onDone={() => undefined}
        onCancel={() => undefined}
      />
    </InventoryRuntimeProvider>,
  );
  await settle();
  await press(screen, `${S}.filter.check`);
  fire(screen.get(`${S}.row.1.count.field`), 'onFocus');
  type(screen, `${S}.row.1.count`, '1');
  type(screen, `${S}.row.1.count`, '12');
  type(screen, `${S}.row.1.rusak`, '3');
  expect(text(screen, `${S}.row.1`)).toContain('Sudah dicek');
  fire(screen.get(`${S}.row.2.count.field`), 'onFocus');
  expect(screen.query(`${S}.row.1`)).toBeNull();
  type(screen, `${S}.row.2.count`, '4');
  await press(screen, `${S}.row.2.done`);
  expect(screen.query(`${S}.row.2`)).toBeNull();
  await press(screen, `${S}.primary`);
  expect(run.mock.calls[0]![1]).toMatchObject({
    counts: [
      { itemId: 'i0', counted: 12, rusak: false },
      { itemId: 'i0', counted: 3, rusak: true },
      { itemId: 'i1', counted: 4, rusak: false },
    ],
  });
});

test('Terima barang: a count typed over the nota’s stays open to its last digit', async () => {
  const run = vi.fn((name: string, input: unknown) => {
    void input;
    return Promise.resolve(name === 'receiveOrder' ? { receiptId: 'r' } : {});
  });
  let taken = 0;
  const words = ['lcd samsung a14', 'lcd a14 samsung'];
  const runtime = {
    ...shared,
    run,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => 'new',
    capturePhoto: () => Promise.resolve(mediaRef(String(taken++))),
    readNota: (mediaId: string) =>
      Promise.resolve({
        kind: 'read',
        result: {
          reading: {
            supplier: null,
            number: null,
            date: null,
            lines: [
              { text: words[Number(mediaId)]!, qty: 1, unitRp: 5000, lineRp: 5000, sure: true },
            ],
            totalRp: null,
          },
          lineChecks: [true],
          totalCheck: null,
        },
      }),
  } as unknown as PurchasingRuntime;
  const order = {
    id: 'order-1',
    orderNumber: 'PO-1',
    supplierName: 'Sinar Jaya Part',
    lines: [
      {
        itemId: 'lcd',
        name: 'LCD Samsung A14',
        qty: 40,
        received: 0,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
    ],
    receipts: [],
    notaPhotos: [],
    supplierWords: [],
  } as unknown as ComponentProps<typeof ReceiveStep>['order'];
  // Someone who sees no buy prices, so none is compared with the last one.
  const inventory = {
    hasPermission: () => false,
    subscribe: () => () => undefined,
  } as unknown as InventoryRuntime;
  const N = 'purchasing.receive.nota';
  const screen = render(
    <InventoryRuntimeProvider runtime={inventory}>
      <PurchasingRuntimeProvider runtime={runtime}>
        <LeftAsProvider personId="u">
          <ReceiveStep
            chrome={chrome}
            order={order}
            onDone={() => undefined}
            onCancel={() => undefined}
          />
        </LeftAsProvider>
      </PurchasingRuntimeProvider>
    </InventoryRuntimeProvider>,
  );
  await settle();
  await press(screen, `${N}.take`);
  await press(screen, `${N}.row.1.head`);
  fire(screen.get(`${N}.row.1.qty.input`), 'onChangeText', '4');
  await press(screen, `${N}.row.1.head`);
  await press(screen, `${N}.add`);
  // Its part has another line now, so the count typed before is asked about.
  await press(screen, `${N}.filter.check`);
  fire(screen.get(`${N}.row.1.qty.input`), 'onChangeText', '1');
  fire(screen.get(`${N}.row.1.qty.input`), 'onChangeText', '12');
  await press(screen, 'purchasing.receive.primary');
  expect(run.mock.calls.find(([name]) => name === 'receiveOrder')![1]).toMatchObject({
    lines: [{ itemId: 'lcd', qty: 12 }],
  });
});

test('Terima barang: a barcode or a number too big stays in the box and holds the save back', async () => {
  const run = vi.fn((name: string, input: unknown) => {
    void input;
    return Promise.resolve(name === 'receiveOrder' ? { receiptId: 'r' } : {});
  });
  const runtime = {
    ...shared,
    hasPermission: () => false,
    run,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => 'new',
  } as unknown as PurchasingRuntime;
  const line = { itemId: 'lcd', name: 'LCD Samsung A14', qty: 4, received: 0, returned: 0 };
  const order = {
    id: 'order-1',
    supplierName: 'Jaya Cell',
    orderNumber: 'PB-0001',
    lines: [{ ...line, inPack: null, itemPack: null }],
    receipts: [],
    notaPhotos: [],
    supplierWords: [],
  } as unknown as ComponentProps<typeof ReceiveStep>['order'];
  const inventory = {
    ...shared,
    hasPermission: () => false,
  } as unknown as InventoryRuntime;
  const screen = render(
    <InventoryRuntimeProvider runtime={inventory}>
      <PurchasingRuntimeProvider runtime={runtime}>
        <LeftAsProvider personId="u">
          <ReceiveStep
            chrome={chrome}
            order={order}
            onDone={() => undefined}
            onCancel={() => undefined}
          />
        </LeftAsProvider>
      </PurchasingRuntimeProvider>
    </InventoryRuntimeProvider>,
  );
  await settle();
  const qty = 'purchasing.receive.line.lcd.qty';
  const typed = (value: string) => fire(screen.get(`${qty}.input`), 'onChangeText', value);
  const save = () => screen.get('purchasing.receive.primary');
  for (const digits of ['8', '89', '8991', '8991234567890']) typed(digits);
  expect(screen.get(`${qty}.input`).props['value']).toBe('8991234567890');
  expect(text(screen, `${qty}.limited`)).toContain('Ini barcode, bukan jumlah.');
  expect(save().props['accessibilityState']).toMatchObject({ disabled: true });
  typed('20000');
  expect(text(screen, `${qty}.limited`)).toContain('Paling banyak 10.000.');
  expect(save().props['accessibilityState']).toMatchObject({ disabled: true });

  // At twice the order it asks once, then saves.
  typed('8');
  await press(screen, 'purchasing.receive.primary');
  expect(text(screen, 'purchasing.receive.asks')).toContain('dipesan 4, datang 8.');
  await press(screen, 'purchasing.receive.primary');
  // The second tap of a double tap does not answer.
  expect(run).not.toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 650));
  await press(screen, 'purchasing.receive.primary');
  expect(run.mock.calls[0]![1]).toMatchObject({ lines: [{ itemId: 'lcd', qty: 8 }] });
});
