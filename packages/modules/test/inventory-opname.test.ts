// Stock opname through the real runtime (agreed with the owner 2026-11-28): counting is blind and
// shared, the store keeps working while it is counted, a paper sheet is judged as of its printing,
// nothing moves until approval, a recount goes to someone else, and a Manajer approves only within
// their stock loss limit and never an opname they counted in.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { OPNAME_OPERATIONS } from '../src/inventory/opname/operations.js';
import type { OpnameReview, OpnameSheet } from '../src/inventory/opname/queries.js';
import {
  foldOpnameLines,
  lossValue,
  stockAt,
  type StoreMovement,
} from '../src/inventory/opname/state.js';
import type { OpnameRow } from '../src/inventory/opname/queries.js';
import { reviewFilterCount } from '../src/inventory/opname/view.js';
import { MANAGER_LIMITS, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(
  seed: number,
  readHere?: (permissionId: string) => boolean,
): Promise<RepairHarness> {
  const h = await openRepairHarness(seed, undefined, readHere === undefined ? {} : { readHere });
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

const OTHER_STORE = '01920000-0000-7000-8000-00000000b0b0';

async function addItem(h: RepairHarness, name: string, stock: number): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  if (stock > 0) {
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  }
  return itemId;
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0].onHand as number;
}

/** One piece leaves the shelf while the store is being counted. */
async function sendOne(h: RepairHarness, itemId: string): Promise<void> {
  await h.runInventory(
    'sendTransfer',
    { toStoreId: OTHER_STORE, note: null, lines: [{ itemId, qty: 1 }] },
    h.storeOwnerId,
  );
}

async function start(h: RepairHarness, by = h.managerId) {
  return (await h.runInventory('startOpname', { categoryIds: null, note: null }, by)) as {
    opnameId: string;
    opnameNumber: string;
  };
}

async function count(
  h: RepairHarness,
  opnameId: string,
  counts: { itemId: string; counted: number; rusak?: boolean }[],
  by: string,
  sheetId: string | null = null,
) {
  await h.runInventory('countOpname', { opnameId, sheetId, counts }, by);
}

async function review(h: RepairHarness, opnameId: string, missingAsZero = false) {
  return (await h.queryInventory('opnameReview', { opnameId, missingAsZero }, h.ownerId))
    .rows[0] as OpnameReview;
}

async function sheet(h: RepairHarness, opnameId: string) {
  return (await h.queryInventory('opnameSheet', { opnameId }, h.cashierId)).rows[0] as OpnameSheet;
}

