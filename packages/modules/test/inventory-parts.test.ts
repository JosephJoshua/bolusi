// Parts drawn for a servisan through the real runtime, and the guards the owner asked for so staff
// cannot cheat the stock (2026-10-28): parts come off the shelf only for a servisan being worked on,
// by its technician or the counter; only what a servisan took can go back; once the work is done
// only an owner corrects it. Also the count, stock below zero, and two phones converging.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { countLowersStock } from '../src/inventory/rules.js';
import { canTakeParts, canUseParts } from '../src/repair/flows.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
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

interface Servisan {
  readonly ticketId: string;
  readonly use: { kind: 'repair_ticket'; id: string; label: string };
}

async function servisan(h: RepairHarness): Promise<Servisan> {
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  return { ticketId, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } };
}

/** A servisan the first technician is working on. */
async function inWork(h: RepairHarness): Promise<Servisan> {
  const s = await servisan(h);
  await h.run('startWork', { ticketId: s.ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  return s;
}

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
  return (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0].onHand as number;
}

async function out(h: RepairHarness, s: Servisan, itemId: string): Promise<number> {
  const used = (
    await h.queryInventory(
      'partsForUse',
      { useKind: 'repair_ticket', useId: s.ticketId },
      h.ownerId,
    )
  ).rows[0] as { parts: readonly { itemId: string; out: number }[] };
  return used.parts.find((p) => p.itemId === itemId)?.out ?? 0;
}

describe('taking parts for a servisan', () => {
  test('its technician takes a part: stock drops and the servisan shows who took it', async () => {
    const h = await harness(6101);
    const lcd = await addItem(h, 'LCD Samsung A14', 3);
    const s = await inWork(h);

    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);

    expect(await onHand(h, lcd)).toBe(1);
    expect(await out(h, s, lcd)).toBe(2);
    const used = (
      await h.queryInventory(
        'partsForUse',
        { useKind: 'repair_ticket', useId: s.ticketId },
        h.ownerId,
      )
    ).rows[0];
    expect(used.movements).toHaveLength(1);
    expect(used.movements[0]).toMatchObject({ kind: 'taken', qty: -2, userId: h.technicianId });
  });

  test('another technician cannot take parts for it; the counter can', async () => {
    const h = await harness(6102);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);

    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technician2Id),
      'PERMISSION_DENIED',
      'repair.refusal.partsNotYours',
    );
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.cashierId);
    expect(await onHand(h, lcd)).toBe(4);
  });

  test('a servisan not being worked on draws no parts, and nobody without the grant takes any', async () => {
    const h = await harness(6103);
    const lcd = await addItem(h, 'LCD', 5);
    const waiting = await servisan(h);
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: waiting.use }, h.cashierId),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );

    const s = await inWork(h);
    await h.run(
      'markRepaired',
      { ticketId: s.ticketId, afterPhotos: [h.photo(2)] },
      h.technicianId,
    );
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.zeroUserId),
      'PERMISSION_DENIED',
    );
    expect(await onHand(h, lcd)).toBe(5);
  });

  test('the servisan number on a take must be the servisan’s own', async () => {
    const h = await harness(6104);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);
    await expectRefused(
      h.runInventory(
        'takePart',
        { itemId: lcd, qty: 1, use: { ...s.use, label: 'XXX-0001' } },
        h.technicianId,
      ),
      'VALIDATION_FAILED',
      'inventory.refusal.wrongUse',
    );
  });

  test('stock may go below zero, and the owner sees the part flagged', async () => {
    const h = await harness(6105);
    const lcd = await addItem(h, 'LCD', 1);
    await addItem(h, 'Baterai', 4);
    const s = await inWork(h);

    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);

    expect(await onHand(h, lcd)).toBe(-1);
    expect((await h.queryInventory('countBelowZero', {}, h.ownerId)).rows[0]).toStrictEqual({
      count: 1,
    });
    const flagged = await h.queryInventory('listItems', { filter: 'belowZero' }, h.ownerId);
    expect(flagged.rows.map((row) => row.id)).toStrictEqual([lcd]);
  });

  test('an archived part is not taken any more, but one already taken can still go back', async () => {
    const h = await harness(6106);
    const lcd = await addItem(h, 'LCD', 3);
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    await h.runInventory(
      'editItem',
      { itemId: lcd, name: 'LCD', code: null, fits: [], archived: true },
      h.storeOwnerId,
    );

    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId),
      'INVALID_TRANSITION',
      'inventory.refusal.itemArchived',
    );
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    expect(await onHand(h, lcd)).toBe(3);
  });
});

