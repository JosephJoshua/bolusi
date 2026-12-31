/**
 * What Kas shows in the made-up store (Latihan and the previews) is worked out there a second time
 * (money/demo.ts). A day of money is recorded in both stores here, and every list and record of Kas
 * must change the same way at each step.
 */
import { storeDayBounds, storeDayOf, storeMonth } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { moneyModule } from '../src/index.js';
import { madeUpStore, realStore, type TwinStore } from './support/twin-stores.js';
import {
  ANSWERS,
  levelled,
  shownBy,
  type Said,
  type Shown,
  type Steps,
  type Watched,
} from './support/twin-reads.js';

const DAY = 86_400_000;
const today = (w: TwinStore) => storeDayBounds(w.now()).start;
const thisDay = (w: TwinStore) => ({ from: today(w), to: today(w) + DAY });
const dayOfMonth = (w: TwinStore) => Number(storeDayOf(w.now()).slice(-2));
const owner = (w: TwinStore) => w.money('owner');
const counter = (w: TwinStore) => w.money('counter');

const SIDES = ['front', 'back', 'left', 'right', 'top', 'bottom'];
const paySupplier = (w: TwinStore, s: Said, source: string, amount: number) =>
  w.purchasing('owner').run('paySupplier', {
    supplierId: s['supplier'].supplierId,
    amount,
    source,
    reference: null,
    note: null,
  });