describe('stock opname', () => {
  test('counts merge, the store keeps working, and stock moves only on approval', async () => {
    const h = await harness(8101);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const { opnameId, opnameNumber } = await start(h);
    expect(opnameNumber).toMatch(/^SO-[0-9A-Z]{3}-0001$/);

    // Two people count different parts; the manager counts the LCDs twice and the later stands.
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 9 }], h.managerId);
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 8 }], h.managerId);
    await count(h, opnameId, [{ itemId: battery, counted: 4 }], h.storeOwnerId);
    // The shop keeps going: one LCD leaves after it was counted.
    h.advance(1_000);
    await sendOne(h, lcd);

    // Counting is blind: the sheet never says what the store should have.
    const blind = await sheet(h, opnameId);
    const lcdLine = blind.lines.find((line) => line.itemId === lcd)!;
    expect(lcdLine.counted).toBe(8);
    expect(lcdLine.countedBy).toBe(h.managerId);
    expect(Object.keys(lcdLine)).not.toContain('expected');
    expect(blind.opname.countedCount).toBe(2);

    // Nothing has moved yet.
    expect(await onHand(h, lcd)).toBe(9);

    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    const before = await review(h, opnameId);
    const lcdReview = before.lines.find((line) => line.itemId === lcd)!;
    // Judged against what the store had when it was counted (10), not now (9).
    expect([lcdReview.expected, lcdReview.difference]).toEqual([10, -2]);
    expect(before.lines.find((line) => line.itemId === battery)!.difference).toBe(0);
    expect(before.missingQty).toBe(2);

    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    // 8 counted, then the one sent after the count still comes off.
    expect(await onHand(h, lcd)).toBe(7);
    expect(await onHand(h, battery)).toBe(4);
    // Only the part that differed moved.
    const adjusted = (await h.ownOps()).filter(
      (op) => op.type === 'inventory.opname_stock_adjusted',
    );
    expect(adjusted.map((op) => (op.payload as { itemId: string }).itemId)).toEqual([lcd]);
    // The review reads the same after approval.
    expect((await review(h, opnameId)).lines.find((line) => line.itemId === lcd)!.difference).toBe(
      -2,
    );
    // A closed opname takes no more counts, and the store may start the next.
    await expectRefused(
      count(h, opnameId, [{ itemId: lcd, counted: 1 }], h.managerId),
      'INVALID_TRANSITION',
      'inventory.refusal.opnameNotCounting',
    );
    await start(h);
  });

  test('Rusak pieces are counted apart and set on approval, leaving stock alone', async () => {
    const h = await harness(8110);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 5);
    const glass = await addItem(h, 'Tempered glass A14', 3);
    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Pecah', cause: 'store' },
      h.storeOwnerId,
    );
    await h.runInventory(
      'moveToRusak',
      { itemId: glass, qty: 1, note: 'Retak', cause: 'store' },
      h.storeOwnerId,
    );
    const { opnameId } = await start(h);
    h.advance(1_000);
    // The LCD's shelf and its Rusak box in one save; the glass only on the shelf.
    await count(
      h,
      opnameId,
      [
        { itemId: lcd, counted: 3 },
        { itemId: lcd, counted: 1, rusak: true },
      ],
      h.storeOwnerId,
    );
    await count(h, opnameId, [{ itemId: glass, counted: 2 }], h.storeOwnerId);
    await expectRefused(
      count(
        h,
        opnameId,
        [
          { itemId: glass, counted: 1, rusak: true },
          { itemId: glass, counted: 0, rusak: true },
        ],
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );

    const blind = (await sheet(h, opnameId)).lines.find((line) => line.itemId === lcd)!;
    expect([blind.counted, blind.countedRusak]).toEqual([3, 1]);

    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    const before = await review(h, opnameId);
    const lineOf = (itemId: string, place: 'stock' | 'rusak') =>
      before.lines.find((line) => line.itemId === itemId && line.place === place);
    expect([lineOf(lcd, 'stock')!.difference, lineOf(lcd, 'rusak')!.difference]).toEqual([0, -1]);
    // The glass's Rusak piece nobody counted waits, and stays unless "Anggap 0".
    expect(lineOf(glass, 'rusak')).toMatchObject({ counted: null, expected: 1 });
    // Every part's stock is counted, so none is "Belum dihitung": only that Rusak is left.
    expect(before).toMatchObject({ uncountedWithStock: 0, uncountedRusak: 1 });
    expect(before.opname.partCount - before.opname.countedCount).toBe(0);
    expect(reviewFilterCount(before.lines, 'uncounted')).toBe(0);
    expect(before.missingQty).toBe(1);
    expect((await review(h, opnameId, true)).missingQty).toBe(2);

    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    const part = async (itemId: string) =>
      (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as {
        onHand: number;
        rusak: number;
      };
    expect(await part(lcd)).toMatchObject({ onHand: 3, rusak: 1 });
    expect(await part(glass)).toMatchObject({ onHand: 2, rusak: 1 });
    const adjusted = (await h.ownOps()).filter(
      (op) => op.type === 'inventory.opname_stock_adjusted',
    );
    expect(adjusted.map((op) => op.payload)).toEqual([
      expect.objectContaining({ itemId: lcd, counted: 1, rusak: true }),
    ]);
  });

  test('"Anggap 0" clears Rusak pieces nobody counted', async () => {
    const h = await harness(8111);
    const lcd = await addItem(h, 'LCD Samsung A14', 4);
    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 1, note: 'Pecah', cause: 'store' },
      h.storeOwnerId,
    );
    const { opnameId } = await start(h);
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 3 }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await h.runInventory('approveOpname', { opnameId, missingAsZero: true, note: null }, h.ownerId);
    const row = (await h.queryInventory('getItem', { itemId: lcd }, h.storeOwnerId)).rows[0] as {
      onHand: number;
      rusak: number;
    };
    expect([row.onHand, row.rusak]).toEqual([3, 0]);
    // Its page still says so, asked with nothing said of the uncounted ones as it does.
    expect((await review(h, opnameId)).missingQty).toBe(1);
  });

  test('one open opname per store; counts only for its parts', async () => {
    const h = await harness(8102);
    const { categoryId } = (await h.runInventory(
      'addCategory',
      {
        name: 'LCD',
        isPart: true,
        fields: [{ id: 'hp', label: 'HP', kind: 'phones', options: [] }],
        nameFormat: 'LCD {HP}',
      },
      h.ownerId,
    )) as { categoryId: string };
    const loose = await addItem(h, 'Obeng', 3);
    const { opnameId } = (await h.runInventory(
      'startOpname',
      { categoryIds: [categoryId], note: null },
      h.managerId,
    )) as { opnameId: string };
    await expectRefused(start(h), 'INVALID_TRANSITION', 'inventory.refusal.opnameAlreadyOpen');
    await expectRefused(
      count(h, opnameId, [{ itemId: loose, counted: 3 }], h.managerId),
      'VALIDATION_FAILED',
      'inventory.refusal.notInOpname',
    );
    await h.runInventory('rejectOpname', { opnameId, note: 'Salah pilih' }, h.managerId);
    await start(h);
  });

  test('a paper sheet is judged as of its printing and marks parts that moved since', async () => {
    const h = await harness(8103);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const { opnameId } = await start(h);
    const { sheetId } = (await h.runInventory('printOpnameSheet', { opnameId }, h.managerId)) as {
      sheetId: string;
    };
    h.advance(60_000);
    await sendOne(h, battery);
    h.advance(60_000);
    // Typed in later from the paper: 3 on the shelf.
    await count(h, opnameId, [{ itemId: battery, counted: 3 }], h.storeOwnerId, sheetId);
    const line = (await review(h, opnameId)).lines.find((l) => l.itemId === battery)!;
    expect(line.fromSheet).toBe(true);
    expect(line.expected).toBe(4);
    expect(line.difference).toBe(-1);
    expect(line.movedWhileCounted).toBe(1);

    // A sheet count must carry its sheet's printing time, never one picked by the device.
    const [op] = (await h.ownOps()).filter((o) => o.type === 'inventory.opname_counted');
    const forged = {
      ...op!,
      id: '0193aaaa-0000-7000-8000-000000000001',
      entityId: '0193aaaa-0000-7000-8000-000000000002',
      payload: { ...op!.payload, countedAt: h.now() },
    };
    await expectRefused(
      h.checkRule(forged),
      'VALIDATION_FAILED',
      'inventory.refusal.countedAtWrong',
    );
  });

  test('the photo of a filled sheet stays with its opname, for whoever checks it', async () => {
    const h = await harness(8111);
    const lcd = await addItem(h, 'LCD Oppo A17', 5);
    const { opnameId } = await start(h);
    const { sheetId } = (await h.runInventory('printOpnameSheet', { opnameId }, h.managerId)) as {
      sheetId: string;
    };
    const photo = {
      mediaId: '01920000-0000-7000-8000-00000000f070',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 50_000,
      capturedAt: 1_726_000_000_000,
      location: null,
      userId: h.managerId,
      deviceId: '01920000-0000-7000-8000-00000000d070',
    };
    const counts = [{ itemId: lcd, counted: 5 }];
    // A photo is of a sheet, and of one printed for this opname.
    await expectRefused(
      h.runInventory(
        'countOpname',
        { opnameId, sheetId: null, counts, photos: [photo] },
        h.managerId,
      ),
      'VALIDATION_FAILED',
    );
    await h.runInventory(
      'countOpname',
      { opnameId, sheetId, counts, photos: [photo] },
      h.managerId,
    );
    // Saved again after a save that stopped halfway, it is kept once.
    await h.runInventory(
      'countOpname',
      { opnameId, sheetId, counts, photos: [photo] },
      h.managerId,
    );
    // Another person, or another picture, never takes its place.
    for (const [changed, by] of [
      [{ ...photo, sha256: 'b'.repeat(64) }, h.managerId],
      [{ ...photo, userId: h.storeOwnerId }, h.storeOwnerId],
    ] as const) {
      await expectRefused(
        h.runInventory('countOpname', { opnameId, sheetId, counts, photos: [changed] }, by),
        'VALIDATION_FAILED',
      );
    }
    const kept = (await review(h, opnameId)).sheetPhotos;
    expect(kept).toMatchObject([
      {
        mediaId: photo.mediaId,
        ref: { kind: 'signed', sha256: photo.sha256 },
        takenAt: photo.capturedAt,
      },
    ]);
    // The person asked to count again reads the sheet blind: nothing there says a photo exists.
    expect(JSON.stringify(await sheet(h, opnameId))).not.toContain(photo.mediaId);
    await h.runInventory('rejectOpname', { opnameId, note: null }, h.managerId);
    const next = await start(h);
    const op = (await h.ownOps()).find(
      (one) => one.type === 'inventory.opname_sheet_photographed',
    )!;
    const rule = OPNAME_OPERATIONS['inventory.opname_sheet_photographed']!.rule!;
    await expectRefused(
      Promise.resolve().then(() =>
        rule({ ...op, payload: { ...op.payload, opnameId: next.opnameId } }, { db: h.db } as never),
      ),
      'ENTITY_NOT_FOUND',
    );
  });

  test('a sheet line that changed while counted is counted again before the opname goes on', async () => {
    const h = await harness(8110);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 2);
    const { opnameId } = await start(h);
    const { sheetId } = (await h.runInventory('printOpnameSheet', { opnameId }, h.managerId)) as {
      sheetId: string;
    };
    h.advance(60_000);
    // A battery leaves between printing and counting: the shelf shows 3, the sheet's moment had 4.
    await sendOne(h, battery);
    h.advance(60_000);
    await count(
      h,
      opnameId,
      [
        { itemId: battery, counted: 3 },
        { itemId: lcd, counted: 2 },
      ],
      h.storeOwnerId,
      sheetId,
    );
    const pending = (await sheet(h, opnameId)).lines.filter((l) => l.recount);
    expect(pending.map((l) => l.itemId)).toEqual([battery]);
    expect(pending[0]!.recountFrom).toBeNull();
    await expectRefused(
      h.runInventory('submitOpname', { opnameId }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'inventory.refusal.sheetChanged',
    );

    // Counted again on the device, by anyone: judged at that moment, no loss.
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: battery, counted: 3 }], h.storeOwnerId);
    const line = (await review(h, opnameId)).lines.find((l) => l.itemId === battery)!;
    expect(line.recountPending).toBe(false);
    expect(line.difference).toBe(0);
    await h.runInventory('submitOpname', { opnameId }, h.storeOwnerId);
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
  });

  test('a recount goes to someone else, and approval waits for it', async () => {
    const h = await harness(8104);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h, h.storeOwnerId);
    await count(h, opnameId, [{ itemId: lcd, counted: 6 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    h.advance(1_000);
    await h.runInventory(
      'askOpnameRecount',
      { opnameId, itemIds: [lcd], note: 'Cek rak belakang' },
      h.storeOwnerId,
    );
    expect((await sheet(h, opnameId)).lines.find((l) => l.itemId === lcd)!.recount).toBe(true);
    // Asked again without a note, the first one is still shown to whoever counts.
    await h.runInventory(
      'askOpnameRecount',
      { opnameId, itemIds: [lcd], note: null },
      h.storeOwnerId,
    );
    h.advance(1_000);
    // Ended now, nobody could count it any more: the counting stays open until it is.
    expect((await sheet(h, opnameId)).opname.closeNote).toBe('Cek rak belakang');
    await expectRefused(
      h.runInventory('submitOpname', { opnameId }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'inventory.refusal.recountPending',
    );
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId }, h.storeOwnerId);
    expect((await review(h, opnameId)).lines.map((l) => l.sameCounter)).toEqual([false]);
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    // Closed, the note is its approver's.
    expect((await sheet(h, opnameId)).opname.closeNote).toBeNull();
  });

  test('a store with one person counting finishes a recount, and the review says so', async () => {
    const h = await harness(8121);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const { opnameId } = await start(h, h.storeOwnerId);
    const parts = (stock: number) => [
      { itemId: lcd, counted: stock },
      { itemId: battery, counted: 4 },
    ];
    const again = async () =>
      Object.fromEntries(
        (await review(h, opnameId)).lines.map((l) => [
          l.itemId,
          [l.recountPending, l.sameCounter, l.counted],
        ]),
      );
    const ask = async () => {
      h.advance(1_000);
      await h.runInventory(
        'askOpnameRecount',
        { opnameId, itemIds: [lcd], note: null },
        h.storeOwnerId,
      );
      h.advance(1_000);
    };
    await count(h, opnameId, parts(6), h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await ask();
    expect(await again()).toEqual({ [lcd]: [true, false, 6], [battery]: [false, false, 4] });
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    expect(await again()).toEqual({ [lcd]: [false, true, 10], [battery]: [false, false, 4] });

    // Sent back once more and counted by another person, nobody counted it twice.
    await ask();
    await count(h, opnameId, [{ itemId: lcd, counted: 9 }], h.storeOwnerId);
    expect((await again())[lcd]).toEqual([false, false, 9]);
    // Whose count was sent back has the last word again: said.
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    expect((await again())[lcd]).toEqual([false, true, 10]);

    // It stays on the record, and a Manajer still never approves what they counted.
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await expectRefused(
      h.runInventory('approveOpname', { opnameId, missingAsZero: false, note: null }, h.managerId),
      'INVALID_TRANSITION',
      'inventory.refusal.countedInOpname',
    );
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    expect((await again())[lcd]).toEqual([false, true, 10]);
  });

  test('a count off a sheet printed before the ask, by a phone that had not heard, is no recount', () => {
    const at = { countedAt: 50, itemId: 'lcd', place: 'stock', userId: 'ani' } as const;
    const recounts = new Map([
      ['lcd', { itemId: 'lcd', askedBy: 'andi', askedAt: 100, fromUser: 'ani' }],
    ]);
    const lineWith = (countedAt: number) =>
      foldOpnameLines({
        opnameId: 'o',
        itemIds: ['lcd'],
        counts: [
          { ...at, id: 'c1', counted: 6, sheetId: null, at: 50 },
          { ...at, id: 'c2', counted: 6, sheetId: 's', countedAt, at: 120 },
        ],
        recounts,
        movements: new Map(),
        uncountedAt: 200,
      })[0]!;
    expect(lineWith(40)).toMatchObject({ recountPending: true, sameCounter: false });
    expect(lineWith(110)).toMatchObject({ recountPending: false, sameCounter: true });
  });

  test('counting ended too early opens again by asking for a part nobody counted', async () => {
    const h = await harness(8111);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const cable = await addItem(h, 'Kabel data', 3);
    const { opnameId } = await start(h, h.storeOwnerId);
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    h.advance(1_000);
    await expectRefused(
      count(h, opnameId, [{ itemId: battery, counted: 4 }], h.managerId),
      'INVALID_TRANSITION',
      'inventory.refusal.opnameNotCounting',
    );
    await h.runInventory(
      'askOpnameRecount',
      { opnameId, itemIds: [battery], note: null },
      h.storeOwnerId,
    );
    // Anyone counts it, and the other parts still uncounted too.
    h.advance(1_000);
    await count(
      h,
      opnameId,
      [
        { itemId: battery, counted: 4 },
        { itemId: cable, counted: 3 },
      ],
      h.managerId,
    );
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    expect((await sheet(h, opnameId)).opname.countedCount).toBe(3);
  });

  test('a recount of a part with Rusak pieces counted takes both numbers', async () => {
    const h = await harness(8112);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h, h.storeOwnerId);
    await count(
      h,
      opnameId,
      [
        { itemId: lcd, counted: 9 },
        { itemId: lcd, counted: 1, rusak: true },
      ],
      h.managerId,
    );
    h.advance(1_000);
    await h.runInventory(
      'askOpnameRecount',
      { opnameId, itemIds: [lcd], note: null },
      h.storeOwnerId,
    );
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.storeOwnerId);
    const waiting = (await sheet(h, opnameId)).lines.find((l) => l.itemId === lcd)!;
    expect([waiting.awaits.stock, waiting.awaits.rusak === null]).toEqual([null, false]);
    await expectRefused(
      h.runInventory('submitOpname', { opnameId }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'inventory.refusal.recountPending',
    );
    await count(h, opnameId, [{ itemId: lcd, counted: 0, rusak: true }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId }, h.storeOwnerId);
  });

  test('a recount typed while an older paper sheet is open is judged now, not as of the sheet', async () => {
    const h = await harness(8113);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h, h.storeOwnerId);
    const { sheetId } = (await h.runInventory('printOpnameSheet', { opnameId }, h.managerId)) as {
      sheetId: string;
    };
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 8 }], h.managerId, sheetId);
    h.advance(1_000);
    await h.runInventory(
      'askOpnameRecount',
      { opnameId, itemIds: [lcd], note: null },
      h.storeOwnerId,
    );
    // One leaves, then the shelf is counted again: 9 there, 9 on record.
    await sendOne(h, lcd);
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 9 }], h.storeOwnerId, sheetId);
    const line = (await review(h, opnameId)).lines.find((l) => l.itemId === lcd)!;
    expect([line.fromSheet, line.expected, line.difference, line.recountPending]).toEqual([
      false,
      9,
      0,
      false,
    ]);
    // Counted off a sheet printed after the ask, it is that sheet's.
    h.advance(1_000);
    await h.runInventory('askOpnameRecount', { opnameId, itemIds: [lcd], note: null }, h.managerId);
    h.advance(1_000);
    const again = (await h.runInventory('printOpnameSheet', { opnameId }, h.managerId)) as {
      sheetId: string;
    };
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 9 }], h.managerId, again.sheetId);
    expect((await review(h, opnameId)).lines.find((l) => l.itemId === lcd)!.fromSheet).toBe(true);
  });

  test('an archived part still in stock is on the sheet, so "Jadikan 0" never takes it unseen', async () => {
    const h = await harness(8114);
    const old = await addItem(h, 'LCD Nokia 2.3', 3);
    const gone = await addItem(h, 'LCD Nokia 3.1', 0);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    for (const [itemId, name] of [
      [old, 'LCD Nokia 2.3'],
      [gone, 'LCD Nokia 3.1'],
    ]) {
      await h.runInventory(
        'editItem',
        { itemId, name, code: null, fits: [], archived: true },
        h.storeOwnerId,
      );
    }
    const { opnameId } = await start(h);
    const listed = await sheet(h, opnameId);
    expect(listed.lines.map((l) => l.itemId).sort()).toEqual([old, lcd].sort());
    expect(listed.opname.partCount).toBe(2);
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    const zeroed = await review(h, opnameId, true);
    expect(zeroed.uncountedWithStock).toBe(1);
    // Every part it would write off could be counted.
    const listedIds = new Set(listed.lines.map((l) => l.itemId));
    for (const line of zeroed.lines) expect(listedIds.has(line.itemId)).toBe(true);
  });

  test('a closed opname keeps its total when parts are added after it', async () => {
    const h = await harness(8115);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h);
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    h.advance(1_000);
    const during = await addItem(h, 'Kabel data', 0);
    expect((await sheet(h, opnameId)).opname.partCount).toBe(2);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    h.advance(1_000);
    await addItem(h, 'Baterai Redmi Note 10', 4);
    const row = (await h.queryInventory('listOpnames', {}, h.ownerId)).rows[0] as OpnameRow;
    expect([row.countedCount, row.partCount]).toEqual([1, 2]);
    expect((await sheet(h, opnameId)).lines.map((l) => l.itemId).sort()).toEqual(
      [lcd, during].sort(),
    );
  });

  test('parts nobody counted stay unless the approver sets them to 0', async () => {
    const h = await harness(8105);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const battery = await addItem(h, 'Baterai Redmi Note 10', 4);
    const { opnameId } = await start(h);
    await count(h, opnameId, [{ itemId: lcd, counted: 10 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    const asIs = await review(h, opnameId);
    expect(asIs.uncountedWithStock).toBe(1);
    expect(asIs.lines.find((l) => l.itemId === battery)!.counted).toBeNull();
    expect(asIs.missingQty).toBe(0);
    // "Anggap 0" counts the uncounted battery's 4 as missing, as the approval would write it.
    expect((await review(h, opnameId, true)).missingQty).toBe(4);
    await h.runInventory('approveOpname', { opnameId, missingAsZero: true, note: null }, h.ownerId);
    expect(await onHand(h, battery)).toBe(0);
    expect(await onHand(h, lcd)).toBe(10);
  });

  test('a Manajer approves within the stock loss limit, never an opname they counted in', async () => {
    const h = await harness(8106);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 0);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 5 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 5, unitCost: 150_000 }] },
      h.storeOwnerId,
    );

    // The manager counted: only an owner may approve it.
    const first = await start(h);
    await count(h, first.opnameId, [{ itemId: lcd, counted: 5 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId: first.opnameId }, h.managerId);
    await expectRefused(
      h.runInventory(
        'approveOpname',
        { opnameId: first.opnameId, missingAsZero: false, note: null },
        h.managerId,
      ),
      'INVALID_TRANSITION',
      'inventory.refusal.countedInOpname',
    );
    await h.runInventory(
      'approveOpname',
      { opnameId: first.opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );

    // Two LCDs missing at Rp 150.000 is Rp 300.000, past the manager's Rp 200.000.
    const second = await start(h);
    h.advance(1_000);
    await count(h, second.opnameId, [{ itemId: lcd, counted: 3 }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId: second.opnameId }, h.storeOwnerId);
    expect((await review(h, second.opnameId)).lossValue).toBe(300_000);
    expect(MANAGER_LIMITS.stockLoss).toBeLessThan(300_000);
    await expectRefused(
      h.runInventory(
        'approveOpname',
        { opnameId: second.opnameId, missingAsZero: false, note: null },
        h.managerId,
      ),
      'PERMISSION_DENIED',
      'inventory.refusal.overStockLossLimit',
    );
    // One missing (Rp 150.000) is within it.
    h.advance(1_000);
    await h.runInventory(
      'askOpnameRecount',
      { opnameId: second.opnameId, itemIds: [lcd], note: null },
      h.managerId,
    );
    h.advance(1_000);
    await count(h, second.opnameId, [{ itemId: lcd, counted: 4 }], h.ownerId);
    await h.runInventory('submitOpname', { opnameId: second.opnameId }, h.storeOwnerId);
    await h.runInventory(
      'approveOpname',
      { opnameId: second.opnameId, missingAsZero: false, note: null },
      h.managerId,
    );
    expect(await onHand(h, lcd)).toBe(4);
  });

  test('a missing part with no buy price yet is never Rp 0 to a limited approver', async () => {
    const h = await harness(8107);
    // Stock from a count only: no receipt has priced it.
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 50);
    const opname = await start(h);
    h.advance(1_000);
    await count(h, opname.opnameId, [{ itemId: lcd, counted: 0 }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId: opname.opnameId }, h.storeOwnerId);
    const seen = await review(h, opname.opnameId);
    expect([seen.lossValue, seen.unpricedLoss]).toEqual([0, true]);
    await expectRefused(
      h.runInventory(
        'approveOpname',
        { opnameId: opname.opnameId, missingAsZero: false, note: null },
        h.managerId,
      ),
      'PERMISSION_DENIED',
      'inventory.refusal.overStockLossLimit',
    );
    // An owner has no limit, so an unknown worth is theirs to approve.
    await h.runInventory(
      'approveOpname',
      { opnameId: opname.opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
  });

  test('on a store device without costs, a Manajer approves and the server judges the loss', async () => {
    let costsHere = true;
    const h = await harness(8108, (read) => read !== 'inventory.read_cost' || costsHere);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 0);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 5 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 5, unitCost: 150_000 }] },
      h.storeOwnerId,
    );
    // One missing at Rp 150.000: within the manager's limit.
    const { opnameId } = await start(h);
    h.advance(1_000);
    await count(h, opnameId, [{ itemId: lcd, counted: 4 }], h.storeOwnerId);
    await h.runInventory('submitOpname', { opnameId }, h.storeOwnerId);
    // The server holds the costs and judges the approval: within the limit it stands, past it not.
    const managerLimit = (_userId: string, _permissionId: string, amount: number) =>
      Promise.resolve(amount <= MANAGER_LIMITS.stockLoss);
    const template = (await h.ownOps()).at(-1)!;
    const approval = {
      ...template,
      type: 'inventory.opname_approved',
      entityType: 'inventory_opname',
      entityId: opnameId,
      userId: h.managerId,
      payload: { missingAsZero: false, note: null, adjusted: 1 },
    } as SignedOperation;
    await expect(h.checkRule(approval, managerLimit)).resolves.toBeUndefined();
    await h.db.updateTable('inventoryCosts').set({ unitCost: 300_000 }).execute();
    await expectRefused(
      h.checkRule(approval, managerLimit),
      'PERMISSION_DENIED',
      'inventory.refusal.overStockLossLimit',
    );
    // The store device holds no costs (least-privilege sync): it cannot value the loss, so it
    // leaves that to the server, and the Manajer's approval is saved.
    costsHere = false;
    await h.db.deleteFrom('inventoryCosts').execute();
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.managerId,
    );
    expect(await onHand(h, lcd)).toBe(4);
  });

  test('only the approver posts adjustments, each matching its count', async () => {
    const h = await harness(8107);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h);
    await count(h, opnameId, [{ itemId: lcd, counted: 7 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );
    const adjusted = (await h.ownOps()).find((o) => o.type === 'inventory.opname_stock_adjusted')!;
    const again = {
      ...adjusted,
      id: '0193bbbb-0000-7000-8000-000000000001',
      entityId: '0193bbbb-0000-7000-8000-000000000002',
    };
    // A second adjustment of the same part, or one by someone else, is refused.
    await expectRefused(
      h.checkRule(again),
      'VALIDATION_FAILED',
      'inventory.refusal.adjustmentMismatch',
    );
    await expectRefused(
      h.checkRule({ ...again, userId: h.managerId }),
      'INVALID_TRANSITION',
      'inventory.refusal.opnameNotSubmitted',
    );
  });

  test('an approval names its stock changes, and one that never arrives shows until applied', async () => {
    const h = await harness(8108);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 10);
    const { opnameId } = await start(h);
    await count(h, opnameId, [{ itemId: lcd, counted: 7 }], h.managerId);
    await h.runInventory('submitOpname', { opnameId }, h.managerId);
    await h.runInventory(
      'approveOpname',
      { opnameId, missingAsZero: false, note: null },
      h.ownerId,
    );

    // Another device gets the approval, but the approver's stock change never reaches it.
    const other = await openRepairHarness(8109, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      users: [
        h.cashierId,
        h.technicianId,
        h.technician2Id,
        h.zeroUserId,
        h.ownerId,
        h.storeOwnerId,
      ],
    });
    open.push(other);
    const ops = await h.ownOps();
    const approved = ops.find((op) => op.type === 'inventory.opname_approved')!;
    let arrival = 1;
    for (const op of ops) {
      if (op === approved) {
        // An approval that hides how many changes follow is refused.
        await expectRefused(
          other.checkRule({ ...op, payload: { ...(op.payload as object), adjusted: 0 } }),
          'VALIDATION_FAILED',
          'inventory.refusal.adjustmentMismatch',
        );
      }
      if (op.type !== 'inventory.opname_stock_adjusted') await other.deliverPulled(op, arrival++);
    }
    const row = async () =>
      (await other.queryInventory('listOpnames', {}, other.ownerId)).rows.find(
        (r) => r.id === opnameId,
      ) as OpnameRow;
    expect((await row()).unapplied).toBe(1);
    expect(await onHand(other, lcd)).toBe(10);

    // Only its approver makes the missing change, as it was approved.
    await expectRefused(
      other.runInventory('applyOpname', { opnameId }, other.managerId),
      'INVALID_TRANSITION',
    );
    await other.runInventory('applyOpname', { opnameId }, other.ownerId);
    expect(await onHand(other, lcd)).toBe(7);
    expect((await row()).unapplied).toBe(0);
    // Nothing is left to apply.
    expect(await other.runInventory('applyOpname', { opnameId }, other.ownerId)).toMatchObject({
      adjusted: 0,
    });
  });
});

describe('opname arithmetic', () => {
  const m = (
    id: string,
    at: number,
    kind: StoreMovement['kind'],
    qty: number,
    counted: number | null = null,
  ): StoreMovement => ({
    id,
    itemId: 'p',
    kind,
    qty,
    place: 'stock',
    fromPlace: null,
    counted,
    useKind: null,
    useId: null,
    at,
  });

  test('stock at a moment is the latest count by then plus later moves up to it', () => {
    const moves = [m('a', 1, 'counted', 10, 10), m('b', 2, 'taken', -1), m('c', 5, 'taken', -2)];
    expect(stockAt(moves, 0, 'x')).toBe(0);
    expect(stockAt(moves, 3, 'x')).toBe(9);
    expect(stockAt(moves, 9, 'x')).toBe(7);
  });

  test('a gain never hides a loss', () => {
    const averages = new Map([
      ['a', 100],
      ['b', 50],
      ['c', null],
    ]);
    expect(
      lossValue(
        [
          { itemId: 'a', counted: 8, expected: 10 },
          { itemId: 'b', counted: 9, expected: 5 },
          { itemId: 'c', counted: 0, expected: 3 },
        ],
        averages,
      ),
    ).toBe(200);
  });
});
