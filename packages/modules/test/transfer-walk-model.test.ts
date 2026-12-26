// Kiriman between two stores, walked at random with both phones offline in turns: the sending
// store sends, cancels and settles what did not arrive; the receiving store counts parts in
// and voids what it counted by mistake. Each
// phone only does what its screen offers (`can` on the Kiriman), and a server judges every push in
// the order it arrives with each type's rule, as push ingestion does. Whatever the interleaving:
// - nothing a screen offered is refused by the server;
// - once everything is synced, both phones read every Kiriman the same, and every part is
//   somewhere: on a shelf at either store, still on its way, or written off
//   (stock A + stock B + Belum sampai + written off - found again + borne broken == what A started
//   with; what B pays for of broken pieces enters its Rusak by the server, which is not run here);
// - settling everything left open closes every Kiriman;
// - store B also asks A for parts (Permintaan); A answers with a Kiriman or declines, B takes one
//   back. A request answered, declined and taken back on two phones offline ends one way on both
//   phones, and a Kiriman sent for a request taken back meanwhile still goes (the parts left A).
import { markSyncResult, refusalKeyOf } from '@bolusi/core';
import type { MediaRef, SignedOperation } from '@bolusi/schemas';
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, expect, test } from 'vitest';

import { inventoryModule } from '../src/index.js';
import type { TransferDetailRow } from '../src/inventory/index.js';
import { stillToCome, unanswered } from '../src/inventory/transfers/state.js';
import type { StockRequestRow } from '../src/inventory/transfers/requests.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const PHOTO: MediaRef = {
  mediaId: '01920000-0000-7000-8000-00000000f0f0',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 1_000,
  capturedAt: 1,
  location: null,
  userId: '01920000-0000-7000-8000-00000000f0f1',
  deviceId: '01920000-0000-7000-8000-00000000f0f2',
};
const START = 12;
const SEEDS = Number(process.env.TRANSFER_WALKS ?? 6);
const FIRST_SEED = Number(process.env.TRANSFER_WALK_SEED ?? 5101);
const STEPS = 30;
// A cancel is only for a Kiriman nothing arrived on, and a settlement only for parts still missing:
// one the sender made offline, crossing an arrival the server already took, is refused with the
// parts it would have taken back (else they would be on both shelves), and the phone that made it
// shows the refusal. Every other refusal is a finding.
// A request answers once: a second answer from the other phone, offline, is refused (a Kiriman sent
// with it still stands).
const EXPECTED_REFUSALS = new Set([
  'inventory.stock_request_answered: inventory.refusal.requestClosed',
  'inventory.stock_request_answered: inventory.refusal.requestClosedSent',
  'inventory.stock_request_declined: inventory.refusal.requestClosed',
  'inventory.stock_request_withdrawn: inventory.refusal.requestClosed',
  'inventory.transfer_cancelled: inventory.refusal.nothingToCancel',
  'inventory.transfer_settled: inventory.refusal.nothingToSettle',
  'inventory.stock_received: inventory.refusal.transferMismatch',
  // A report taken back while the owner decided on it, or the other way round: the first stands.
  'inventory.transfer_damage_withdrawn: inventory.refusal.damageDecided',
  // Reported broken on a Kiriman cancelled meanwhile: the sender has its parts back on the shelf.
  'inventory.transfer_damage_reported: inventory.refusal.transferCancelled',
  'inventory.stock_sent: inventory.refusal.transferMismatch',
]);