describe('putting parts back', () => {
  test('only what the servisan took goes back, never more and never onto another servisan', async () => {
    const h = await harness(6201);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);
    const other = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);

    await expectRefused(
      h.runInventory('putBackPart', { itemId: lcd, qty: 3, use: s.use }, h.technicianId),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanTaken',
    );
    await expectRefused(
      h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: other.use }, h.technicianId),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanTaken',
    );

    await h.runInventory('putBackPart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);
    expect(await onHand(h, lcd)).toBe(5);
    expect(await out(h, s, lcd)).toBe(0);
    await expectRefused(
      h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanTaken',
    );
  });

  test('once the servisan is done, only an owner can correct its parts', async () => {
    const h = await harness(6202);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);
    await h.run(
      'markRepaired',
      { ticketId: s.ticketId, afterPhotos: [h.photo(2)] },
      h.technicianId,
    );

    for (const userId of [h.technicianId, h.cashierId]) {
      await expectRefused(
        h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, userId),
        'INVALID_TRANSITION',
        'repair.refusal.partsNotInWork',
      );
    }
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.storeOwnerId);
    expect(await onHand(h, lcd)).toBe(4);
    expect(await out(h, s, lcd)).toBe(1);
  });

  test('on a shared device the owner proves a correction with the approval PIN, not a take in work', async () => {
    let proven = true;
    const h = await openRepairHarness(6210, undefined, { decisionProven: () => proven });
    open.push(h);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);
    proven = false;
    // A take while the servisan is in work decides nothing, whoever makes it.
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.storeOwnerId);
    await h.run(
      'markRepaired',
      { ticketId: s.ticketId, afterPhotos: [h.photo(2)] },
      h.technicianId,
    );

    // A part onto a finished servisan leaves the shelf with no work for it: the owner's PIN.
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.storeOwnerId),
      'PERMISSION_DENIED',
      'platform.refusal.decisionNeedsPin',
    );
    proven = true;
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.storeOwnerId);
    expect(await out(h, s, lcd)).toBe(2);
  });

  test('a cancelled servisan keeps its parts out until an owner puts them back', async () => {
    const h = await harness(6203);
    const lcd = await addItem(h, 'LCD', 2);
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    await h.run('cancelTicket', { ticketId: s.ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);

    await expectRefused(
      h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );
    expect(await out(h, s, lcd)).toBe(1);
    // Its work stopped: no part comes off the shelf for it any more, not even an owner's.
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.ownerId),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.ownerId);
    expect(await onHand(h, lcd)).toBe(2);
  });
});

