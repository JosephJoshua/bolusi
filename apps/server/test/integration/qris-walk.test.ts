// QRIS walked at random over the real app and PostgreSQL, with Xendit faked at its port: the
// counter shows QRs for one bill and cancels them, customers pay (some a QR already cancelled, a
// few in its last seconds), Xendit calls back late, twice or not at all, goes quiet for a while, and
// the server's own sweep runs now and then. Whatever the
// interleaving, once Xendit answers again and every QR's time is up:
// - every payment Xendit holds is one money record, for its amount, and nothing else is recorded;
// - each paid QR reads paid, and the bill never has two QRs open at once.
// Env: QRIS_WALK_SEED (default 8101), QRIS_WALKS (default 3), QRIS_WALK_STEPS (default 80).
import { mulberry32 } from '@bolusi/test-support';
import { QRIS_TTL_MS } from '@bolusi/schemas';
import { afterEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import { FakeXendit, makeQrisWorld, qrisCalls, type World } from '../helpers/qris-world.js';

const FIRST_SEED = Number(process.env['QRIS_WALK_SEED'] ?? 8101);
const WALKS = Number(process.env['QRIS_WALKS'] ?? 3);
const STEPS = Number(process.env['QRIS_WALK_STEPS'] ?? 80);
const BILL = 150_000;

let world: World | undefined;
const { call, connect, chargeBody, callback, paymentOps } = qrisCalls(() => world!);

afterEach(async () => {
  await world?.h.close();
  world = undefined;
});

interface Shown {
  readonly id: string;
  readonly ticketId: string;
  readonly qrId: string;
  readonly amount: number;
  readonly at: number;
  cancelled: boolean;
  paid: boolean;
}

test('QRs shown, cancelled, paid and called back in any order: every payment is one record', async () => {
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS; seed += 1) {
    await world?.h.close();
    world = await makeQrisWorld({ xendit: new FakeXendit() });
    expect((await connect()).status).toBe(200);
    const w = world;
    // Three bills of the store, each a repaired servisan of Rp 150.000.
    const tickets = [w.ticketId];
    for (const n of [2, 3]) {
      const id = uuidv7(w.h.clock.now() + 100 * n);
      const at = BigInt(w.h.clock.now());
      await w.h.idb.db
        .insertInto('repairTickets')
        .values({
          id,
          tenantId: w.tenantId,
          storeId: w.storeId,
          ticketNumber: `TH0-000${String(n)}`,
          customerId: uuidv7(w.h.clock.now() + 100 * n + 1),
          deviceBrand: 'Oppo',
          deviceModel: 'A57',
          deviceColor: 'Biru',
          complaint: 'Mati total',
          intakeNotes: '',
          checklistJson: '[]',
          peripheralsJson: '[]',
          location: 'counter',
          outcome: 'repaired',
          quoteTotal: BILL,
          createdBy: w.ownerId,
          createdAt: at,
          updatedAt: at,
        })
        .execute();
      tickets.push(id);
    }
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const shown: Shown[] = [];
    const path: string[] = [];
    const why = () => `seed ${seed}: ${path.join(' > ')}`;
    /** QRs of a bill that can still be paid and were not cancelled, as the server keeps them. */
    const openNow = async (ticketId: string) =>
      w.h.idb.db
        .selectFrom('qrisCharges')
        .select('id')
        .where('documentId', '=', ticketId)
        .where('paidAt', 'is', null)
        .where('cancelledAt', 'is', null)
        .where('expiresAt', '>', String(w.h.clock.now()))
        .execute();
    /** What the server has recorded as paid on a bill. */
    const recordedOn = async (ticketId: string) =>
      (await paymentOps())
        .map((op) => op.payload as { document: { id: string }; amount: number })
        .filter((payload) => payload.document.id === ticketId)
        .reduce((sum, payload) => sum + payload.amount, 0);

    for (let step = 0; step < STEPS; step += 1) {
      const roll = prng();
      if (roll < 0.2) {
        const ticketId = pick(tickets);
        const amount = pick([BILL, 75_000, 50_000]);
        const body = chargeBody({
          id: uuidv7(w.h.clock.now() + step),
          amount,
          document: { kind: 'repair.ticket', id: ticketId, label: 'TH0' },
        });
        const response = await call('POST', '/v1/money/qris/charges', { body });
        if (response.status === 200) {
          shown.push({
            id: body.id,
            ticketId,
            qrId: `qr_${String(w.xendit.created)}`,
            amount,
            at: w.h.clock.now(),
            cancelled: false,
            paid: false,
          });
          path.push(`show ${String(shown.length)}`);
        } else {
          const code = ((await response.json()) as { error?: { code?: string } }).error?.code;
          path.push(`show refused ${String(code)}`);
          // Refused only while another QR for the bill may still be paid, while Xendit is quiet,
          // or for more than the bill has left.
          const fine =
            code === 'QRIS_CHARGE_OPEN' ||
            w.xendit.down ||
            (code === 'CHANGE_REFUSED' && amount > BILL - (await recordedOn(ticketId)));
          if (!fine) {
            throw new Error(`${why()} :: QR refused ${String(code)}`);
          }
        }
      } else if (roll < 0.4) {
        // A customer pays a QR still on its time, cancelled on the screen or not.
        const payable = shown.filter(
          (qr) => !qr.paid && w.h.clock.now() < qr.at + QRIS_TTL_MS - 1_000,
        );
        if (payable.length === 0) continue;
        const qr = pick(payable);
        w.xendit.pay(qr.qrId, qr.amount, w.h.clock.now());
        qr.paid = true;
        path.push(`pay ${String(shown.indexOf(qr) + 1)}${qr.cancelled ? ' (cancelled)' : ''}`);
      } else if (roll < 0.55) {
        const paid = shown.filter((qr) => qr.paid);
        if (paid.length === 0) continue;
        const qr = pick(paid);
        await callback(qr.id, qr.qrId);
        path.push(`callback ${String(shown.indexOf(qr) + 1)}`);
      } else if (roll < 0.65) {
        if (shown.length === 0) continue;
        const qr = pick(shown);
        await call('GET', `/v1/money/qris/charges/${qr.id}`);
        path.push(`ask ${String(shown.indexOf(qr) + 1)}`);
      } else if (roll < 0.75) {
        const live = shown.filter((qr) => !qr.cancelled);
        if (live.length === 0) continue;
        const qr = pick(live);
        const response = await call('POST', `/v1/money/qris/charges/${qr.id}/cancel`);
        if (response.status !== 200) {
          throw new Error(`${why()} :: cancel answered ${String(response.status)}`);
        }
        qr.cancelled = true;
        path.push(`cancel ${String(shown.indexOf(qr) + 1)}`);
      } else if (roll < 0.82) {
        await w.h.sweepQris();
        path.push('sweep');
      } else if (roll < 0.92) {
        const ms = pick([1_000, 15_000, 60_000, 4 * 60_000]);
        w.h.clock.advance(ms);
        path.push(`+${String(ms / 1000)}s`);
      } else {
        w.xendit.down = !w.xendit.down;
        path.push(w.xendit.down ? 'xendit down' : 'xendit up');
      }
      for (const ticketId of tickets) {
        expect((await openNow(ticketId)).length, why()).toBeLessThanOrEqual(1);
      }
    }

    // Xendit answers again, and every QR's time runs out with the sweep running.
    w.xendit.down = false;
    for (let round = 0; round < 4; round += 1) {
      w.h.clock.advance(QRIS_TTL_MS / 3);
      await w.h.sweepQris();
    }

    const recorded = await paymentOps();
    const paid = shown.filter((qr) => qr.paid);
    expect(recorded.map((op) => (op.payload as { amount: number }).amount).sort(), why()).toEqual(
      paid.map((qr) => qr.amount).sort(),
    );
    for (const qr of paid) {
      const status = (await (await call('GET', `/v1/money/qris/charges/${qr.id}`)).json()) as {
        status: string;
      };
      expect({ qr: shown.indexOf(qr) + 1, status: status.status }, why()).toEqual({
        qr: shown.indexOf(qr) + 1,
        status: 'paid',
      });
    }
  }
}, 600_000);
