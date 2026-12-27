// @vitest-environment node
// A counter's sales day and the owner's month end, across the modules, as the shop runs them: the
// counter PC is the real offline core over a real server, and every step is a module command the
// screens run. The Kasir opens the drawer, sells with a discount the owner approves and part left
// on bon, sells by bank transfer, takes the bon back in cash, and hands back a phone whose servisan
// the owner cancelled (its DP goes back from the drawer). The drawer counts out blind to the rupiah.
// At month end the owner ticks the transfer off in Cek catatan bank and reads Laporan: what was
// sold, given off and owed, and the store's profit, must tell the same story as Kas and Barang.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { splitSalePayments } from '@bolusi/modules/sales';

import {
  act,
  approve,
  expectNothingRefused,
  JourneyRig,
  OWNER_APPROVAL,
  photo,
  read,
  settle,
  signature,
  signIn,
  switchTo,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '135790';

const FLOAT = 500_000;
/** A tempered glass: what one cost the store, and its Umum price. */
const GLASS_COST = 5_000;
const GLASS_PRICE = 25_000;
const ON_SHELF = 10;
/** Sale A: four glasses to a regular, a discount the owner approves, part paid, part on bon. */
const SALE_A_PIECES = 4;
const DISCOUNT = 20_000;
const SALE_A_TOTAL = SALE_A_PIECES * GLASS_PRICE - DISCOUNT;
const SALE_A_CASH = 50_000;
const BON = SALE_A_TOTAL - SALE_A_CASH;
/** Sale B: two glasses paid by bank transfer. */
const SALE_B_PIECES = 2;
const SALE_B_TOTAL = SALE_B_PIECES * GLASS_PRICE;
/** The DP on a servisan the owner cancels; it goes back from the drawer at pickup. */
const DP = 100_000;
/** What the drawer holds at closing: the float, sale A's cash, the bon paid back; the DP came and went. */
const AT_CLOSING = FLOAT + SALE_A_CASH + BON + DP - DP;

/** A Laporan table as the server answers it: rows of cells, and a total row. */
interface ReportTable {
  readonly id: string;
  readonly columns: readonly { readonly id: string }[];
  readonly rows: readonly { readonly key: string; readonly cells: readonly { value: number }[] }[];
  readonly total: { readonly cells: readonly { value: number }[] } | null;
}

/** A cart's own id, as the till mints it when a discount is asked for (a UUIDv7). */
function cartId(): string {
  const time = Date.now().toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-7a5e-8b1c-${'0123456789ab'}`;
}

/** Today in the store's calendar (WIT, UTC+9) as Laporan takes it, `2026-12-10`. */
function today(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

test("a counter's sales day and the owner's month end tell one story", async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;

  // ── Setting up: the owner registers the counter PC and adds a cashier ────────────────────────
  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const roleId = (key: string) => staff.roles.find((role) => role.key === key)!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [roleId('cashier')],
  });
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  await settle(counter);

  // The owner puts ten glasses on the shelf at their cost and price, opens a bank account for
  // transfers, and lets a regular buy on bon.
  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);
  const { itemId: glass } = (await ownerAt('inventory')('addItem', {
    name: 'Tempered glass Samsung A14',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('countStock', {
    counts: [{ itemId: glass, counted: ON_SHELF }],
    note: null,
  });
  await ownerAt('inventory')('setOpeningCost', { itemId: glass, unitCost: GLASS_COST });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await ownerAt('sales')('setPrices', {
    itemId: glass,
    prices: [{ categoryId: umum['id'], price: GLASS_PRICE }],
  });
  const { accountId: bank } = (await ownerAt('money')('saveAccount', {
    kind: 'transfer',
    name: 'BRI Wamena',
  })) as { accountId: string };
  const { customerId } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Yakobus Mandowen',
    phone: '0813-4455-6677',
  })) as { customerId: string };
  await ownerAt('sales')('setCustomerBonLimit', { customerId, bonLimit: 500_000 });
  await settle(counter);

  // ── 1. Opening: the cashier puts the float in the drawer ─────────────────────────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  const kasir = (module: string) => act(counter, module);
  await kasir('money')('moveCash', {
    kind: 'float',
    amount: FLOAT,
    reason: 'Modal',
    account: null,
  });

  // ── 2. Sale A: four glasses to the regular, with a discount the cashier may not give alone ────
  const saleA = cartId();
  await kasir('approvals')('requestApproval', {
    kind: 'sales.discount',
    input: { saleId: saleA, total: SALE_A_PIECES * GLASS_PRICE, discount: DISCOUNT },
    reason: 'Pelanggan tetap',
  });
  await settle(counter);
  // Without the owner's yes the sale with its discount is refused.
  await expect(
    kasir('sales')('recordSale', {
      customerId,
      lines: [{ itemId: glass, qty: SALE_A_PIECES }],
      saleId: saleA,
      discount: { amount: DISCOUNT, reason: 'Pelanggan tetap' },
      payments: [{ account: 'cash', amount: SALE_A_CASH, tendered: SALE_A_CASH }],
      bon: BON,
    }),
  ).rejects.toThrow();

  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const waiting = await read(counter, 'approvals', 'approvalRequests', {});
  const ask = waiting.find(
    (row) => row['kind'] === 'sales.discount' && row['status'] === 'waiting',
  );
  expect(ask).toBeDefined();
  await ownerAt('approvals')('approveRequest', { requestId: ask!['id'] });
  await settle(counter);

  await switchTo(counter, cashier, CASHIER_PIN);
  const soldA = await kasir('sales')('recordSale', {
    customerId,
    lines: [{ itemId: glass, qty: SALE_A_PIECES }],
    saleId: saleA,
    discount: { amount: DISCOUNT, reason: 'Pelanggan tetap' },
    payments: [{ account: 'cash', amount: SALE_A_CASH, tendered: SALE_A_CASH }],
    bon: BON,
  });
  expect(soldA).toMatchObject({ saleId: saleA, total: SALE_A_TOTAL });

  // ── 3. Sale B: two glasses to a passer-by, paid by bank transfer ─────────────────────────────
  const soldB = (await kasir('sales')('recordSale', {
    customerId: null,
    lines: [{ itemId: glass, qty: SALE_B_PIECES }],
    payments: [{ account: `account:${bank}`, amount: SALE_B_TOTAL, reference: '0045' }],
  })) as { saleId: string; saleNumber: string; total: number };
  expect(soldB.total).toBe(SALE_B_TOTAL);

  // ── 4. The regular comes back in the afternoon and pays the bon in cash ──────────────────────
  await kasir('money')('receivePayments', {
    document: { kind: 'sales.sale', id: saleA, label: String(soldA['saleNumber']) },
    payments: [{ account: 'cash', amount: BON, tendered: BON }],
  });

  // Sale A's page and its reprinted receipt keep the cash paid at the till; the bon paid back
  // today is listed after it, not as more paid at the sale.
  const saleARow = (await read(counter, 'sales', 'sale', { saleId: saleA }))[0]!;
  const saleAMoney = (
    await read(counter, 'money', 'documentMoney', { kind: 'sales.sale', id: saleA })
  )[0]!;
  const split = splitSalePayments(
    saleAMoney['entries'] as {
      kind: string;
      createdAt: number;
      voidedAt: number | null;
      amount: number;
    }[],
    saleARow['settledAt'] as number | null,
  );
  expect(split.atSale.map((entry) => entry.amount)).toEqual([SALE_A_CASH]);
  expect(split.later.map((entry) => entry.amount)).toEqual([BON]);

  // ── 5. A phone comes in with a DP; the owner cancels it; the customer takes it and the DP back ──
  const photos = [];
  for (const slot of ['front', 'back', 'left', 'right', 'top', 'bottom']) {
    photos.push({ slot, label: null, ref: await photo(counter) });
  }
  const { ticketId } = (await kasir('repair')('openTicket', {
    customer: { name: 'Ester Mandowen', phone: '0812-3456-7890' },
    device: { brand: 'Oppo', model: 'A58', color: 'Hitam', imei: '' },
    complaint: 'Mati total',
    checklist: [],
    peripherals: [],
    quoteLines: [{ kind: 'part', description: 'IC power', amount: 350_000 }],
    repairTypes: [],
    photos,
    downPayment: DP,
  })) as { ticketId: string };
  await settle(counter);
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  await ownerAt('repair')('cancelTicket', { ticketId, reason: 'Pelanggan batal servis', fee: 0 });
  await settle(counter);
  await switchTo(counter, cashier, CASHIER_PIN);
  await kasir('repair')('returnDevice', {
    ticketId,
    handoverPhoto: await photo(counter),
    signature: await signature(counter),
    payments: [],
    checklist: [],
  });

  // ── 6. Closing: the drawer holds exactly what Kas expects, and the blind count finds it ──────
  expect((await read(counter, 'money', 'cashDrawer', {}))[0]).toMatchObject({
    expected: AT_CLOSING,
  });
  await kasir('money')('countCash', { counted: AT_CLOSING, note: '' });
  await settle(counter);
  await expectNothingRefused(counter);

  // ── 7. Month end: the owner ticks the transfer off in Cek catatan bank ────────────────────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const checks = await read(counter, 'money', 'paymentChecks', {});
  const transfer = checks.find((row) => row['amount'] === SALE_B_TOTAL);
  expect(transfer).toBeDefined();
  await ownerAt('money')('checkPayment', { entryId: transfer!['id'], outcome: 'matched' });
  await settle(counter);
  await expectNothingRefused(counter);

  // ── Every module tells the same story ────────────────────────────────────────────────────────
  // Barang: six glasses went out.
  expect((await read(counter, 'inventory', 'getItem', { itemId: glass }))[0]).toMatchObject({
    onHand: ON_SHELF - SALE_A_PIECES - SALE_B_PIECES,
  });
  // Sale A is paid in full now; sale B was paid at the till.
  for (const [id, total] of [
    [saleA, SALE_A_TOTAL],
    [soldB.saleId, SALE_B_TOTAL],
  ] as const) {
    expect(
      (await read(counter, 'money', 'documentMoney', { kind: 'sales.sale', id }))[0],
    ).toMatchObject({ charged: total, paid: total, balance: 0 });
  }
  // The servisan was cancelled and its DP went back: nothing charged, nothing held.
  expect(
    (await read(counter, 'money', 'documentMoney', { kind: 'repair.ticket', id: ticketId }))[0],
  ).toMatchObject({ charged: 0, balance: 0 });
  // Nothing is left waiting in Cek catatan bank.
  const stillWaiting = (await read(counter, 'money', 'paymentChecks', {})).filter(
    (row) => row['outcome'] === null || row['outcome'] === undefined,
  );
  expect(stillWaiting).toEqual([]);

  // Laporan, read on the server as the owner: the day's sales and the store's profit.
  const range = { from: today(), to: today() };
  const profit = await counter.call<{ overview: { tables: ReportTable[] } }>(
    'assistant.report',
    owner,
    'profit',
    range,
    null,
    null,
  );
  const lines = profit.overview.tables.find((table) => table.id === 'profit')!;
  const line = (key: string) => lines.rows.find((row) => row.key === key)?.cells[0]?.value;
  // Goods sold at what the customers paid, the discount taken off; their cost at the shelf's.
  expect(line('sales')).toBe(SALE_A_TOTAL + SALE_B_TOTAL);
  expect(line('goods')).toBe(-(SALE_A_PIECES + SALE_B_PIECES) * GLASS_COST);
  // A cancelled servisan whose DP went back earned the store nothing.
  expect(line('revenue') ?? 0).toBe(0);
  expect(lines.total?.cells[0]?.value).toBe(
    SALE_A_TOTAL + SALE_B_TOTAL - (SALE_A_PIECES + SALE_B_PIECES) * GLASS_COST,
  );
  // Penjualan tells the same: per item, the discount spread over its lines, as Laba rugi counts it.
  const sales = await counter.call<{ overview: { tables: ReportTable[] } }>(
    'assistant.report',
    owner,
    'sales',
    range,
    null,
    null,
  );
  const items = sales.overview.tables.find((table) => table.id === 'items')!;
  const cell = (column: string) =>
    items.total?.cells[items.columns.findIndex((c) => c.id === column)]?.value;
  expect(cell('income')).toBe(line('sales'));
  expect(cell('profit')).toBe(lines.total?.cells[0]?.value);

  // ── The server's books balance, and its cash is the drawer's ─────────────────────────────────
  const db = running.server.db;
  const books = await sql<{ net: string; cash: string }>`
    SELECT sum(debit - credit)::text AS net,
           sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(books.rows[0]).toEqual({ net: '0', cash: String(AT_CLOSING) });
}, 300_000);