describe('the parts list and counts', () => {
  test('the table sorts by name or stock across every page and counts every match', async () => {
    const h = await harness(91);
    await addItem(h, 'LCD Oppo A5s', 3);
    await addItem(h, 'Baterai Redmi 9', 10);
    await addItem(h, 'Battery iPhone 11', 0);
    const names = async (input: Record<string, unknown>) =>
      (await h.queryInventory('listItems', input, h.ownerId)).rows.map(
        (row) => (row as { name: string }).name,
      );
    expect(await names({ sort: 'stock.desc' })).toEqual([
      'Baterai Redmi 9',
      'LCD Oppo A5s',
      'Battery iPhone 11',
    ]);
    expect(await names({ sort: 'name.desc', limit: 1, offset: 1 })).toEqual(['Battery iPhone 11']);
    // A search sorted by a column orders every match, not only the best ones.
    expect(await names({ text: 'batre', sort: 'stock.asc' })).toEqual([
      'Battery iPhone 11',
      'Baterai Redmi 9',
    ]);
    const count = async (input: Record<string, unknown>) =>
      (await h.queryInventory('countItems', input, h.ownerId)).rows[0].count as number;
    expect(await count({})).toBe(3);
    expect(await count({ text: 'batre' })).toBe(2);
    expect(await count({ filter: 'outOfStock' })).toBe(1);
  });

  test('only owners add parts and count stock', async () => {
    const h = await harness(6301);
    for (const userId of [h.cashierId, h.technicianId]) {
      await expectRefused(
        h.runInventory('addItem', { name: 'LCD', code: null, fits: [] }, userId),
        'PERMISSION_DENIED',
      );
    }
    const lcd = await addItem(h, 'LCD', 0);
    await expectRefused(
      h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 9 }] }, h.technicianId),
      'PERMISSION_DENIED',
    );
  });

  test('a count sets the stock and records what the phone showed before', async () => {
    const h = await harness(6302);
    const lcd = await addItem(h, 'LCD', 4);
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 3 }], note: 'Satu pecah' },
      h.storeOwnerId,
    );
    const part = (await h.queryInventory('getItem', { itemId: lcd }, h.ownerId)).rows[0];
    expect(part.onHand).toBe(3);
    expect(part.movements[0]).toMatchObject({ kind: 'counted', counted: 3, qty: -1 });
  });

  test('a count that lowers stock says why, here and on the server; one that finds more need not', async () => {
    const h = await harness(6311);
    const lcd = await addItem(h, 'LCD', 4);
    await expectRefused(
      h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 3 }] }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    expect(await onHand(h, lcd)).toBe(4);
    await h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 6 }] }, h.storeOwnerId);
    expect(await onHand(h, lcd)).toBe(6);
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 5 }], note: 'Satu rusak' },
      h.storeOwnerId,
    );
    // A device that skips the check: the rule refuses the same write-off with no reason.
    const lowered = (await h.ownOps())
      .filter((op) => op.type === 'inventory.stock_counted')
      .at(-1)!;
    const forged = {
      ...lowered,
      entityId: '0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1a90',
      payload: { ...(lowered.payload as object), note: null },
    };
    await expectRefused(
      h.checkRule(forged as never),
      'VALIDATION_FAILED',
      'inventory.refusal.reasonRequired',
    );
    await expect(
      h.checkRule({ ...lowered, entityId: '0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1a91' } as never),
    ).resolves.toBeUndefined();
  });

  test('a count is flagged as lowering stock when it finds fewer than the store held, whatever the phone showed', async () => {
    const h = await harness(6312);
    const lcd = await addItem(h, 'LCD', 4);
    await h.runInventory('countStock', { counts: [{ itemId: lcd, counted: 6 }] }, h.storeOwnerId);
    const found = (await h.ownOps()).at(-1)!;
    expect(await countLowersStock(h.db as never, found)).toBe(false);
    const as = (payload: object, n: number) => ({
      ...found,
      entityId: `0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1c0${String(n)}`,
      timestamp: found.timestamp + 1_000,
      payload: { ...(found.payload as object), ...payload },
    });
    // A phone that had not heard of the 6 (or claims it held nothing) counts 5: parts written off.
    expect(await countLowersStock(h.db as never, as({ counted: 5, expected: 5 }, 1))).toBe(true);
    expect(await countLowersStock(h.db as never, as({ counted: 5, expected: 0 }, 2))).toBe(true);
    // Lower than the phone showed is flagged as before; matching the shelf is not.
    expect(await countLowersStock(h.db as never, as({ counted: 6, expected: 7 }, 3))).toBe(true);
    expect(await countLowersStock(h.db as never, as({ counted: 6, expected: 6 }, 4))).toBe(false);
    // Judged as of its moment: before the 6 was counted the store held 4.
    expect(
      await countLowersStock(h.db as never, {
        ...as({ counted: 4, expected: 4 }, 5),
        timestamp: found.timestamp - 1,
      }),
    ).toBe(false);
  });

  /**
   * Two phones in one store that synced once, then went offline. The harness clocks put every
   * change on `early` before every change on `late`, as when one happened first in the shop.
   */
  async function twoPhones(seed: number) {
    const early = await harness(seed);
    const lcd = await addItem(early, 'LCD', 5);
    const s = await inWork(early);
    const late = await openRepairHarness(seed + 1, {
      tenantId: early.tenantId,
      storeId: early.storeId,
      users: [
        early.cashierId,
        early.technicianId,
        early.technician2Id,
        early.zeroUserId,
        early.ownerId,
        early.storeOwnerId,
      ],
    });
    open.push(late);
    let arrival = 1;
    for (const op of await early.ownOps()) await late.deliverPulled(op, arrival++);
    const synced = new Set((await early.ownOps()).map((op) => op.id));
    /** Both phones come back online and exchange what they did offline. */
    const sync = async () => {
      for (const op of await early.ownOps()) {
        if (!synced.has(op.id)) await late.deliverPulled(op, arrival++);
      }
      for (const op of await late.ownOps()) {
        if (!synced.has(op.id)) await early.deliverPulled(op, 1000 + arrival++);
      }
    };
    const both = async () => [await onHand(early, lcd), await onHand(late, lcd)];
    return { early, late, lcd, s, sync, both };
  }

  test('a take made after a count, synced after it, still comes off', async () => {
    const { early, late, lcd, s, sync, both } = await twoPhones(6303);
    await early.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 5 }] },
      early.storeOwnerId,
    );
    await late.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, late.technicianId);
    await sync();
    expect(await both()).toStrictEqual([4, 4]);
  });

  test('a take made before a count is already in what was counted', async () => {
    const { early, late, lcd, s, sync, both } = await twoPhones(6305);
    await early.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, early.technicianId);
    // The owner counts the shelf after the part left it, on a phone that has not heard of the take.
    await late.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 4 }], note: 'Satu dipakai' },
      late.storeOwnerId,
    );
    await sync();
    expect(await both()).toStrictEqual([4, 4]);
  });

  test('a part taken offline before an owner archived it is still accepted; one taken after is not', async () => {
    const { early, late, lcd, s } = await twoPhones(6309);
    await early.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, early.technicianId);
    await late.runInventory(
      'editItem',
      { itemId: lcd, name: 'LCD', code: null, fits: [], archived: true },
      late.storeOwnerId,
    );
    const [before] = (await early.ownOps()).slice(-1);
    // Judged where the archive already landed, as the server would.
    await expect(late.checkRule(before!)).resolves.toBeUndefined();
    // The same take, had the phone's clock put it after the archive.
    await expectRefused(
      late.checkRule({ ...before!, timestamp: Number.MAX_SAFE_INTEGER }),
      'INVALID_TRANSITION',
      'inventory.refusal.itemArchived',
    );
  });

  test('a part taken offline while the servisan was in work stands after another phone cancelled or finished it', async () => {
    for (const [seed, finish] of [
      [6311, 'cancel'],
      [6313, 'repaired'],
    ] as const) {
      const { early, late, lcd, s, sync, both } = await twoPhones(seed);
      await early.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, early.technicianId);
      if (finish === 'cancel') {
        await late.run(
          'cancelTicket',
          { ticketId: s.ticketId, reason: 'Batal', fee: 0 },
          late.storeOwnerId,
        );
      } else {
        await late.run(
          'markRepaired',
          { ticketId: s.ticketId, afterPhotos: [late.photo(2)] },
          late.technicianId,
        );
      }
      const [take] = (await early.ownOps()).slice(-1);
      // Judged where the cancel or the finish already landed, as the server would.
      await expect(late.checkRule(take!)).resolves.toBeUndefined();
      // The same take, had the phone's clock put it after: refused (its technician corrects nothing).
      const staff = {
        holdsPermission: (_userId: string, permissionId: string) =>
          Promise.resolve(permissionId !== 'inventory.correct_use'),
      };
      await expectRefused(
        late.checkRule({ ...take!, timestamp: Number.MAX_SAFE_INTEGER }, undefined, staff),
        'INVALID_TRANSITION',
        'repair.refusal.partsNotInWork',
      );
      await sync();
      expect(await both()).toStrictEqual([4, 4]);
    }
  });

  test('a part taken or put back offline stands after the counter gave the servisan to someone else', async () => {
    const { early, late, lcd, s, both } = await twoPhones(6317);
    await early.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, early.technicianId);
    await early.runInventory(
      'putBackPart',
      { itemId: lcd, qty: 1, use: s.use },
      early.technicianId,
    );
    const [take, back] = (await early.ownOps()).slice(-2);
    await late.run(
      'assignTechnician',
      { ticketId: s.ticketId, technicianId: late.technician2Id },
      late.cashierId,
    );
    const staff = { holdsPermission: () => Promise.resolve(false) };
    // Made while it was theirs.
    await expect(late.checkRule(take!, undefined, staff)).resolves.toBeUndefined();
    // Made after it was given away: only a phone that had not heard of that may still say so.
    const after = { ...take!, timestamp: Number.MAX_SAFE_INTEGER };
    await expectRefused(
      late.checkRule(after, undefined, staff),
      'PERMISSION_DENIED',
      'repair.refusal.partsNotYours',
    );
    const [given] = (await late.ownOps()).slice(-1);
    const unheard = {
      ...staff,
      unheardFrom: (types: readonly string[]) =>
        Promise.resolve(types.includes(given!.type) ? given!.timestamp : null),
    };
    await expect(late.checkRule(after, undefined, unheard)).resolves.toBeUndefined();
    // Nor may a clock set back to when it was theirs, once the phone had pulled who holds it now.
    const pulled = () => Promise.resolve(true);
    for (const op of [take!, after]) {
      await expectRefused(
        late.checkRule(op, undefined, { ...unheard, pulled }),
        'PERMISSION_DENIED',
        'repair.refusal.partsNotYours',
      );
    }
    // Someone who never held it gains nothing by not having heard.
    await expectRefused(
      late.checkRule({ ...after, userId: late.zeroUserId }, undefined, unheard),
      'PERMISSION_DENIED',
      'repair.refusal.partsNotYours',
    );
    await late.deliverPulled(take!, 5000);
    await expect(late.checkRule(back!, undefined, staff)).resolves.toBeUndefined();
    await late.deliverPulled(back!, 5001);
    await early.deliverPulled(given!, 5002);
    expect(await both()).toStrictEqual([4, 4]);
  });

  test('a part taken after Buka lagi stands once the servisan moved on; one after HP hilang does not', async () => {
    const h = await harness(6315);
    const lcd = await addItem(h, 'LCD', 5);
    const s = await inWork(h);
    await h.run('cancelTicket', { ticketId: s.ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    await h.run(
      'reopenCancelled',
      { ticketId: s.ticketId, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    const [take] = (await h.ownOps()).slice(-1);
    await h.run(
      'markRepaired',
      { ticketId: s.ticketId, afterPhotos: [h.photo(2)] },
      h.technicianId,
    );
    // The same take, as a second part a phone took then and synced only now.
    const again = (n: number, change: object = {}) =>
      ({
        ...take!,
        entityId: `0b5e0f2a-6c1d-4e7b-9a3f-2d8c4b6e1d0${String(n)}`,
        ...change,
      }) as never;
    // Its technician holds no correction: only the reopened work makes the take stand.
    const staff = {
      holdsPermission: (_userId: string, permissionId: string) =>
        Promise.resolve(permissionId !== 'inventory.correct_use'),
    };
    await expect(h.checkRule(again(1), undefined, staff)).resolves.toBeUndefined();

    const lost = await inWork(h);
    await h.run('markDeviceLost', { ticketId: lost.ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    await expectRefused(
      h.checkRule(
        again(2, {
          timestamp: Number.MAX_SAFE_INTEGER,
          payload: { ...(take!.payload as object), use: lost.use },
        }),
        undefined,
        staff,
      ),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );
  });

  test('of two counts made offline, the later one stands', async () => {
    const { early, late, lcd, sync, both } = await twoPhones(6307);
    await early.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 3 }], note: 'Selisih' },
      early.storeOwnerId,
    );
    await late.runInventory(
      'countStock',
      { counts: [{ itemId: lcd, counted: 2 }], note: 'Selisih' },
      late.storeOwnerId,
    );
    await sync();
    expect(await both()).toStrictEqual([2, 2]);
  });
});

