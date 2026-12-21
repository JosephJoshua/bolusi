// Rusak, a store's damaged parts kept apart from its stock (transfers-bills-returns.md, agreed
// 2026-11-25): set aside by whoever counts the stock, or put back damaged off a servisan; never
// usable, still the store's at what they cost. Only an owner brings them back into stock.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { INVENTORY_OP } from '../src/inventory/constants.js';
import { foldCost, OWN_ITEM, type CostMovement } from '../src/inventory/cost.js';
import { movesIntoRusak } from '../src/inventory/rules.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { movementChange, movementTitle } from '../src/inventory/labels.js';
import type { ItemDetailRow } from '../src/inventory/queries.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
}

async function lcdWith(h: RepairHarness, stock: number): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  return itemId;
}

async function part(h: RepairHarness, itemId: string): Promise<ItemDetailRow> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as ItemDetailRow;
}

describe('setting damaged parts aside', () => {
  test('moved to Rusak, parts leave the stock and stay the store’s; a count leaves Rusak alone', async () => {
    const h = await harness(7401);
    const lcd = await lcdWith(h, 5);
    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Layar bergaris', cause: 'store' },
      h.storeOwnerId,
    );
    let row = await part(h, lcd);
    expect([row.onHand, row.rusak]).toEqual([3, 2]);
    const moved = row.movements[0]!;
    expect([movementTitle(moved), movementChange(moved), moved.note]).toEqual([
      'Dipindah ke Rusak',
      '−2',
      'Layar bergaris',
    ]);

    // Counting the shelf counts the usable stock only.
    await h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 4 }] }, h.storeOwnerId);
    row = await part(h, lcd);
    expect([row.onHand, row.rusak]).toEqual([4, 2]);
  });

  test('a note is required, and only whoever counts the stock may set parts aside', async () => {
    const h = await harness(7402);
    const lcd = await lcdWith(h, 5);
    await expectCode(
      h.runInventory(
        'moveToRusak',
        { itemId: lcd, qty: 1, note: ' ', cause: 'store' },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectCode(
      h.runInventory(
        'moveToRusak',
        { itemId: lcd, qty: 1, note: 'Pecah', cause: 'store' },
        h.technicianId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('no more than the stock holds: 20 into Rusak from 2 held is refused, here and on the server', async () => {
    const h = await harness(7406);
    const lcd = await lcdWith(h, 2);
    const refused = await h
      .runInventory(
        'moveToRusak',
        { itemId: lcd, qty: 20, note: 'Pecah', cause: 'store' },
        h.storeOwnerId,
      )
      .then(
        () => new Error('expected a refusal'),
        (e: unknown) => e,
      );
    expect(refusalKeyOf(refused)).toBe('inventory.refusal.moreThanInStock');
    expect([(await part(h, lcd)).onHand, (await part(h, lcd)).rusak]).toEqual([2, 0]);

    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Pecah', cause: 'store' },
      h.storeOwnerId,
    );
    expect([(await part(h, lcd)).onHand, (await part(h, lcd)).rusak]).toEqual([0, 2]);
    // A device that skipped the check sends 20 more, as the server judges the push.
    const moved = (await h.ownOps()).at(-1)!;
    const err = await h
      .checkRule({
        ...moved,
        entityId: '0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1b02',
        payload: { ...(moved.payload as object), qty: 20 },
      } as never)
      .then(
        () => new Error('expected a refusal'),
        (e: unknown) => e,
      );
    expect(refusalKeyOf(err)).toBe('inventory.refusal.moreThanInStock');
  });

  test('put back damaged off a servisan, the part goes to Rusak, not the shelf', async () => {
    const h = await harness(7403);
    const lcd = await lcdWith(h, 3);
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };
    await h.runInventory('takePart', { itemId: lcd, qty: 2, use }, h.technicianId);
    await h.runInventory(
      'putBackPart',
      { itemId: lcd, qty: 1, use, rusak: true, cause: 'store', note: 'Layar bergaris' },
      h.technicianId,
    );
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use }, h.technicianId);
    const row = await part(h, lcd);
    expect([row.onHand, row.rusak]).toEqual([2, 1]);
    const back = row.movements.find((m) => m.place === 'rusak')!;
    expect([movementTitle(back), movementChange(back)]).toEqual([
      `Dikembalikan rusak dari ${ticketNumber}`,
      '+1 Rusak',
    ]);
    // Both came back: nothing more can.
    await expectCode(
      h.runInventory(
        'putBackPart',
        { itemId: lcd, qty: 1, use, rusak: true, cause: 'store', note: 'x' },
        h.technicianId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('put back damaged, a part says what was wrong: a note or a photo', async () => {
    const h = await harness(7404);
    const lcd = await lcdWith(h, 3);
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };
    await h.runInventory('takePart', { itemId: lcd, qty: 3, use }, h.technicianId);
    const err = await h
      .runInventory(
        'putBackPart',
        { itemId: lcd, qty: 1, use, rusak: true, cause: 'store' },
        h.technicianId,
      )
      .catch((e: unknown) => e);
    expect(refusalKeyOf(err)).toBe('inventory.refusal.rusakNeedsProof');
    // A blank note is no note.
    expect(
      refusalKeyOf(
        await h
          .runInventory(
            'putBackPart',
            { itemId: lcd, qty: 1, use, rusak: true, cause: 'store', note: '   ' },
            h.technicianId,
          )
          .catch((e: unknown) => e),
      ),
    ).toBe('inventory.refusal.rusakNeedsProof');
    const photo = h.photo(2);
    const { movementId } = (await h.runInventory(
      'putBackPart',
      { itemId: lcd, qty: 1, use, rusak: true, cause: 'store', photo },
      h.technicianId,
    )) as { movementId: string };
    await h.runInventory(
      'putBackPart',
      { itemId: lcd, qty: 1, use, rusak: true, cause: 'store', note: 'Konektor patah' },
      h.technicianId,
    );
    // Put back good, it needs neither.
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use }, h.technicianId);
    const [moved] = (await h.queryInventory('movementsById', { ids: [movementId] }, h.storeOwnerId))
      .rows;
    expect(moved).toMatchObject({ place: 'rusak', note: null, photo });
    expect((await part(h, lcd)).rusak).toBe(2);
  });

  test('every move into Rusak by hand is flagged for the owner (Masuk Rusak)', () => {
    const op = (type: string, payload: Record<string, unknown>) => ({ type, payload });
    expect(movesIntoRusak(op(INVENTORY_OP.movedToRusak, { note: 'x' }))).toBe(true);
    expect(movesIntoRusak(op(INVENTORY_OP.itemPutBack, { rusak: true, note: 'x' }))).toBe(true);
    expect(movesIntoRusak(op(INVENTORY_OP.itemPutBack, {}))).toBe(false);
    expect(movesIntoRusak(op(INVENTORY_OP.movedFromRusak, { note: 'x' }))).toBe(false);
    expect(movesIntoRusak(op(INVENTORY_OP.itemSaleReversed, { damaged: true }))).toBe(true);
    expect(movesIntoRusak(op(INVENTORY_OP.itemSaleReversed, {}))).toBe(false);
  });
});

describe('bringing parts back from Rusak', () => {
  test('an owner may, up to what is in Rusak; staff may not', async () => {
    const h = await harness(7404);
    const lcd = await lcdWith(h, 5);
    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Retak', cause: 'store' },
      h.storeOwnerId,
    );
    expect(h.hasPermission(h.managerId, 'inventory.restore_rusak')).toBe(false);
    await expectCode(
      h.runInventory('moveFromRusak', { itemId: lcd, qty: 1, note: 'Masih bagus' }, h.managerId),
      'PERMISSION_DENIED',
    );
    await expectCode(
      h.runInventory('moveFromRusak', { itemId: lcd, qty: 3, note: 'Masih bagus' }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    await h.runInventory(
      'moveFromRusak',
      { itemId: lcd, qty: 1, note: 'Masih bagus' },
      h.storeOwnerId,
    );
    const row = await part(h, lcd);
    expect([row.onHand, row.rusak]).toEqual([4, 1]);
    expect([movementTitle(row.movements[0]!), movementChange(row.movements[0]!)]).toEqual([
      'Dikembalikan dari Rusak ke stok',
      '+1',
    ]);
  });

  test('the server refuses more out of Rusak than it held then, whatever the device checked', async () => {
    const h = await harness(7405);
    const lcd = await lcdWith(h, 5);
    await h.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Retak', cause: 'store' },
      h.storeOwnerId,
    );
    await h.runInventory('moveFromRusak', { itemId: lcd, qty: 2, note: 'Bagus' }, h.storeOwnerId);
    const back = (await h.ownOps()).at(-1)!;
    // A device that skipped the check sends 20 out of a Rusak that held 2 when it moved them.
    const forged = {
      ...back,
      entityId: '0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1b01',
      payload: { ...(back.payload as object), qty: 20 },
    };
    const err = await h.checkRule(forged as never).then(
      () => new Error('expected a refusal'),
      (e: unknown) => e,
    );
    expect(refusalKeyOf(err)).toBe('inventory.refusal.moreThanInRusak');
  });
});

describe('what Rusak costs', () => {
  const move = (
    id: string,
    kind: CostMovement['kind'],
    qty: number,
    extra: Partial<CostMovement> = {},
  ): CostMovement => ({
    id,
    at: Number(id.slice(1)),
    kind,
    qty,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useKind: null,
    useId: null,
    ...extra,
  });

  test('a damaged part keeps the average, and a later receipt weighs it in', () => {
    const fold = foldCost(
      [
        move('m1', 'received', 4, { unitCost: 100_000 }),
        move('m2', 'moved', 2, { place: 'rusak', fromPlace: 'stock' }),
        // The shelf counted at 2: Rusak's 2 are still held, so the store has 4 at Rp 100.000.
        move('m3', 'counted', 0, { counted: 2 }),
        move('m4', 'received', 4, { unitCost: 130_000 }),
      ],
      OWN_ITEM,
    );
    expect(fold.at.get('m2')).toBe(100_000);
    expect(fold.average).toBe((4 * 100_000 + 4 * 130_000) / 8);
  });
});
