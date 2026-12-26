// @vitest-environment node
// "Mulai pakai Bolusi": the owner enters what customers owed on bon and had left as Titipan before
// the store started with Bolusi. The counter PC is the real offline core over a real server. No
// money moves through the drawer; the bon is owed in Kas and counts toward the customer's bon,
// due when the owner said; the Titipan pays a sale like any. Each is entered once per customer,
// only by an owner, and cancelled only while none of it has been paid or spent. The server's books
// balance, and neither counts as anything sold.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
  expectNothingRefused,
  JourneyRig,
  OWNER_APPROVAL,
  read,
  settle,
  signIn,
  switchTo,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const DAY = 86_400_000;
const CASHIER_PIN = '246810';
const GLASS_PRICE = 25_000;
/** What Yakobus owed on bon in the paper book. */
const OLD_BON = 400_000;
/** What he pays back on it today. */
const PAID_BACK = 100_000;
/** What Ruth had left with the store. */
const OLD_DEPOSIT = 150_000;

test('bon and Titipan from before Bolusi are owed and held without moving the drawer', async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;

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

  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);
  const { itemId: glass } = (await ownerAt('inventory')('addItem', {
    name: 'Tempered glass 9D Samsung A15',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('countStock', {
    counts: [{ itemId: glass, counted: 10 }],
    note: null,
  });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await ownerAt('sales')('setPrices', {
    itemId: glass,
    prices: [{ categoryId: umum['id'], price: GLASS_PRICE }],
  });
  const customer = async (name: string, phone: string | null) =>
    (
      (await ownerAt('sales')('addSaleCustomer', { name, phone })) as {
        customerId: string;
      }
    ).customerId;
  const yakobus = await customer('Yakobus Mandowen', '0813-4455-6677');
  const ruth = await customer('Ruth Wanma', '0812-9988-7766');
  const yuliana = await customer('Yuliana Rumbiak', '0821-1122-3344');
  const daud = await customer('Pak Daud', null);
  await settle(counter);
  const drawerAtStart = (await read(counter, 'money', 'cashDrawer', {}))[0]!['expected'];

  // ── 1. The owner copies the paper book: a bon owed, due in ten days ─────────────────────────
  const dueOn = Date.now() + 10 * DAY;
  const { bonId } = (await ownerAt('sales')('recordOpeningBon', {
    customerId: yakobus,
    amount: OLD_BON,
    dueOn,
    note: 'Buku bon 2026',
  })) as { bonId: string };
  // Once per customer, and only someone the store can reach.
  await expect(
    ownerAt('sales')('recordOpeningBon', {
      customerId: yakobus,
      amount: 50_000,
      dueOn,
      note: null,
    }),
  ).rejects.toThrow(/openingBonTwice/);
  await expect(
    ownerAt('sales')('recordOpeningBon', {
      customerId: daud,
      amount: 50_000,
      dueOn,
      note: null,
    }),
  ).rejects.toThrow(/needsPhone/);
  const terms = async (id: string, now?: number) =>
    (
      await read(counter, 'sales', 'customerTerms', {
        customerIds: [id],
        ...(now === undefined ? {} : { now }),
      })
    )[0]!;
  expect(await terms(yakobus)).toMatchObject({ bonOwed: OLD_BON, bonDueAt: dueOn, bonOverdue: 0 });
  expect(await terms(yakobus, dueOn + 1)).toMatchObject({ bonOverdue: OLD_BON });
  // Kas owes it under its own document.
  expect(await read(counter, 'money', 'openBalances', {})).toEqual([
    expect.objectContaining({
      documentKind: 'sales.opening_bon',
      documentId: bonId,
      balance: OLD_BON,
    }),
  ]);

  // Their page and "Lunasi bon" list it among the customer's own debts, due when the owner said.
  expect(await read(counter, 'sales', 'customerBons', { customerId: yakobus })).toEqual(
    expect.arrayContaining([
      { documentKind: 'sales.opening_bon', documentId: bonId, dueOn },
      { documentKind: 'customer_deposit', documentId: yakobus, dueOn: null },
    ]),
  );
  expect(await read(counter, 'sales', 'customerBons', { customerId: ruth })).not.toContainEqual(
    expect.objectContaining({ documentId: bonId }),
  );

  // ── 2. And a Titipan Ruth had left ──────────────────────────────────────────────────────────
  await ownerAt('money')('openDeposit', { customerId: ruth, amount: OLD_DEPOSIT, note: null });
  await expect(
    ownerAt('money')('openDeposit', { customerId: ruth, amount: 10_000, note: null }),
  ).rejects.toThrow(/depositOpenedTwice/);
  await expect(
    ownerAt('money')('openDeposit', { customerId: daud, amount: 10_000, note: null }),
  ).rejects.toThrow(/money.refusal.documentNotFound/);
  expect(await terms(ruth)).toMatchObject({ deposit: OLD_DEPOSIT, bonOwed: 0 });

  // ── 3. A mistake on Yuliana is cancelled and entered again ──────────────────────────────────
  const { bonId: wrong } = (await ownerAt('sales')('recordOpeningBon', {
    customerId: yuliana,
    amount: 75_000,
    dueOn,
    note: null,
  })) as { bonId: string };
  await ownerAt('sales')('voidOpeningBon', { bonId: wrong, reason: 'Salah pelanggan' });
  expect(await terms(yuliana)).toMatchObject({ bonOwed: 0 });
  await ownerAt('sales')('recordOpeningBon', {
    customerId: yuliana,
    amount: 57_000,
    dueOn,
    note: null,
  });
  expect(await terms(yuliana)).toMatchObject({ bonOwed: 57_000 });
  await settle(counter);

  // ── 4. The cashier may not enter one, but takes payment and sells from the Titipan ─────────
  await switchTo(counter, cashier, CASHIER_PIN);
  const kasir = (module: string) => act(counter, module);
  await expect(
    kasir('sales')('recordOpeningBon', {
      customerId: ruth,
      amount: 10_000,
      dueOn,
      note: null,
    }),
  ).rejects.toThrow(/lacks money.record_account_money/);
  await expect(
    kasir('money')('openDeposit', { customerId: yakobus, amount: 10_000, note: null }),
  ).rejects.toThrow(/lacks money.record_account_money/);
  await kasir('money')('receivePayments', {
    document: { kind: 'sales.opening_bon', id: bonId, label: 'Bon sebelum Bolusi' },
    payments: [{ account: 'cash', amount: PAID_BACK, tendered: PAID_BACK }],
  });
  await kasir('sales')('recordSale', {
    customerId: ruth,
    lines: [{ itemId: glass, qty: 2 }],
    payments: [{ account: 'customer_deposits', amount: 2 * GLASS_PRICE, depositOf: ruth }],
  });
  expect(await terms(yakobus)).toMatchObject({ bonOwed: OLD_BON - PAID_BACK });
  expect(await terms(ruth)).toMatchObject({ deposit: OLD_DEPOSIT - 2 * GLASS_PRICE });
  await settle(counter);

  // ── 5. What was paid or spent stands: neither can be cancelled now ──────────────────────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  await expect(ownerAt('sales')('voidOpeningBon', { bonId, reason: 'Salah' })).rejects.toThrow(
    /openingBonPaid/,
  );
  const opened = (
    (await read(counter, 'money', 'documentMoney', { kind: 'customer_deposit', id: ruth }))[0]![
      'entries'
    ] as { id: string; kind: string }[]
  ).find((entry) => entry.kind === 'deposit_opened')!;
  await expect(
    ownerAt('money')('voidDepositOpening', { entryId: opened.id, reason: 'Salah' }),
  ).rejects.toThrow(/depositSpent/);
  await settle(counter);
  await expectNothingRefused(counter);

  // Only the payment back and nothing else went through the drawer.
  expect((await read(counter, 'money', 'cashDrawer', {}))[0]!['expected']).toBe(
    Number(drawerAtStart) + PAID_BACK,
  );

  // ── The server's books balance; the opening balance holds what was owed less what was held ──
  const db = running.server.db;
  const books = await sql<{ net: string; opening: string; sales: string; owed: string }>`
    SELECT sum(debit - credit)::text AS net,
           sum(credit - debit) FILTER (WHERE account = 'opening_balance')::text AS opening,
           sum(credit - debit) FILTER (WHERE account = 'sales_revenue')::text AS sales,
           sum(debit - credit) FILTER (
             WHERE account = 'receivable' AND document_kind = 'sales.opening_bon'
           )::text AS owed
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(books.rows[0]).toEqual({
    net: '0',
    opening: String(OLD_BON + 57_000 - OLD_DEPOSIT),
    sales: String(2 * GLASS_PRICE),
    owed: String(OLD_BON - PAID_BACK + 57_000),
  });
}, 300_000);

test('an opening bon cancelled offline while another device took a payment stays owed', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const pc = await rig.openDevice('PC Bon');
  await signIn(pc, owner, lane.pin);
  await settle(pc);
  expect(await approve(pc)).toBe('opened');
  const { customerId } = (await act(pc, 'sales')('addSaleCustomer', {
    name: 'Markus Wenda',
    phone: '0813-9988-7766',
  })) as { customerId: string };
  const { bonId } = (await act(pc, 'sales')('recordOpeningBon', {
    customerId,
    amount: OLD_BON,
    dueOn: Date.now() + 10 * DAY,
    note: null,
  })) as { bonId: string };
  await settle(pc);

  const phone = await rig.openDevice('HP Bon');
  await settle(phone);
  await signIn(phone, owner, lane.pin);
  await settle(phone);
  expect(await approve(phone)).toBe('opened');
  await settle(phone);

  // The phone cancels the bon offline; the PC takes part of it in cash and sends first.
  await phone.setOnline(false);
  await act(phone, 'sales')('voidOpeningBon', { bonId, reason: 'Salah catat' });
  await act(pc, 'money')('receivePayments', {
    document: { kind: 'sales.opening_bon', id: bonId, label: 'Bon sebelum Bolusi' },
    payments: [{ account: 'cash', amount: PAID_BACK, tendered: PAID_BACK }],
  });
  await settle(pc);
  await phone.setOnline(true);
  await settle(phone);
  await settle(pc);
  await settle(phone);

  // The cancel and the charge it took off are refused together: the rest is still owed.
  const refused = (await phone.state()).sync!.rejected.map((change) => change.type);
  expect(refused).toEqual(
    expect.arrayContaining(['sales.opening_bon_voided', 'money.charge_reduced']),
  );
  for (const device of [pc, phone]) {
    const [terms] = (await read(device, 'sales', 'customerTerms', {
      customerIds: [customerId],
    })) as { bonOwed: number }[];
    expect(terms!.bonOwed).toBe(OLD_BON - PAID_BACK);
  }
}, 300_000);

test('a sheet imported on two devices offline owes each bon and Titipan once', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const pc = await rig.openDevice('PC Impor');
  await signIn(pc, owner, lane.pin);
  await settle(pc);
  expect(await approve(pc)).toBe('opened');
  const phone = await rig.openDevice('HP Impor');
  await settle(phone);
  await signIn(phone, owner, lane.pin);
  await settle(phone);
  expect(await approve(phone)).toBe('opened');
  await settle(phone);

  // Each device saves the customers itself while the phone is offline, then enters the same rows.
  await phone.setOnline(false);
  const enter = async (device: typeof pc) => {
    const customer = async (name: string, number: string) =>
      (
        (await act(device, 'sales')('addSaleCustomer', { name, phone: number })) as {
          customerId: string;
        }
      ).customerId;
    const bonOf = await customer('Agus Rumbewas', '0813-2222-3333');
    await act(device, 'sales')('recordOpeningBon', {
      customerId: bonOf,
      amount: OLD_BON,
      dueOn: Date.now() + 10 * DAY,
      note: null,
    });
    const depositOf = await customer('Lina Wakum', '0813-4444-5555');
    await act(device, 'money')('openDeposit', {
      customerId: depositOf,
      amount: OLD_DEPOSIT,
      note: null,
    });
    return { bonOf, depositOf };
  };
  const onPc = await enter(pc);
  await settle(pc);
  const onPhone = await enter(phone);
  await phone.setOnline(true);
  await settle(phone);
  await settle(pc);
  await settle(phone);

  const refused = (await phone.state()).sync!.rejected.map((change) => change.type);
  expect(refused).toEqual(
    expect.arrayContaining(['sales.opening_bon_recorded', 'money.deposit_opened']),
  );
  const owed = (await read(pc, 'sales', 'openingCustomers', {})) as {
    kind: string;
    customerId: string;
    amount: number;
    voidedAt: number | null;
  }[];
  const standing = owed.filter(
    (row) => row.voidedAt === null && [onPc.bonOf, onPc.depositOf].includes(row.customerId),
  );
  expect(standing.map((row) => [row.kind, row.amount]).sort()).toEqual([
    ['bon', OLD_BON],
    ['deposit', OLD_DEPOSIT],
  ]);
  // The phone's own copies of the two customers hold nothing from before Bolusi.
  expect(
    owed.filter(
      (row) => row.voidedAt === null && [onPhone.bonOf, onPhone.depositOf].includes(row.customerId),
    ),
  ).toEqual([]);
}, 300_000);

test('"Tidak ada" answered on one device stands on the store\'s others, until it is taken back', async () => {
  const owner = rig.lane.ownerUserId;
  const pc = await rig.openDevice('PC Jawaban');
  await signIn(pc, owner, rig.lane.pin);
  await settle(pc);
  expect(await approve(pc)).toBe('opened');
  const phone = await rig.openDevice('HP Jawaban');
  await settle(phone);
  await signIn(phone, owner, rig.lane.pin);
  await settle(phone);
  const heard = async () => (await read(phone, 'sales', 'openingAnswer', {}))[0];

  for (const none of [true, false]) {
    await act(pc, 'sales')('answerOpening', { none });
    await settle(pc);
    await settle(phone);
    expect(await heard()).toMatchObject({ none });
  }
  expect((await pc.state()).sync!.rejected).toEqual([]);
}, 300_000);