describe('when parts may move', () => {
  test('a servisan waiting for a part is still in work: the wrong part can go back', async () => {
    const h = await harness(6401);
    const lcd = await addItem(h, 'LCD', 2);
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    await h.run('markWaitingForParts', { ticketId: s.ticketId, note: 'LCD salah' }, h.technicianId);
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.technicianId);
    expect(await onHand(h, lcd)).toBe(2);
  });

  test('a part taken before a start was undone can still go back, but no new one is taken', async () => {
    const h = await harness(6403);
    const lcd = await addItem(h, 'LCD', 3);
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s.use }, h.technicianId);
    await h.run(
      'undoChange',
      { ticketId: s.ticketId, change: 'repair.work_started' },
      h.technicianId,
    );
    await expectRefused(
      h.runInventory('takePart', { itemId: lcd, qty: 1, use: s.use }, h.cashierId),
      'INVALID_TRANSITION',
      'repair.refusal.partsNotInWork',
    );
    // The screens offer the same: putting back, not taking.
    const row = (await h.query('getTicket', { ticketId: s.ticketId }, h.ownerId)).rows[0];
    const cashier = (id: string) => h.hasPermission(h.cashierId, id);
    expect(canUseParts(row, h.cashierId, cashier)).toBe(true);
    expect(canTakeParts(row, h.cashierId, cashier)).toBe(false);
    // The counter puts one back, an owner the other.
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.cashierId);
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: s.use }, h.storeOwnerId);
    expect(await onHand(h, lcd)).toBe(3);
    expect(await out(h, s, lcd)).toBe(0);
  });

  test('a lost phone is offered no new part, only putting back what is out', async () => {
    const h = await harness(6403);
    const s = await inWork(h);
    await h.run('markDeviceLost', { ticketId: s.ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    const row = (await h.query('getTicket', { ticketId: s.ticketId }, h.ownerId)).rows[0];
    const owner = (id: string) => h.hasPermission(h.storeOwnerId, id);
    expect(canUseParts(row, h.storeOwnerId, owner)).toBe(true);
    expect(canTakeParts(row, h.storeOwnerId, owner)).toBe(false);
  });

  test('nobody, not even an owner, draws parts for a servisan before work starts', async () => {
    const h = await harness(6402);
    const lcd = await addItem(h, 'LCD', 2);
    const waiting = await servisan(h);
    for (const userId of [h.ownerId, h.storeOwnerId]) {
      await expectRefused(
        h.runInventory('takePart', { itemId: lcd, qty: 1, use: waiting.use }, userId),
        'INVALID_TRANSITION',
        'repair.refusal.partsNotInWork',
      );
    }
  });
});

