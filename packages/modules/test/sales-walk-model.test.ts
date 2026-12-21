// Random walks over one store's sales (product-scope.md, "POS: selling goods"). The walk sells at
// two categories with a Paket, pays in cash, on bon or from a customer's Titipan, and takes goods
// back by returns and cancels, asked of an owner where the screen asks, with the money given back
// as the screen gives it. Every step goes through the commands the screens run, and the screens'
// own status functions say what is offered: an offered step must be accepted, one not offered
// refused. After each step the shop must still add up: stock and Rusak from the pieces moved, the
// drawer and the Titipan from the money handed over, and a sale fully back gives back its total.
import { limitOfAllowance } from '@bolusi/core';
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, describe, expect, test } from 'vitest';

import { MONEY_PERMISSION } from '../src/money/constants.js';
import type { DocumentMoney, DrawerRow } from '../src/money/queries.js';
import type { ApprovalRow } from '../src/approvals/queries.js';
import { answerableAsk, standingAsk } from '../src/approvals/standing.js';
import {
  priceCategoriesBasisOf,
  type PriceCategoryRow,
  type SaleRow,
} from '../src/sales/queries.js';
import { returnAmount } from '../src/sales/returns.js';
import { giveBackOf, saleCancelStatus } from '../src/sales/sale-cancel.js';
import { saleReturnStatus } from '../src/sales/sale-return.js';
import { SALES_APPROVAL_KIND, SALES_PERMISSION } from '../src/sales/constants.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const SEED = Number(process.env['SALES_WALK_SEED'] ?? 20261213);
const WALKS = Number(process.env['SALES_WALKS'] ?? 6);
const STEPS = 30;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

type Item = 'glass' | 'softcase' | 'charger';
const ITEMS: readonly Item[] = ['glass', 'softcase', 'charger'];
const START = { glass: 40, softcase: 40, charger: 20 } as const;
const PRICE = {
  umum: { glass: 25_000, softcase: 35_000, charger: 120_000 },
  reseller: { glass: 22_000, softcase: 33_000, charger: 110_000 },
} as const;
const PAKET_PRICE = 50_000;
const TOP_UP = 400_000;

interface Shop {
  readonly ids: Readonly<Record<Item, string>>;
  readonly names: ReadonlyMap<string, Item>;
  readonly paketId: string;
  readonly customerId: string;
}

async function shop(h: RepairHarness): Promise<Shop> {
  const basis = priceCategoriesBasisOf(
    (await h.salesQuery('priceCategories', {}, h.ownerId)).rows as unknown as PriceCategoryRow[],
  );
  const { categoryIds } = (await h.sales(
    'setPriceCategories',
    {
      basis,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ name: 'Reseller', bonLimit: 2_000_000 }],
    },
    h.ownerId,
  )) as { categoryIds: string[] };
  const reseller = categoryIds[0]!;
  const ids = {} as Record<Item, string>;
  for (const item of ITEMS) {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: `Barang ${item}`, code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory(
      'countStock',
      { counts: [{ itemId, counted: START[item] }] },
      h.storeOwnerId,
    );
    await h.sales(
      'setPrices',
      {
        itemId,
        prices: [
          { categoryId: h.tenantId, price: PRICE.umum[item] },
          { categoryId: reseller, price: PRICE.reseller[item] },
        ],
      },
      h.ownerId,
    );
    ids[item] = itemId;
  }
  const { paketId } = (await h.sales(
    'setPaket',
    {
      paketId: null,
      name: 'Paket iPhone 13',
      items: [
        { itemId: ids.glass, qty: 1 },
        { itemId: ids.softcase, qty: 1 },
      ],
      price: PAKET_PRICE,
    },
    h.ownerId,
  )) as { paketId: string };
  const { customerId } = (await h.sales(
    'addSaleCustomer',
    { name: 'Toko Yakob', phone: '081299990000' },
    h.cashierId,
  )) as { customerId: string };
  await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.ownerId);
  return {
    ids,
    names: new Map(ITEMS.map((item) => [ids[item], item])),
    paketId,
    customerId,
  };
}