const STEPS: Steps<TwinStore> = {
  bank: (w) => owner(w).run('saveAccount', { kind: 'transfer', name: 'BRI uji' }),
  edc: (w) => owner(w).run('saveAccount', { kind: 'edc', name: 'EDC uji' }),
  qris: (w) => owner(w).run('saveAccount', { kind: 'qris', name: 'QRIS uji' }),
  central: (w) =>
    owner(w).run('saveCentralAccount', {
      kind: 'transfer',
      name: 'BCA pusat uji',
      storeIds: [w.storeId],
    }),
  second: (w) => owner(w).run('saveDrawer', { name: 'Laci uji' }),
  'cost limit': (w) => owner(w).run('setCostLimit', { amount: 75_000 }),
  category: (w) => owner(w).run('saveCategory', { kind: 'expense', name: 'Sabun uji' }),
  'category renamed': (w, s) =>
    owner(w).run('saveCategory', {
      kind: 'expense',
      category: s['category'].category,
      name: 'Sabun',
      active: false,
    }),
  float: (w) => owner(w).run('moveCash', { kind: 'float', amount: 300_000, reason: 'Modal' }),
  expense: (w, s) =>
    owner(w).run('moveCash', {
      kind: 'expense',
      amount: 40_000,
      reason: 'Beli sabun',
      category: s['category'].category,
      receipt: w.receipt(),
    }),
  'expense from the bank': (w, s) =>
    owner(w).run('moveCash', {
      kind: 'expense',
      amount: 15_000,
      reason: 'Biaya admin',
      receipt: w.receipt(),
      drawer: `account:${s['bank'].accountId}`,
    }),
  income: (w) =>
    owner(w).run('moveCash', { kind: 'income', amount: 22_000, reason: 'Jual kardus' }),
  'to the second drawer': (w, s) =>
    owner(w).run('moveCash', {
      kind: 'transfer',
      amount: 100_000,
      reason: 'Uang kembalian',
      account: s['second'].drawer,
    }),
  'cash out of it': (w, s) =>
    counter(w).run('moveCash', {
      kind: 'expense',
      amount: 9_000,
      reason: 'Beli es',
      receipt: w.receipt(),
      drawer: s['second'].drawer,
    }),
  deposit: (w, s) =>
    counter(w).run('moveCash', {
      kind: 'deposit',
      amount: 50_000,
      reason: 'Setor',
      account: `account:${s['bank'].accountId}`,
    }),
  'second deposit': (w, s) =>
    counter(w).run('moveCash', {
      kind: 'deposit',
      amount: 60_000,
      reason: 'Setor lagi',
      account: `account:${s['bank'].accountId}`,
    }),
  'deposit found': (w, s) =>
    owner(w).run('checkPayment', { entryId: s['deposit'].entryId, outcome: 'matched' }),
  'deposit missing': (w, s) =>
    owner(w).run('checkPayment', { entryId: s['second deposit'].entryId, outcome: 'missing' }),
  'deposit written off': (w, s) =>
    owner(w).run('writeOffDeposit', {
      depositId: s['second deposit'].entryId,
      amount: 60_000,
      account: `account:${s['bank'].accountId}`,
      reason: 'Tidak ketemu',
    }),
  withdrawal: (w) =>
    owner(w).run('moveCash', { kind: 'withdrawal', amount: 30_000, reason: 'Ambil' }),
  'withdrawal cancelled': (w, s) =>
    owner(w).run('voidCashMove', { entryId: s['withdrawal'].entryId, reason: 'Salah ketik' }),
  'cash for the owner': (w) =>
    counter(w).run('moveCash', { kind: 'withdrawal', amount: 20_000, reason: 'Untuk pemilik' }),
  'more cash for the owner': (w) =>
    counter(w).run('moveCash', { kind: 'withdrawal', amount: 15_000, reason: 'Lagi' }),
  'cash for the owner came': (w, s) =>
    owner(w).run('checkPayment', { entryId: s['cash for the owner'].entryId, outcome: 'matched' }),
  'cash for the owner did not come': (w, s) =>
    owner(w).run('checkPayment', {
      entryId: s['more cash for the owner'].entryId,
      outcome: 'missing',
    }),
  'cash for the owner written off': (w, s) =>
    owner(w).run('writeOffDeposit', {
      depositId: s['more cash for the owner'].entryId,
      amount: 15_000,
      account: 'owner_draw',
      reason: 'Tidak sampai',
    }),
  glass: async (w) => {
    const { itemId } = await w.inventory('owner').run('addItem', { name: 'Kaca uji', fits: [] });
    await w.inventory('owner').run('countStock', { counts: [{ itemId, counted: 5 }] });
    await w
      .sales('owner')
      .run('setPrices', { itemId, prices: [{ categoryId: w.tenantId, price: 35_000 }] });
    return { itemId };
  },
  customer: (w) =>
    w.sales('counter').run('addSaleCustomer', { name: 'Uji Coba', phone: '081234567890' }),
  Titipan: (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'customer_deposit', id: s['customer'].customerId, label: 'Uji Coba' },
      payments: [{ account: `account:${s['qris'].accountId}`, amount: 90_000, reference: 'R-1' }],
    }),
  'old Titipan': (w, s) =>
    owner(w).run('openDeposit', {
      customerId: s['customer'].customerId,
      amount: 80_000,
      note: 'Buku lama',
    }),
  'Titipan given back': (w, s) =>
    owner(w).run('refund', {
      document: { kind: 'customer_deposit', id: s['customer'].customerId, label: 'Uji Coba' },
      account: 'cash',
      amount: 20_000,
      reason: 'Diminta',
    }),
  'QRIS not there': (w, s) =>
    owner(w).run('checkPayment', { entryId: s['Titipan'].entryIds[0], outcome: 'missing' }),
  'sale paid with Titipan': (w, s) =>
    w.sales('counter').run('recordSale', {
      customerId: s['customer'].customerId,
      lines: [{ itemId: s['glass'].itemId, qty: 2 }],
      payments: [
        {
          account: 'customer_deposits',
          amount: 50_000,
          depositOf: s['customer'].customerId,
        },
        { account: 'cash', amount: 20_000, tendered: 50_000 },
      ],
    }),
  'bon allowed': (w, s) =>
    w.sales('owner').run('setCustomerBonLimit', {
      customerId: s['customer'].customerId,
      bonLimit: 100_000,
    }),
  bon: (w, s) =>
    w.sales('owner').run('recordSale', {
      customerId: s['customer'].customerId,
      lines: [{ itemId: s['glass'].itemId, qty: 1 }],
      payments: [{ account: 'cash', amount: 5_000 }],
      bon: 30_000,
    }),
  'bon paid off in part': (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'sales.sale', id: s['bon'].saleId, label: s['bon'].saleNumber },
      payments: [{ account: 'cash', amount: 10_000 }],
    }),
  'that payment cancelled': (w, s) =>
    owner(w).run('voidPayment', {
      entryId: s['bon paid off in part'].entryIds[0],
      reason: 'Salah nota',
    }),
  'bon lowered': (w, s) =>
    owner(w).run('reduceCharge', {
      document: { kind: 'sales.sale', id: s['bon'].saleId, label: s['bon'].saleNumber },
      amount: 8_000,
      reason: 'Langganan',
    }),
  servisan: (w) =>
    w.repair('counter').run('openTicket', {
      customer: { name: 'Uji Servis', phone: '081255556666' },
      device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: null },
      complaint: 'Layar retak',
      peripherals: [],
      quoteLines: [{ kind: 'labour', description: 'Pasang LCD', amount: 750_000 }],
      photos: SIDES.map((slot) => ({ slot, label: null, ref: w.receipt() })),
      repairTypes: ['screen'],
      grades: { screen: 'original' },
    }),
  DP: (w, s) =>
    w
      .repair('counter')
      .run('recordDownPayment', { ticketId: s['servisan'].ticketId, amount: 100_000 }),
  'servisan repaired': async (w, s) => {
    const { ticketId } = s['servisan'];
    const port = w.repair('technician');
    await port.run('startWork', { ticketId, beforePhotos: [w.receipt()] });
    await port.run('markRepaired', { ticketId, afterPhotos: [w.receipt()] });
  },
  'taken home unpaid': (w, s) =>
    w.repair('owner').run('returnDevice', {
      ticketId: s['servisan'].ticketId,
      handoverPhoto: w.receipt(),
      signature: w.receipt(),
      payments: [],
      checklist: [],
      unpaidReason: 'Bayar besok',
    }),
  kasbon: (w) =>
    w.pay('owner').run('giveAdvance', {
      userId: w.userOf('counter'),
      amount: 70_000,
      account: 'cash',
      reason: 'Sewa kamar',
      installment: 70_000,
    }),
  'kasbon from the bank': (w, s) =>
    w.pay('owner').run('giveAdvance', {
      userId: w.userOf('counter'),
      amount: 80_000,
      account: `account:${s['bank'].accountId}`,
      reason: 'Obat',
      installment: 80_000,
    }),
  supplier: (w) =>
    w.purchasing('owner').run('addSupplier', { name: 'Toko Uji', phone: null, note: null }),
  'old nota': (w, s) =>
    w.purchasing('owner').run('recordOpeningBill', {
      supplierId: s['supplier'].supplierId,
      supplierRef: null,
      billedOn: w.now() - 9 * DAY,
      dueOn: null,
      amount: 300_000,
      note: null,
    }),
  'supplier paid': (w, s) => paySupplier(w, s, 'cash', 60_000),
  'supplier paid from the bank': (w, s) =>
    paySupplier(w, s, `account:${s['bank'].accountId}`, 70_000),
  "supplier paid with the owner's money": (w, s) => paySupplier(w, s, 'owner', 80_000),
  'bank payment to the supplier cancelled': (w, s) =>
    w.purchasing('owner').run('voidSupplierPayment', {
      paymentId: s['supplier paid from the bank'].paymentId,
      reason: 'Salah catat',
    }),
  'second drawer for the technicians': (w, s) =>
    owner(w).run('saveDrawer', {
      drawer: s['second'].drawer,
      name: 'Laci uji',
      roleIds: [w.technicians],
    }),
  'deposit from it': (w, s) =>
    owner(w).run('moveCash', {
      kind: 'deposit',
      amount: 15_000,
      reason: 'Setor laci uji',
      account: `account:${s['bank'].accountId}`,
      drawer: s['second'].drawer,
    }),
  rent: (w) =>
    owner(w).run('saveRecurringCost', {
      name: 'Sewa uji',
      category: null,
      amount: 500_000,
      dueDay: dayOfMonth(w),
      everyMonths: 12,
      dueMonth: storeMonth(w.now()),
    }),
  internet: (w) =>
    owner(w).run('saveRecurringCost', {
      name: 'Internet uji',
      category: null,
      amount: 200_000,
      dueDay: dayOfMonth(w),
    }),
  'rent paid': (w, s) =>
    owner(w).run('moveCash', {
      kind: 'expense',
      amount: 500_000,
      reason: 'Sewa',
      receipt: w.receipt(),
      months: { from: storeMonth(w.now()), count: 12 },
      recurring: { id: s['rent'].id, month: storeMonth(w.now()) },
    }),
  'rent paid again': (w, s) =>
    owner(w).run('moveCash', {
      kind: 'expense',
      amount: 15_000,
      reason: 'Sewa lagi',
      receipt: w.receipt(),
      recurring: { id: s['rent'].id, month: storeMonth(w.now()) },
    }),
  'internet skipped': (w, s) =>
    owner(w).run('skipRecurringMonth', { id: s['internet'].id, month: storeMonth(w.now()) }),
  'internet stopped': (w, s) =>
    owner(w).run('saveRecurringCost', {
      id: s['internet'].id,
      name: 'Internet uji',
      category: null,
      amount: 210_000,
      dueDay: 5,
      active: false,
    }),
  'card machine': (w) => owner(w).run('saveAccount', { kind: 'edc', name: 'EDC toko uji' }),
  'its bank fee': (w, s) =>
    owner(w).run('setMethodFee', {
      accountId: s['card machine'].accountId,
      percent: 150,
      freeUpTo: 0,
      from: storeDayOf(w.now()),
    }),
  'paid by card': (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'customer_deposit', id: s['customer'].customerId, label: 'Uji Coba' },
      payments: [
        { account: `account:${s['card machine'].accountId}`, amount: 40_000, reference: 'A-1' },
        { account: `account:${s['card machine'].accountId}`, amount: 25_000, reference: 'A-2' },
      ],
    }),
  'card machine settled': (w, s) =>
    counter(w).run('settleCards', {
      account: `account:${s['card machine'].accountId}`,
      amount: 60_000,
      receipt: w.receipt(),
    }),
  'its slip read again': (w, s) =>
    counter(w).run('correctCardSettlement', {
      entryId: s['card machine settled'].entryId,
      amount: 40_000,
      receipt: w.receipt(),
    }),
  'card payment not there': (w, s) =>
    owner(w).run('checkPayment', {
      entryId: s['paid by card'].entryIds[1],
      outcome: 'missing',
    }),
  'paid by QRIS': (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'customer_deposit', id: s['customer'].customerId, label: 'Uji Coba' },
      payments: [110_000, 5_000, 7_000, 9_000].map((amount) => ({
        account: `account:${s['qris'].accountId}`,
        amount,
      })),
    }),
  'QRIS found': (w, s) =>
    owner(w).run('checkPayments', {
      entryIds: s['paid by QRIS'].entryIds.slice(1, 3),
      outcome: 'matched',
    }),
  'QRIS payment missing': (w, s) =>
    owner(w).run('checkPayment', { entryId: s['paid by QRIS'].entryIds[3], outcome: 'missing' }),
  'paid by card later': (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'customer_deposit', id: s['customer'].customerId, label: 'Uji Coba' },
      payments: [
        { account: `account:${s['card machine'].accountId}`, amount: 15_000, reference: 'A-3' },
      ],
    }),
  'change from the bank': (w, s) =>
    owner(w).run('moveBankMoney', {
      from: `account:${s['card machine'].accountId}`,
      to: 'cash',
      amount: 20_000,
      fee: 2_500,
      note: 'Uang kembalian',
    }),
  'more change, a mistake': (w, s) =>
    owner(w).run('moveBankMoney', {
      from: `account:${s['card machine'].accountId}`,
      to: 'cash',
      amount: 5_000,
      fee: 2_500,
    }),
  'taken back with its fee': (w, s) =>
    owner(w).run('voidCashMove', {
      entryId: s['more change, a mistake'].entryId,
      reason: 'Salah catat',
    }),
  'count, shorter than the one after it': async (w) => {
    const [{ expected }] = (await owner(w).query('cashDrawer', {})).rows;
    return owner(w).run('countCash', { counted: expected - 9_000, note: 'Kurang' });
  },
  count: async (w) => {
    const [{ expected }] = (await owner(w).query('cashDrawer', {})).rows;
    return counter(w).run('countCash', { counted: expected - 5_000, note: 'Kurang' });
  },
  'count settled': (w, s) =>
    owner(w).run('adjustCash', {
      countId: s['count'].entryId,
      amount: -5_000,
      reason: 'Selisih',
    }),
  equipment: (w) =>
    owner(w).run('recordBookEntry', {
      entry: {
        kind: 'equipment_bought',
        name: 'Etalase',
        amount: 1_200_000,
        source: 'owner',
        lifeMonths: 24,
      },
    }),
  loan: (w, s) =>
    owner(w).run('recordBookEntry', {
      entry: {
        kind: 'loan_received',
        name: 'Pinjaman uji',
        amount: 3_000_000,
        source: `account:${s['bank'].accountId}`,
      },
    }),
  'loan paid': (w, s) =>
    owner(w).run('recordBookEntry', {
      entry: {
        kind: 'loan_paid',
        loanId: s['loan'].id,
        amount: 400_000,
        interest: 30_000,
        source: `account:${s['bank'].accountId}`,
      },
    }),
  'PPh paid': (w, s) =>
    owner(w).run('recordBookEntry', {
      entry: {
        kind: 'tax_paid',
        taxMonth: storeMonth(w.now()),
        amount: 125_000,
        source: `account:${s['bank'].accountId}`,
      },
    }),
  'equipment cancelled': (w, s) =>
    owner(w).run('voidBookEntry', { entryId: s['equipment'].id, reason: 'Salah' }),
  'bank taken off': (w, s) =>
    owner(w).run('saveAccount', {
      accountId: s['edc'].accountId,
      kind: 'edc',
      name: 'EDC uji',
      active: false,
    }),
  'bon paid twice': (w, s) =>
    counter(w).run('receivePayments', {
      document: { kind: 'sales.sale', id: s['bon'].saleId, label: s['bon'].saleNumber },
      payments: [
        { account: 'cash', amount: 20_000 },
        { account: 'cash', amount: 20_000 },
      ],
    }),
};