describe('searching the parts list', () => {
  // Regression: a search read only as many hits as the page, then dropped those the filter did
  // not want, so pages came back short and paging stopped early.
  test('a filtered search still fills its pages and pages to the end', async () => {
    const h = await harness(6501);
    const s = await inWork(h);
    const below: string[] = [];
    for (let n = 1; n <= 24; n += 1) {
      const itemId = await addItem(h, `LCD tipe ${String(n)}`, 1);
      if (n % 8 === 0) {
        await h.runInventory('takePart', { itemId, qty: 2, use: s.use }, h.technicianId);
        below.push(itemId);
      }
    }
    const seen: string[] = [];
    let offset = 0;
    for (;;) {
      const page = await h.queryInventory(
        'listItems',
        { text: 'lcd', filter: 'belowZero', limit: 2, offset },
        h.ownerId,
      );
      seen.push(...page.rows.map((row) => row.id as string));
      if (page.nextCursor === null) break;
      expect(page.rows).toHaveLength(2);
      offset = Number(page.nextCursor);
    }
    expect(seen.sort()).toStrictEqual([...below].sort());
  });
});

describe('the phones a part fits', () => {
  test('any name a servisan or the catalog can hold fits, and the take step can look it up', async () => {
    const h = await harness(6603);
    const brand = 'B'.repeat(100);
    const model = 'M'.repeat(200);
    await h.runInventory(
      'addItem',
      { name: 'LCD', code: null, fits: [{ brand, model }] },
      h.storeOwnerId,
    );
    const found = await h.queryInventory('itemsFitting', { brand, model }, h.technicianId);
    expect(found.rows.map((row) => row['name'])).toStrictEqual(['LCD']);
  });

  test('a part for the S10 is not one for the S10+, and one part may fit both', async () => {
    const h = await harness(6604);
    const fit = (model: string) => ({ brand: 'Samsung', model });
    for (const [name, fits] of [
      ['LCD S10', [fit('Galaxy S10')]],
      ['LCD S10 Plus', [fit('Galaxy S10+')]],
      ['Tempered S10', [fit('Galaxy S10'), fit('Galaxy S10+')]],
    ] as const) {
      await h.runInventory('addItem', { name, code: null, fits: [...fits] }, h.storeOwnerId);
    }
    const names = async (model: string) =>
      (await h.queryInventory('itemsFitting', fit(model), h.technicianId)).rows.map(
        (row) => row['name'],
      );
    expect(await names('Galaxy S10')).toStrictEqual(['LCD S10', 'Tempered S10']);
    expect(await names('Galaxy S10 Plus')).toStrictEqual(['LCD S10 Plus', 'Tempered S10']);
    // As staff write it at the counter, the series left out.
    expect(await names('S10')).toStrictEqual(['LCD S10', 'Tempered S10']);
    expect(await names('S10Plus')).toStrictEqual(['LCD S10 Plus', 'Tempered S10']);
  });

  test('a part for a phone of OnePlus is found, with a plus of its own or without', async () => {
    const h = await harness(6605);
    const fit = (model: string, brand = 'OnePlus') => ({ brand, model });
    for (const model of ['Pad+', 'Pad', '12']) {
      await h.runInventory(
        'addItem',
        { name: `LCD ${model}`, code: null, fits: [fit(model)] },
        h.storeOwnerId,
      );
    }
    const names = async (model: string) =>
      (await h.queryInventory('itemsFitting', fit(model), h.technicianId)).rows.map(
        (row) => row['name'],
      );
    expect(await names('Pad+')).toStrictEqual(['LCD Pad+']);
    expect(await names('Pad Plus')).toStrictEqual(['LCD Pad+']);
    expect(await names('Pad')).toStrictEqual(['LCD Pad']);
    expect(await names('12')).toStrictEqual(['LCD 12']);
  });

  test('models are kept in order, once each, and an edit replaces them', async () => {
    const h = await harness(6601);
    const { itemId } = (await h.runInventory(
      'addItem',
      {
        name: 'LCD A14',
        code: null,
        fits: [
          { brand: 'Samsung', model: 'Galaxy A14' },
          { brand: 'samsung', model: 'galaxy a-14' },
          { brand: '', model: 'A14 5G' },
        ],
      },
      h.storeOwnerId,
    )) as { itemId: string };
    let part = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0];
    expect(part.models).toStrictEqual([
      { brand: 'Samsung', model: 'Galaxy A14' },
      { brand: '', model: 'A14 5G' },
    ]);
    expect(part.fits).toBe('Samsung Galaxy A14, A14 5G');

    await h.runInventory(
      'editItem',
      {
        itemId,
        name: 'LCD A14',
        code: null,
        fits: [{ brand: 'Samsung', model: 'Galaxy A15' }],
        archived: false,
      },
      h.storeOwnerId,
    );
    part = (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0];
    expect(part.models).toStrictEqual([{ brand: 'Samsung', model: 'Galaxy A15' }]);
  });

  test('a servisan’s phone finds the parts that fit it, however it was written', async () => {
    const h = await harness(6602);
    const add = async (name: string, fits: { brand: string; model: string }[]) =>
      (
        (await h.runInventory('addItem', { name, code: null, fits }, h.storeOwnerId)) as {
          itemId: string;
        }
      ).itemId;
    const lcd = await add('LCD A57', [{ brand: 'Oppo', model: 'A57' }]);
    const port = await add('Konektor A57', [{ brand: '', model: 'A57' }]);
    await add('LCD A16', [{ brand: 'Oppo', model: 'A16' }]);
    const fitting = await h.queryInventory(
      'itemsFitting',
      { brand: 'OPPO', model: 'A-57' },
      h.technicianId,
    );
    expect(fitting.rows.map((row) => row.id).sort()).toStrictEqual([lcd, port].sort());
  });
});