/** What the walk knows from what it did, never read back from the shop. */
interface Model {
  readonly onHand: Record<Item, number>;
  readonly rusak: Record<Item, number>;
  cash: number;
  titipan: number;
  readonly sales: string[];
}

function access(h: RepairHarness, userId: string) {
  const identity = { tenantId: h.tenantId, storeId: h.storeId, deviceId: h.deviceId, userId };
  const point = h.runtime.commands.enforcementPoint;
  const holds = point.hasPermission(identity, MONEY_PERMISSION.refund);
  return {
    holds,
    limit: holds ? limitOfAllowance(point.allowance(identity, MONEY_PERMISSION.refund)) : null,
    sells: point.hasPermission(identity, SALES_PERMISSION.sell),
    lateAllowed: point.hasPermission(identity, SALES_PERMISSION.returnLate),
    countsCash: point.hasPermission(identity, MONEY_PERMISSION.receive),
  };
}

async function saleOf(h: RepairHarness, saleId: string): Promise<SaleRow> {
  return (await h.salesQuery('sale', { saleId }, h.ownerId)).rows[0] as SaleRow;
}

async function moneyOf(h: RepairHarness, kind: string, id: string): Promise<DocumentMoney> {
  return (await h.moneyQuery('documentMoney', { kind, id }, h.ownerId)).rows[0] as DocumentMoney;
}

async function asksOn(h: RepairHarness, saleId: string, userId: string) {
  return (await h.approvalsQuery('approvalRequests', { targetId: saleId }, userId))
    .rows as readonly ApprovalRow[];
}