async function stores(seed: number) {
  const a = await openRepairHarness(seed);
  const users = [
    a.cashierId,
    a.technicianId,
    a.technician2Id,
    a.zeroUserId,
    a.ownerId,
    a.storeOwnerId,
  ];
  const b = await openRepairHarness(seed + 1, {
    tenantId: a.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users,
  });
  // The server holds both stores' records; it is store A's harness only in name.
  const server = await openRepairHarness(seed + 2, {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users,
  });
  open.push(a, b, server);
  // B's clock runs ahead of A's, so an arrival B counts offline is often dated after a cancel or a
  // settlement it crossed: it stands all the same, since the parts are at B.
  b.advance(a.now() - b.now() + 600_000);

  const arrival = new Map<RepairHarness, number>();
  const deliver = async (to: RepairHarness, op: SignedOperation) => {
    const n = (arrival.get(to) ?? 0) + 1;
    arrival.set(to, n);
    await to.deliverPulled(op, n);
  };
  const pushed = new Set<string>();
  const accepted: SignedOperation[] = [];
  const refused: string[] = [];
  const push = async (from: RepairHarness) => {
    for (const op of await from.ownOps()) {
      if (pushed.has(op.id)) continue;
      pushed.add(op.id);
      try {
        await server.checkRule(op);
      } catch (error) {
        const why = `${op.type}: ${refusalKeyOf(error) ?? String(error)}`;
        if (!EXPECTED_REFUSALS.has(why)) refused.push(why);
        // As the phone does on the verdict (core push.ts): the op never happened, so its record
        // folds again from the ops that still count.
        await markSyncResult(from.db as never, {
          id: op.id,
          currentStatus: 'local',
          event: { kind: 'rejected', rejectionCode: 'INVALID_TRANSITION', rejectionReason: why },
        });
        await from.engine.refoldRefused(op as never);
        continue;
      }
      accepted.push(op);
      await deliver(server, op);
    }
  };
  const got = new Map<RepairHarness, Set<string>>([
    [a, new Set()],
    [b, new Set()],
  ]);
  /** What a store pulls: the tenant's own records, its store's, and ops that name it. */
  const pull = async (to: RepairHarness) => {
    const seen = got.get(to)!;
    const own = new Set((await to.ownOps()).map((op) => op.id));
    for (const op of accepted) {
      if (seen.has(op.id) || own.has(op.id)) continue;
      const declared = inventoryModule.operations[op.type];
      const reaches =
        op.storeId === null ||
        op.storeId === to.storeId ||
        declared?.otherStore?.(op.payload) === to.storeId;
      if (!reaches) continue;
      seen.add(op.id);
      await deliver(to, op);
    }
  };
  const syncAll = async () => {
    for (let i = 0; i < 2; i += 1) {
      await push(a);
      await push(b);
      await pull(a);
      await pull(b);
    }
  };
  return { a, b, push, pull, syncAll, refused };
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  const row = (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0];
  return row === undefined ? 0 : Number(row.onHand);
}

async function requestsAt(h: RepairHarness): Promise<StockRequestRow[]> {
  return (await h.queryInventory('listStockRequests', { now: h.now() }, h.storeOwnerId))
    .rows as StockRequestRow[];
}

async function transferAt(h: RepairHarness, transferId: string): Promise<TransferDetailRow | null> {
  const page = await h
    .queryInventory('getTransfer', { transferId }, h.storeOwnerId)
    .catch(() => null);
  return (page?.rows[0] as TransferDetailRow | undefined) ?? null;
}

