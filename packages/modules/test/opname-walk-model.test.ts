// Stock opname walked at random while the store keeps working, by an owner's phone and the counter,
// each offline in turns. The counter sells and counts what is really on the shelf and in Rusak; the
// owner's phone moves pieces to Rusak, starts and approves opnames, and asks for recounts. Pieces
// also go missing unrecorded now and then. A server judges every push in the order it arrives.
// Whatever the interleaving, once everything is synced:
// - nothing offered is refused;
// - all three read the same stock;
// - each part's stock is what is really there, plus what went missing after the count an approved
//   opname applied (the shop cannot know that yet), and Rusak is exactly what is there.
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, expect, test } from 'vitest';

import type { OpnameSheet } from '../src/inventory/opname/queries.js';
import { countBlocked } from '../src/inventory/opname/view.js';
import type { RepairHarness } from './support/repair-harness.js';
import { walkStore } from './support/walk-store.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const START = 12;
const WALKS = Number(process.env['OPNAME_WALKS'] ?? 6);
const FIRST_SEED = Number(process.env['OPNAME_WALK_SEED'] ?? 7101);
const STEPS = 40;
// A part sent back for a recount is counted by someone else; a phone that has not heard of the ask
// yet may count it offline, and that count is refused with why. So is a count or an end made offline
// after the other phone ended the counting. Every other refusal is a finding.
const EXPECTED_REFUSALS = new Set([
  'inventory.opname_counted: inventory.refusal.recountByOther',
  'inventory.opname_counted: inventory.refusal.opnameNotCounting',
  'inventory.opname_submitted: inventory.refusal.opnameNotCounting',
]);