describe('sales walks', () => {
  test('every offered step is accepted, the rest refused, and the shop adds up after each', async () => {
    const problems: string[] = [];
    for (let walk = 0; walk < WALKS; walk += 1) {
      const prng = mulberry32(SEED + walk);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(prng() * list.length)]!;
      const h = await openRepairHarness(9700 + walk);
      open.push(h);
      const s = await shop(h);
      const people = new Map([
        [h.ownerId, 'owner'],
        [h.storeOwnerId, 'store owner'],
        [h.managerId, 'manager'],
        [h.cashierId, 'cashier'],
      ]);
      const sellers = [...people.keys()].filter((id) => access(h, id).sells);
      /** What a step counts against this person's limit, as the screen reads it. */
      const countedFor = async (userId: string, kind: string, input: Record<string, unknown>) =>
        (
          (await h.approvalsQuery('approvalBasis', { kind, input }, userId)).rows[0] as {
            counted: number;
          } | null
        )?.counted ?? undefined;
      const limitFor = (userId: string) => (permission: string) => {
        const identity = { tenantId: h.tenantId, storeId: h.storeId, deviceId: h.deviceId, userId };
        return limitOfAllowance(
          h.runtime.commands.enforcementPoint.allowance(identity, permission),
        );
      };
      const model: Model = {
        onHand: { ...START },
        rusak: { glass: 0, softcase: 0, charger: 0 },
        cash: 0,
        titipan: 0,
        sales: [],
      };
      const path: string[] = [];
      const fail = (what: string) =>
        problems.push(`seed ${SEED + walk}: ${path.join(' > ')} :: ${what}`);
      const tried = async (step: string, run: () => Promise<unknown>) => {
        path.push(step);
        return run().then(
          (result) => ({ ok: true as const, result }),
          (error: unknown) => ({ ok: false as const, error: String(error) }),
        );
      };

      const sell = async () => {
        const userId = pick(sellers);
        const named = prng() < 0.6;
        const category = named ? 'reseller' : 'umum';
        const counts = new Map<Item, number>();
        for (const item of ITEMS) {
          if (prng() < 0.55) counts.set(item, 1 + Math.floor(prng() * 3));
        }
        if (counts.size === 0) counts.set(pick(ITEMS), 1);
        const pakets = Math.min(counts.get('glass') ?? 0, counts.get('softcase') ?? 0);
        const saving = PRICE[category].glass + PRICE[category].softcase - PAKET_PRICE;
        const total =
          [...counts].reduce((sum, [item, qty]) => sum + qty * PRICE[category][item], 0) -
          pakets * saving;
        const how = named ? pick(['cash', 'bon', 'titipan', 'split'] as const) : 'cash';
        if (how === 'titipan' && model.titipan < total) return;
        const bon = how === 'bon' ? total : how === 'split' ? Math.floor(total / 2) : 0;
        const fromTitipan = how === 'titipan' ? total : 0;
        const cash = total - bon - fromTitipan;
        const payments = [
          ...(cash > 0 ? [{ account: 'cash', amount: cash }] : []),
          ...(fromTitipan > 0
            ? [{ account: 'customer_deposits', amount: fromTitipan, depositOf: s.customerId }]
            : []),
        ];
        const done = await tried(`${people.get(userId)} sells ${total} by ${how}`, () =>
          h.sales(
            'recordSale',
            {
              customerId: named ? s.customerId : null,
              lines: [...counts].map(([item, qty]) => ({ itemId: s.ids[item], qty })),
              payments,
              bon,
              pakets: pakets > 0 ? [{ paketId: s.paketId, count: pakets }] : [],
            },
            userId,
          ),
        );
        if (!done.ok) return fail(`sale refused: ${done.error}`);
        const sold = done.result as { saleId: string; total: number };
        if (sold.total !== total) fail(`sale total ${sold.total}, expected ${total}`);
        model.sales.push(sold.saleId);
        for (const [item, qty] of counts) model.onHand[item] -= qty;
        model.cash += cash;
        model.titipan -= fromTitipan;
      };

      const topUp = async () => {
        const done = await tried(`Titipan +${TOP_UP}`, () =>
          h.money(
            'receivePayments',
            {
              document: { kind: 'customer_deposit', id: s.customerId, label: 'Titipan' },
              payments: [{ account: 'cash', amount: TOP_UP }],
            },
            h.cashierId,
          ),
        );
        if (!done.ok) return fail(`Titipan refused: ${done.error}`);
        model.cash += TOP_UP;
        model.titipan += TOP_UP;
      };

      const payBon = async () => {
        const owing: { saleId: string; balance: number; label: string }[] = [];
        for (const saleId of model.sales) {
          const money = await moneyOf(h, 'sales.sale', saleId);
          if (money.balance > 0) {
            owing.push({
              saleId,
              balance: money.balance,
              label: (await saleOf(h, saleId)).saleNumber,
            });
          }
        }
        if (owing.length === 0) return;
        const due = pick(owing);
        const amount = prng() < 0.5 ? due.balance : Math.max(1, Math.floor(due.balance / 2));
        const done = await tried(`pays ${amount} of bon`, () =>
          h.money(
            'receivePayments',
            {
              document: { kind: 'sales.sale', id: due.saleId, label: due.label },
              payments: [{ account: 'cash', amount }],
            },
            h.cashierId,
          ),
        );
        if (!done.ok) return fail(`bon payment refused: ${done.error}`);
        model.cash += amount;
      };

      /** Gives back what a sale owes the customer, as the screen's one confirm does. */
      const giveBack = async (saleId: string, userId: string) => {
        const money = await moneyOf(h, 'sales.sale', saleId);
        const drawers = (await h.moneyQuery('drawers', { includeInactive: true }, userId))
          .rows as readonly DrawerRow[];
        const back = giveBackOf(
          money,
          new Set(drawers.map((row) => row.ref)),
          new Set(drawers.filter((row) => row.usable).map((row) => row.ref)),
        );
        if (back === null) return;
        const sale = await saleOf(h, saleId);
        for (const line of back.cash) {
          const done = await tried(`gives back ${line.amount} to ${line.account}`, () =>
            h.money(
              'refund',
              {
                document: { kind: 'sales.sale', id: saleId, label: sale.saleNumber },
                account: line.account,
                amount: line.amount,
                reason: 'Barang kembali',
                reference: null,
              },
              userId,
            ),
          );
          if (!done.ok) return fail(`give back refused: ${done.error}`);
          if (line.account === 'cash') model.cash -= line.amount;
          else model.titipan += line.amount;
        }
      };

      /** Pieces back, as Retur barang or Batalkan penjualan moves them. */
      const piecesBack = (lines: readonly { itemId: string; qty: number; damaged: boolean }[]) => {
        for (const line of lines) {
          const item = s.names.get(line.itemId)!;
          if (line.damaged) model.rusak[item] += line.qty;
          else model.onHand[item] += line.qty;
        }
      };

      const takeBack = async () => {
        if (model.sales.length === 0) return;
        const saleId = pick(model.sales);
        const userId = pick(sellers);
        const who = access(h, userId);
        const sale = await saleOf(h, saleId);
        const rows = await asksOn(h, saleId, userId);
        const cancel = prng() < 0.35;
        if (cancel) {
          const request = standingAsk(rows, SALES_APPROVAL_KIND.cancel, limitFor(userId));
          const weighed =
            who.holds && who.limit !== null && sale.cancelled === null
              ? await countedFor(userId, SALES_APPROVAL_KIND.cancel, { saleId, reason: '-' })
              : undefined;
          const status = saleCancelStatus(
            sale,
            who,
            request,
            weighed,
            answerableAsk(rows, SALES_APPROVAL_KIND.cancel, limitFor(userId)) !== null,
          );
          const input = { saleId, reason: 'Batal beli' };
          const left = sale.lines.map((line) => ({
            itemId: line.itemId,
            qty: line.qty - line.returned,
            damaged: false,
          }));
          const done = await tried(`${people.get(userId)} cancels (${status})`, () =>
            status === 'own' || status === 'unavailable' || status === 'cancelled'
              ? h.sales('cancelSale', input, userId)
              : h.approvals(
                  'requestApproval',
                  { kind: SALES_APPROVAL_KIND.cancel, input, reason: 'Batal beli' },
                  userId,
                ),
          );
          const offered = status === 'own' || status === 'ask' || status === 'rejected';
          if (offered !== done.ok) {
            fail(
              `cancel ${offered ? 'offered, refused' : 'not offered, accepted'}: ${done.ok ? '' : done.error}`,
            );
          }
          if (done.ok && status === 'own') {
            piecesBack(left.filter((line) => line.qty > 0));
            await giveBack(saleId, userId);
          }
          return;
        }
        const room = sale.lines.filter((line) => line.qty > line.returned);
        const lines = (room.length === 0 ? sale.lines : room)
          .filter(() => prng() < 0.6)
          .map((line) => {
            const damaged = prng() < 0.3;
            return {
              itemId: line.itemId,
              qty: Math.max(1, Math.floor(prng() * (line.qty - line.returned + 1))),
              damaged,
              ...(damaged ? { cause: 'store' as const } : {}),
            };
          });
        if (lines.length === 0) return;
        const before = new Map(sale.lines.map((line) => [line.itemId, line.returned]));
        const amount = returnAmount(sale, before, lines, 0, sale.returnedAmount);
        const request = standingAsk(rows, SALES_APPROVAL_KIND.return, limitFor(userId));
        const weighed =
          who.holds && who.limit !== null
            ? ((await countedFor(userId, SALES_APPROVAL_KIND.return, {
                saleId,
                reason: '-',
                lines,
              })) ?? amount)
            : amount;
        const status = saleReturnStatus(
          sale,
          weighed,
          { ...who, late: false },
          request?.status === 'approved' ? null : request,
          answerableAsk(rows, SALES_APPROVAL_KIND.return, limitFor(userId)) !== null,
        );
        const input = { saleId, reason: 'Tidak cocok', lines };
        const fits =
          room.length > 0 &&
          lines.every((line) => {
            const sold = sale.lines.find((one) => one.itemId === line.itemId)!;
            return line.qty <= sold.qty - sold.returned;
          });
        const done = await tried(`${people.get(userId)} returns ${amount} (${status})`, () =>
          status === 'own' || status === 'unavailable'
            ? h.sales('returnSale', input, userId)
            : h.approvals(
                'requestApproval',
                { kind: SALES_APPROVAL_KIND.return, input, reason: 'Tidak cocok' },
                userId,
              ),
        );
        const offered = fits && (status === 'own' || status === 'ask' || status === 'rejected');
        if (offered !== done.ok) {
          fail(
            `return ${offered ? 'offered, refused' : 'not offered, accepted'}: ${done.ok ? '' : done.error}`,
          );
        }
        if (done.ok && status === 'own') {
          const took = (done.result as { amount: number }).amount;
          if (took !== amount) fail(`return took ${took}, the screen said ${amount}`);
          piecesBack(lines);
          await giveBack(saleId, userId);
        }
      };

      /** An owner answers a waiting ask, then gives back what it freed. */
      const answer = async () => {
        const waiting = (await h.approvalsQuery('approvalRequests', {}, h.storeOwnerId))
          .rows as readonly ApprovalRow[];
        const ask = waiting.find(
          (row) =>
            row.status === 'waiting' &&
            (row.kind === SALES_APPROVAL_KIND.cancel || row.kind === SALES_APPROVAL_KIND.return),
        );
        if (ask === undefined) return;
        const saleId = (ask.input as { saleId: string }).saleId;
        const before = await saleOf(h, saleId);
        const yes = prng() < 0.75;
        const done = await tried(`owner ${yes ? 'approves' : 'rejects'} ${ask.kind}`, () =>
          h.approvals(
            yes ? 'approveRequest' : 'rejectRequest',
            { requestId: ask.id, note: null },
            h.storeOwnerId,
          ),
        );
        if (!done.ok) return fail(`answer refused: ${done.error}`);
        if (!yes) return;
        if (ask.kind === SALES_APPROVAL_KIND.cancel) {
          piecesBack(
            before.lines.map((line) => ({
              itemId: line.itemId,
              qty: line.qty - line.returned,
              damaged: false,
            })),
          );
        } else {
          piecesBack(
            (ask.input as { lines: { itemId: string; qty: number; damaged: boolean }[] }).lines,
          );
        }
        await giveBack(saleId, h.storeOwnerId);
      };

      const check = async () => {
        for (const item of ITEMS) {
          const row = (await h.queryInventory('getItem', { itemId: s.ids[item] }, h.ownerId))
            .rows[0] as { onHand: number; rusak: number };
          if (row.onHand !== model.onHand[item] || row.rusak !== model.rusak[item]) {
            fail(
              `${item} stock ${row.onHand}/${row.rusak} Rusak, expected ${model.onHand[item]}/${model.rusak[item]}`,
            );
          }
        }
        const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId))
          .rows[0] as {
          expected: number;
        };
        if (drawer.expected !== model.cash)
          fail(`drawer ${drawer.expected}, expected ${model.cash}`);
        const titipan = await moneyOf(h, 'customer_deposit', s.customerId);
        if (-titipan.balance !== model.titipan) {
          fail(`Titipan ${-titipan.balance}, expected ${model.titipan}`);
        }
        for (const saleId of model.sales) {
          const sale = await saleOf(h, saleId);
          const money = await moneyOf(h, 'sales.sale', saleId);
          const back =
            sale.cancelled !== null || sale.lines.every((line) => line.returned >= line.qty);
          // A sale wholly back keeps nothing: its whole charge is off and its money went back.
          if (back && (money.charged - money.reduced !== 0 || money.balance !== 0)) {
            fail(
              `${sale.saleNumber} wholly back but bills ${money.charged - money.reduced}, balance ${money.balance}`,
            );
          }
          if (!back && money.charged - money.reduced !== sale.total - sale.returnedAmount) {
            fail(
              `${sale.saleNumber} bills ${money.charged - money.reduced}, sale says ${sale.total - sale.returnedAmount}`,
            );
          }
          if (money.balance < 0)
            fail(`${sale.saleNumber} left owing the customer ${-money.balance}`);
        }
      };

      await topUp();
      for (let step = 0; step < STEPS && problems.length === 0; step += 1) {
        const roll = prng();
        if (roll < 0.35) await sell();
        else if (roll < 0.45) await topUp();
        else if (roll < 0.55) await payBon();
        else if (roll < 0.85) await takeBack();
        else await answer();
        await check();
      }
    }
    expect(problems).toEqual([]);
  }, 600_000);
});