test('Kiriman crossing offline: what each store is offered stands, and every part is accounted for', async () => {
  const problems: string[] = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + SEEDS && problems.length === 0; seed += 1) {
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const upTo = (n: number) => 1 + Math.floor(prng() * n);
    const { a, b, push, pull, syncAll, refused } = await stores(seed * 10);
    const items: string[] = [];
    for (const name of ['LCD Redmi Note 10', 'Baterai A12']) {
      const { itemId } = (await a.runInventory(
        'addItem',
        { name, code: null, fits: [] },
        a.storeOwnerId,
      )) as { itemId: string };
      await a.runInventory('countStock', { counts: [{ itemId, counted: START }] }, a.storeOwnerId);
      items.push(itemId);
    }
    await syncAll();
    const transfers: string[] = [];
    const path: string[] = [];
    const tick = () => a.advance(60_000);

    for (let step = 0; step < STEPS; step += 1) {
      const roll = prng();
      // One step in four is about a Permintaan instead.
      if (prng() < 0.25) {
        const ask = prng();
        if (ask < 0.35) {
          const lines = items
            .filter(() => prng() < 0.7)
            .map((itemId) => ({ itemId, qty: upTo(5) }));
          if (lines.length === 0) continue;
          b.advance(1_000);
          await b.runInventory(
            'requestStock',
            { fromStoreId: a.storeId, note: null, lines },
            b.storeOwnerId,
          );
          path.push(`B asks ${lines.map((l) => l.qty).join('+')}`);
        } else if (ask < 0.75) {
          const waiting = (await requestsAt(a)).filter(
            (row) => row.direction === 'in' && row.closedAs === null,
          );
          if (waiting.length === 0) continue;
          const row = pick(waiting);
          if (prng() < 0.7) {
            const detail = (
              await a.queryInventory('getStockRequest', { requestId: row.id }, a.storeOwnerId)
            ).rows[0] as { lines: { itemId: string; qty: number; onHand: number }[] };
            const lines = detail.lines
              .map((line) => ({ itemId: line.itemId, qty: Math.min(line.qty, line.onHand) }))
              .filter((line) => line.qty > 0);
            if (lines.length === 0) continue;
            tick();
            const { transferId } = (await a.runInventory(
              'sendTransfer',
              { toStoreId: b.storeId, note: null, lines, requestId: row.id },
              a.storeOwnerId,
            )) as { transferId: string };
            transfers.push(transferId);
            path.push(`A answers ${lines.map((l) => l.qty).join('+')}`);
          } else {
            tick();
            await a.runInventory(
              'declineStockRequest',
              { requestId: row.id, reason: 'Habis' },
              a.storeOwnerId,
            );
            path.push('A declines');
          }
        } else {
          const waiting = (await requestsAt(b)).filter(
            (row) => row.direction === 'out' && row.closedAs === null,
          );
          if (waiting.length === 0) continue;
          b.advance(1_000);
          await b.runInventory(
            'withdrawStockRequest',
            { requestId: pick(waiting).id },
            b.storeOwnerId,
          );
          path.push('B takes back');
        }
      } else if (roll < 0.15) {
        const lines: { itemId: string; qty: number }[] = [];
        for (const itemId of items) {
          const have = await onHand(a, itemId);
          if (have > 0 && prng() < 0.7) lines.push({ itemId, qty: upTo(Math.min(have, 4)) });
        }
        if (lines.length === 0) continue;
        tick();
        const { transferId } = (await a.runInventory(
          'sendTransfer',
          { toStoreId: b.storeId, note: null, lines },
          a.storeOwnerId,
        )) as { transferId: string };
        transfers.push(transferId);
        path.push(`send ${lines.map((l) => l.qty).join('+')}`);
      } else if (roll < 0.4) {
        const seen = (await Promise.all(transfers.map((id) => transferAt(b, id)))).filter(
          (row): row is TransferDetailRow => row !== null && row.can.receive,
        );
        if (seen.length === 0) continue;
        const row = pick(seen);
        const lines = row.lines
          .filter((line) => stillToCome(line) > 0 && prng() < 0.8)
          .map((line) => ({ itemId: line.itemId, came: upTo(stillToCome(line)) }))
          .map(({ itemId, came }) => ({
            itemId,
            came,
            broken: prng() < 0.6 ? 0 : upTo(came),
          }));
        if (lines.length === 0) continue;
        const broken = lines.filter((line) => line.broken > 0);
        b.advance(1_000);
        await b.runInventory(
          'receiveTransfer',
          {
            transferId: row.id,
            lines: lines.map((line) => ({ itemId: line.itemId, qty: line.came - line.broken })),
            note: null,
            broken:
              broken.length === 0
                ? null
                : {
                    lines: broken.map((line) => ({ itemId: line.itemId, qty: line.broken })),
                    photo: PHOTO,
                    note: null,
                  },
          },
          b.storeOwnerId,
        );
        path.push(
          `B receives ${row.transferNumber} ${lines.map((l) => `${l.came}(${l.broken} broken)`).join('+')}`,
        );
      } else if (roll < 0.5) {
        const rows = (await Promise.all(transfers.map((id) => transferAt(a, id)))).filter(
          (row): row is TransferDetailRow => row !== null && row.can.cancel,
        );
        if (rows.length === 0) continue;
        const row = pick(rows);
        tick();
        await a.runInventory(
          'cancelTransfer',
          { transferId: row.id, reason: 'Batal' },
          a.storeOwnerId,
        );
        path.push(`A cancels ${row.transferNumber}`);
      } else if (roll < 0.53) {
        const seen = (await Promise.all(transfers.map((id) => transferAt(b, id)))).flatMap((row) =>
          (row?.damages ?? []).filter((one) => one.open).map((one) => ({ row: row!, one })),
        );
        if (seen.length === 0) continue;
        const { row, one } = pick(seen);
        b.advance(1_000);
        await b.runInventory(
          'withdrawTransferDamage',
          { transferId: row.id, fromStoreId: a.storeId, damageId: one.id },
          b.storeOwnerId,
        );
        path.push(`B takes back a report on ${row.transferNumber}`);
      } else if (roll < 0.58) {
        const rows = (await Promise.all(transfers.map((id) => transferAt(a, id)))).filter(
          (row): row is TransferDetailRow => row !== null && row.can.decideBroken,
        );
        if (rows.length === 0) continue;
        const row = pick(rows);
        tick();
        const lines = row.lines
          .filter((line) => line.broken > 0)
          .map((line) => ({
            itemId: line.itemId,
            qty: line.broken,
            payer: prng() < 0.5 ? ('sender' as const) : ('receiver' as const),
          }));
        await a.runInventory(
          'decideBroken',
          { transferId: row.id, toStoreId: b.storeId, note: null, lines },
          a.storeOwnerId,
        );
        path.push(
          `A decides ${row.transferNumber} ${lines.map((l) => `${l.payer}${l.qty}`).join('+')}`,
        );
      } else if (roll < 0.62) {
        const seen = (await Promise.all(transfers.map((id) => transferAt(b, id)))).flatMap((row) =>
          (row?.arrivals ?? [])
            .filter((arrival) => arrival.voidedAt === null)
            .map((arrival) => ({ row: row!, arrival })),
        );
        if (seen.length === 0) continue;
        const { row, arrival } = pick(seen);
        b.advance(1_000);
        await b.runInventory(
          'voidTransferArrival',
          { transferId: row.id, arrivalId: arrival.id, reason: 'Salah hitung' },
          b.storeOwnerId,
        );
        path.push(`B voids an arrival of ${row.transferNumber}`);
      } else if (roll < 0.7) {
        const rows = (await Promise.all(transfers.map((id) => transferAt(a, id)))).filter(
          (row): row is TransferDetailRow =>
            row !== null && (row.can.settleMissing || row.can.settleOver),
        );
        if (rows.length === 0) continue;
        const row = pick(rows);
        type Settle = { itemId: string; outcome: 'arrived' | 'back' | 'lost'; qty: number };
        const lines = row.lines.flatMap((line): Settle[] => {
          if (line.missing < 0)
            return [{ itemId: line.itemId, outcome: 'arrived' as const, qty: -line.missing }];
          if (unanswered(line) === 0 || prng() < 0.3) return [];
          return [
            {
              itemId: line.itemId,
              outcome: prng() < 0.5 ? ('back' as const) : ('lost' as const),
              qty: upTo(unanswered(line)),
            },
          ];
        });
        if (lines.length === 0) continue;
        tick();
        await a.runInventory(
          'settleTransfer',
          { transferId: row.id, reason: 'Pecah di jalan', lines },
          a.storeOwnerId,
        );
        path.push(
          `A settles ${row.transferNumber} ${lines.map((l) => `${l.outcome}${l.qty}`).join('+')}`,
        );
      } else if (roll < 0.77) {
        await push(a);
        path.push('A pushes');
      } else if (roll < 0.85) {
        await push(b);
        path.push('B pushes');
      } else if (roll < 0.93) {
        await pull(a);
        path.push('A pulls');
      } else {
        await pull(b);
        path.push('B pulls');
      }
      if (refused.length > 0) {
        problems.push(`seed ${seed}: ${path.join(' > ')} :: refused ${refused.join(', ')}`);
        break;
      }
    }
    if (problems.length > 0) break;

    const check = async (when: string) => {
      await syncAll();
      if (refused.length > 0) {
        problems.push(`seed ${seed} ${when}: ${path.join(' > ')} :: refused ${refused.join(', ')}`);
        return;
      }
      for (const transferId of transfers) {
        const [atA, atB] = [await transferAt(a, transferId), await transferAt(b, transferId)];
        const read = (row: TransferDetailRow | null) =>
          row === null
            ? null
            : { stage: row.stage, lines: row.lines.map((l) => [l.itemId, l.missing]) };
        if (JSON.stringify(read(atA)) !== JSON.stringify(read(atB))) {
          problems.push(
            `seed ${seed} ${when}: ${path.join(' > ')} :: stores read ${atA?.transferNumber} apart: ${JSON.stringify(read(atA))} vs ${JSON.stringify(read(atB))}`,
          );
        }
      }
      const requestsOf = async (h: RepairHarness) =>
        (await requestsAt(h))
          .map((row) => `${row.id}:${String(row.closedAs)}:${String(row.transferId)}`)
          .sort()
          .join(' ');
      if ((await requestsOf(a)) !== (await requestsOf(b))) {
        problems.push(
          `seed ${seed} ${when}: ${path.join(' > ')} :: stores read requests apart: ${await requestsOf(a)} vs ${await requestsOf(b)}`,
        );
      }
      for (const row of await requestsAt(a)) {
        if (
          row.closedAs === 'sent' &&
          (row.transferId === null || !transfers.includes(row.transferId))
        ) {
          problems.push(
            `seed ${seed} ${when}: ${path.join(' > ')} :: request sent with no Kiriman`,
          );
        }
      }
      for (const itemId of items) {
        let missing = 0;
        let writtenOff = 0;
        for (const transferId of transfers) {
          for (const line of (await transferAt(a, transferId))!.lines) {
            if (line.itemId !== itemId) continue;
            missing += line.missing;
            writtenOff += line.lost - line.found + line.damaged;
          }
          writtenOff += (await transferAt(a, transferId))!.settlements
            .flatMap((each) => each.lines)
            .filter((line) => line.itemId === itemId && line.outcome === 'charged')
            .reduce((sum, line) => sum + line.qty, 0);
        }
        const total = (await onHand(a, itemId)) + (await onHand(b, itemId)) + missing + writtenOff;
        if (total !== START) {
          problems.push(
            `seed ${seed} ${when}: ${path.join(' > ')} :: part counts to ${total}, not ${START} (A ${await onHand(a, itemId)}, B ${await onHand(b, itemId)}, Belum sampai ${missing}, hilang ${writtenOff})`,
          );
        }
      }
    };
    await check('after the walk');
    if (problems.length > 0) break;

    // The owner settles everything still open: who pays for broken pieces, then what is over as
    // arrived and the rest back on the shelf.
    for (const transferId of transfers) {
      const reported = (await transferAt(a, transferId))!;
      if (reported.lines.some((line) => line.broken > 0)) {
        if (!['partial', 'over'].includes(reported.stage) || !reported.can.decideBroken) {
          problems.push(`seed ${seed}: ${path.join(' > ')} :: broken pieces nobody is asked about`);
        }
        tick();
        await a.runInventory(
          'decideBroken',
          {
            transferId,
            toStoreId: b.storeId,
            note: null,
            lines: reported.lines
              .filter((line) => line.broken > 0)
              .map((line) => ({ itemId: line.itemId, qty: line.broken, payer: 'sender' })),
          },
          a.storeOwnerId,
        );
      }
      const row = (await transferAt(a, transferId))!;
      const lines = row.lines.flatMap((line) =>
        line.missing === 0
          ? []
          : [
              {
                itemId: line.itemId,
                outcome: line.missing < 0 ? ('arrived' as const) : ('back' as const),
                qty: Math.abs(line.missing),
              },
            ],
      );
      if (lines.length === 0) continue;
      if (!row.can.settleMissing && !row.can.settleOver) {
        problems.push(`seed ${seed}: ${path.join(' > ')} :: ${row.stage}, open but not offered`);
      }
      tick();
      await a.runInventory('settleTransfer', { transferId, reason: null, lines }, a.storeOwnerId);
    }
    await check('after settling');
    for (const transferId of transfers) {
      const stage = (await transferAt(a, transferId))!.stage;
      if (stage !== 'done' && stage !== 'cancelled') {
        problems.push(`seed ${seed}: ${path.join(' > ')} :: still ${stage} after settling`);
      }
    }
    for (const h of open.splice(0)) await h.close();
  }
  expect(problems).toEqual([]);
});