async function stockOf(h: RepairHarness, itemId: string) {
  const row = (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as
    { onHand: number; rusak: number } | undefined;
  return row === undefined ? { onHand: 0, rusak: 0 } : { onHand: row.onHand, rusak: row.rusak };
}

/** The opname as this phone reads it, or null when it has not heard of it. */
async function sheetOn(h: RepairHarness, opnameId: string): Promise<OpnameSheet | null> {
  const page = await h
    .queryInventory('opnameSheet', { opnameId }, h.storeOwnerId)
    .catch(() => null);
  return (page?.rows[0] as OpnameSheet | undefined) ?? null;
}

interface OpnameAt {
  readonly id: string;
  /** When each part was last counted in it, by the counting phone's clock. */
  readonly countedAt: Map<string, number>;
  /** Who counted each part last: a recount goes to someone else. */
  readonly countedBy: Map<string, string>;
}

test('stock opname while the store works offline: what is approved is what is there', async () => {
  const problems: string[] = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS && problems.length === 0; seed += 1) {
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const { owner, counter, server, push, pull, syncAll, tick, refused } = await walkStore(
      seed * 10,
      open,
      EXPECTED_REFUSALS,
    );
    const items: string[] = [];
    for (const name of ['LCD Redmi Note 10', 'Baterai A12', 'Softcase iPhone 13']) {
      const { itemId } = (await owner.runInventory(
        'addItem',
        { name, code: null, fits: [] },
        owner.storeOwnerId,
      )) as { itemId: string };
      await owner.runInventory(
        'countStock',
        { counts: [{ itemId, counted: START }] },
        owner.storeOwnerId,
      );
      await owner.sales(
        'setPrices',
        { itemId, prices: [{ categoryId: owner.tenantId, price: 50_000 }] },
        owner.ownerId,
      );
      items.push(itemId);
    }
    await syncAll();
    tick(0);

    // What is really there, and what went missing unrecorded, each with when.
    const shelf = new Map(items.map((id) => [id, START]));
    const rusak = new Map(items.map((id) => [id, 0]));
    const losses: { itemId: string; at: number }[] = [];
    // From when on a part's losses are still unknown to the shop: its count an approved opname
    // applied, or the start.
    const knownUpTo = new Map(items.map((id) => [id, 0]));
    let opname: OpnameAt | null = null;
    const path: string[] = [];
    const now = () => counter.now();

    for (let step = 0; step < STEPS; step += 1) {
      // One clock for the shop: both phones move on together.
      tick(1_000 + Math.floor(prng() * 60_000));
      const roll = prng();
      const itemId = pick(items);
      const name = `#${items.indexOf(itemId)}`;
      if (roll < 0.2) {
        const qty = 1 + Math.floor(prng() * 2);
        if (shelf.get(itemId)! < qty) continue;
        await counter.sales(
          'recordSale',
          {
            customerId: null,
            lines: [{ itemId, qty }],
            payments: [{ account: 'cash', amount: 50_000 * qty }],
          },
          counter.cashierId,
        );
        shelf.set(itemId, shelf.get(itemId)! - qty);
        path.push(`counter sells ${qty} ${name}`);
      } else if (roll < 0.3) {
        if (shelf.get(itemId)! < 1) continue;
        await owner.runInventory(
          'moveToRusak',
          { itemId, qty: 1, note: 'Layar retak', cause: 'store' },
          owner.storeOwnerId,
        );
        shelf.set(itemId, shelf.get(itemId)! - 1);
        rusak.set(itemId, rusak.get(itemId)! + 1);
        path.push(`owner moves 1 ${name} to Rusak`);
      } else if (roll < 0.38) {
        if (shelf.get(itemId)! < 1) continue;
        shelf.set(itemId, shelf.get(itemId)! - 1);
        losses.push({ itemId, at: now() });
        path.push(`1 ${name} goes missing`);
      } else if (roll < 0.48) {
        if (opname !== null) continue;
        await syncAll();
        const { opnameId } = (await owner.runInventory(
          'startOpname',
          { categoryIds: null, note: null },
          owner.storeOwnerId,
        )) as { opnameId: string };
        opname = { id: opnameId, countedAt: new Map(), countedBy: new Map() };
        path.push('owner starts an opname');
        await push(owner);
        await pull(counter);
      } else if (roll < 0.68) {
        if (opname === null) continue;
        // The Manajer at the counter counts what is there, shelf and Rusak, as its sheet offers.
        const sheet = await sheetOn(counter, opname.id);
        const line = sheet?.lines.find((one) => one.itemId === itemId);
        if (sheet?.opname.stage !== 'counting' || line === undefined) continue;
        if (countBlocked(line, counter.managerId)) continue;
        await counter.runInventory(
          'countOpname',
          {
            opnameId: opname.id,
            sheetId: null,
            counts: [
              { itemId, counted: shelf.get(itemId)! },
              { itemId, counted: rusak.get(itemId)!, rusak: true },
            ],
          },
          counter.managerId,
        );
        opname.countedAt.set(itemId, now());
        opname.countedBy.set(itemId, counter.managerId);
        path.push(`counter counts ${name}: ${shelf.get(itemId)}/${rusak.get(itemId)}`);
      } else if (roll < 0.74) {
        if (opname === null || opname.countedAt.size < items.length) continue;
        // Whichever phone reads it as counting ends it.
        const at = pick([counter, owner]);
        if ((await sheetOn(at, opname.id))?.opname.stage !== 'counting') continue;
        await at.runInventory('submitOpname', { opnameId: opname.id }, at.managerId);
        path.push(`${at === owner ? 'owner' : 'counter'} ends the counting`);
      } else if (roll < 0.82) {
        if (opname === null) continue;
        // The owner decides on what their phone reads as ended.
        await push(counter);
        await pull(owner);
        if ((await sheetOn(owner, opname.id))?.opname.stage !== 'submitted') continue;
        if (prng() < 0.3) {
          // Sent back for a recount, by someone else: counted again on the owner's phone.
          const by =
            opname.countedBy.get(itemId) === owner.storeOwnerId
              ? owner.managerId
              : owner.storeOwnerId;
          await owner.runInventory(
            'askOpnameRecount',
            { opnameId: opname.id, itemIds: [itemId], note: 'Cek lagi' },
            owner.ownerId,
          );
          await owner.runInventory(
            'countOpname',
            {
              opnameId: opname.id,
              sheetId: null,
              counts: [
                { itemId, counted: shelf.get(itemId)! },
                { itemId, counted: rusak.get(itemId)!, rusak: true },
              ],
            },
            by,
          );
          opname.countedAt.set(itemId, now());
          opname.countedBy.set(itemId, by);
          path.push(`owner asks a recount of ${name} and counts it`);
          continue;
        }
        // What the approval stands on: the counts the owner's phone holds, each as of when it was made.
        const decided = await sheetOn(owner, opname.id);
        await owner.runInventory(
          'approveOpname',
          { opnameId: opname.id, missingAsZero: false, note: null },
          owner.ownerId,
        );
        for (const line of decided!.lines) {
          if (line.countedAt !== null) knownUpTo.set(line.itemId, line.countedAt);
        }
        opname = null;
        path.push('owner approves');
      } else {
        // Someone gets a signal.
        const who = pick([owner, counter]);
        await push(who);
        await pull(who);
        path.push(`${who === owner ? 'owner' : 'counter'} syncs`);
      }
    }
    await syncAll();

    const where = `seed ${seed}: ${path.join(' > ')}`;
    if (process.env['OPNAME_WALK_DEBUG']) console.log(where);
    if (refused.length > 0) problems.push(`${where} :: refused ${refused.join(', ')}`);
    for (const itemId of items) {
      const name = `#${items.indexOf(itemId)}`;
      const unknown = losses.filter(
        (loss) => loss.itemId === itemId && loss.at > knownUpTo.get(itemId)!,
      ).length;
      const expected = { onHand: shelf.get(itemId)! + unknown, rusak: rusak.get(itemId)! };
      for (const [label, h] of [
        ['owner', owner],
        ['counter', counter],
        ['server', server],
      ] as const) {
        const got = await stockOf(h, itemId);
        if (got.onHand !== expected.onHand || got.rusak !== expected.rusak) {
          if (process.env['OPNAME_WALK_DEBUG'] && label === 'server') {
            const row = (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as {
              movements: unknown[];
            };
            console.log(JSON.stringify(row.movements, null, 1));
          }
          problems.push(
            `${where} :: ${label} reads ${name} ${got.onHand}/${got.rusak}, there are ${expected.onHand}/${expected.rusak}`,
          );
        }
      }
    }
  }
  expect(problems).toEqual([]);
}, 600_000);