/** The made-up store has a card machine of its own; the steps add these two to both. */
const testedMachine = (row: Readonly<Record<string, unknown>>) =>
  row['name'] === 'EDC uji' || row['name'] === 'EDC toko uji';

const testedQris = (row: Readonly<Record<string, unknown>>) => row['name'] === 'QRIS uji';

const of = 'money';
/** When each store's drawer held the same: from then on, what moves it is the steps. */
const levelledAt = new Map<TwinStore, number>();

const WATCHED: Readonly<Record<string, Watched<TwinStore>>> = {
  recurringCosts: { of, query: 'recurringCosts' },
  recurringDue: { of, query: 'recurringDue', input: (w) => ({ at: w.now() }) },
  recurringTwice: {
    of,
    query: 'recurringTwice',
    input: (_, s) => s['rent paid again'] && { entryIds: [s['rent paid again'].entryId] },
  },
  paymentAccounts: { of, query: 'paymentAccounts' },
  'paymentAccounts, all of them': {
    of,
    query: 'paymentAccounts',
    input: () => ({ includeInactive: true, everyStore: true }),
  },
  customerDeposit: {
    of,
    query: 'customerDeposit',
    input: (_, s) => s['customer'] && { customerId: s['customer'].customerId },
  },
  voidCount: {
    of,
    query: 'voidCount',
    input: (_, s) =>
      s['bon paid off in part'] && { entryId: s['bon paid off in part'].entryIds[0] },
  },
  countsShrunk: {
    of,
    query: 'countsShrunk',
    input: (_, s) => s['count'] && { countIds: [s['count'].entryId] },
  },
  paidTwice: {
    of,
    query: 'paidTwice',
    input: (_, s) => s['bon paid twice'] && { entryIds: s['bon paid twice'].entryIds },
  },
  cashDrawer: { of, query: 'cashDrawer', input: () => ({ counts: 50 }) },
  'cashDrawer, by the counter': { of, query: 'cashDrawer', by: 'counter' },
  cashedOutToday: {
    of,
    query: 'cashedOutToday',
    input: (w) => ({ drawer: 'cash', at: w.now() }),
  },
  costLimit: { of, query: 'costLimit' },
  costsTaken: {
    of,
    query: 'costsTaken',
    input: (w) => ({ userId: w.userOf('owner'), from: today(w), before: today(w) + DAY }),
  },
  drawerUntilCount: {
    of,
    query: 'drawerUntilCount',
    input: (w, s) => s['count'] && { countId: s['count'].entryId, from: levelledAt.get(w)! },
  },
  drawers: { of, query: 'drawers', input: () => ({ includeInactive: true }) },
  moneyCategories: { of, query: 'moneyCategories' },
  moneyPositions: { of, query: 'moneyPositions', input: thisDay },
  depositsHeld: { of, query: 'depositsHeld' },
  depositUses: { of, query: 'depositUses', input: thisDay },
  moneyEntries: { of, query: 'moneyEntries', input: (w) => ({ ...thisDay(w), limit: 200 }) },
  ...Object.fromEntries(
    (['manager', 'counter'] as const).flatMap((by) =>
      (['moneyEntries', 'moneyPositions', 'drawers', 'openBalances', 'depositUses'] as const).map(
        (query) => [
          `${query}, by the ${by}`,
          {
            of,
            query,
            by,
            ...(query.startsWith('dr') || query === 'openBalances' ? {} : { input: thisDay }),
          },
        ],
      ),
    ),
  ),
  'documentMoney of the sale': {
    of,
    query: 'documentMoney',
    input: (_, s) => s['bon'] && { kind: 'sales.sale', id: s['bon'].saleId },
  },
  'documentMoney of the servisan': {
    of,
    query: 'documentMoney',
    input: (_, s) => s['servisan'] && { kind: 'repair.ticket', id: s['servisan'].ticketId },
  },
  'documentMoney of the Titipan': {
    of,
    query: 'documentMoney',
    input: (_, s) => s['customer'] && { kind: 'customer_deposit', id: s['customer'].customerId },
  },
  cashHandovers: { of, query: 'cashHandovers', input: () => ({}) },
  'cashHandovers of the counter': {
    of,
    query: 'cashHandovers',
    input: (w) => ({ createdBy: w.userOf('counter') }),
  },
  'paymentChecks, open': { of, query: 'paymentChecks', input: () => ({ open: true, limit: 200 }) },
  paymentChecks: {
    of,
    query: 'paymentChecks',
    input: (w) => ({ matchedSince: today(w), limit: 200 }),
  },
  'paymentChecks, between two days': {
    of,
    query: 'paymentChecks',
    input: (w) => ({ between: { from: 0, before: today(w) + 86_400_000 }, limit: 200 }),
  },
  cardMachines: { of, query: 'cardMachines', rows: testedMachine },
  'cardMachines, by the counter': {
    of,
    query: 'cardMachines',
    by: 'counter',
    rows: testedMachine,
  },
  cardSettlements: {
    of,
    query: 'cardSettlements',
    input: (w) => ({ matchedSince: today(w) }),
    rows: testedMachine,
  },
  cardPayments: {
    of,
    query: 'cardPayments',
    input: (_, s) =>
      s['card machine settled'] && {
        account: `account:${s['card machine'].accountId}`,
        settlementId: s['card machine settled'].entryId,
      },
  },
  'cardPayments not settled': {
    of,
    query: 'cardPayments',
    input: (_, s) =>
      s['card machine'] && {
        account: `account:${s['card machine'].accountId}`,
        settlementId: null,
      },
  },
  qrisDays: { of, query: 'qrisDays', rows: testedQris },
  'qrisDays, found': {
    of,
    query: 'qrisDays',
    input: (w) => ({ matchedSince: today(w) }),
    rows: testedQris,
  },
  qrisDayPayments: {
    of,
    query: 'qrisDayPayments',
    input: (w, s) => s['qris'] && { account: `account:${s['qris'].accountId}`, day: today(w) },
  },
  'qrisDayPayments, found': {
    of,
    query: 'qrisDayPayments',
    input: (w, s) =>
      s['qris'] && {
        account: `account:${s['qris'].accountId}`,
        day: today(w),
        matchedSince: today(w),
      },
  },
  openBalances: { of, query: 'openBalances' },
  bankCharges: {
    of,
    query: 'bankCharges',
    input: (_, s) => s['change from the bank'] && { moveId: s['change from the bank'].entryId },
    rows: (row) => row['amount'] === 2_500,
  },
  methodFees: { of, query: 'methodFees', rows: (row) => row['percent'] === 150 },
  bookEntries: { of, query: 'bookEntries' },
  'bookEntries, voided too': { of, query: 'bookEntries', input: () => ({ includeVoided: true }) },
};

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const { store } = await realStore(7001);
  const now = store.now();
  levelledAt.set(store, now + 1);
  real = await shownBy(store, STEPS, WATCHED);
  const practice = await levelled(await madeUpStore(false, now));
  // Its records are a moment apart, whatever its clock says: from just after the last one.
  const [last] = (
    await owner(practice).query('moneyEntries', {
      from: today(practice),
      to: today(practice) + DAY,
    })
  ).rows;
  levelledAt.set(practice, last.createdAt + 1);
  madeUp = await shownBy(practice, STEPS, WATCHED);
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

test('every read of Kas is watched, and shows something', () => {
  // Latihan is a store that started long ago, so its `storeStart` never changes.
  const shown = new Set(['storeStart', ...Object.keys(real).map((read) => WATCHED[read]?.query)]);
  expect(Object.keys(moneyModule.queries).filter((query) => !shown.has(query))).toEqual([]);
});
