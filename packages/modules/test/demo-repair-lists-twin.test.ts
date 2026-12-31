/**
 * What Servis, Perlu dicek and Permintaan show in the made-up store (Latihan and the previews) is
 * worked out there a second time (repair/demo.tsx, repair/price-demo.ts, repair/booking-demo.ts,
 * approvals/demo.ts). Phones are taken in, repaired, cancelled, claimed and asked about in both
 * stores here, and every list and record must change the same way at each step.
 */
import { DEFAULT_STORE_WEEK, storeDayBounds, storeDayOf } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { approvalsModule } from '../src/index.js';
import { repairModule } from '../src/repair/index.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import { madeUpStore, realStore, type TwinStore } from './support/twin-stores.js';
import {
  ANSWERS,
  levelled,
  shownBy,
  soon,
  type Said,
  type Shown,
  type Steps,
  type Watched,
} from './support/twin-reads.js';

type Fields = Readonly<Record<string, unknown>>;
const HOUR = 3_600_000;
const SUNDAYS_CLOSED = DEFAULT_STORE_WEEK.map((day, index) => (index === 6 ? null : day));
const REASON = { reason: 'Permintaan pelanggan' };
const BRAND = 'Ujimerek';
const PHONE = { brand: BRAND, model: 'Uji 57', color: 'Hitam', imei: '356789104455660' };
const CUSTOMER = { name: 'Paulina Kareth', phone: '0812-9900-1122' };
const LABOUR = { kind: 'labour', description: 'Pasang LCD', amount: 750_000 };
const CHARGER = { item: 'charger', label: null };

const run = (w: TwinStore, role: DemoRepairRole, name: string, input: Fields = {}) =>
  w.repair(role).run(name, input);
const take = (w: TwinStore, over: Fields = {}) =>
  run(w, 'counter', 'openTicket', {
    customer: CUSTOMER,
    device: PHONE,
    complaint: 'Layar retak setelah jatuh',
    peripherals: [CHARGER],
    quoteLines: [LABOUR],
    photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
      slot,
      label: null,
      ref: w.receipt(),
    })),
    repairTypes: ['screen'],
    grades: { screen: 'original' },
    ...over,
  });
const on = (s: Said, step: string): Fields => ({ ticketId: s[step].ticketId });
const hands = (w: TwinStore, ticketId: Fields, amount: number, peripherals = true) =>
  run(w, 'counter', 'returnDevice', {
    ...ticketId,
    handoverPhoto: w.receipt(),
    signature: w.receipt(),
    payments: amount === 0 ? [] : [{ account: 'cash', amount }],
    checklist: peripherals ? [{ ...CHARGER, kind: 'accessory', done: true }] : [],
  });
/** 10.00 at the store, `days` from now. */
const hourOn = (w: TwinStore, days: number) =>
  storeDayBounds(w.now()).start + (days * 24 + 10) * HOUR;
const booking = (w: TwinStore, more: Fields = {}) => ({
  customerName: 'Paulina Kareth',
  customerPhone: '081299001122',
  device: { brand: BRAND, model: 'Uji 57' },
  repairTypes: [],
  problem: 'Layar retak',
  at: hourOn(w, 2),
  ...more,
});
const asks = (w: TwinStore, kind: string, input: Fields) =>
  w.approvals('counter').run('requestApproval', { kind, input, reason: 'Pelanggan tetap' });
const discount = (s: Said, step: string, amount: number): Fields => ({
  ...on(s, step),
  kind: 'discount',
  description: 'Potongan',
  amount,
  ...REASON,
  customerAgreed: true,
});

const STEPS: Steps<TwinStore> = {
  // ── how the store works ──
  'cancel fees': (w) =>
    run(w, 'owner', 'setCancelFees', { beforeWork: 10_000, afterWork: 40_000, unrepairable: 0 }),
  'store hours': (w) => run(w, 'owner', 'setStoreHours', { week: SUNDAYS_CLOSED }),
  'closed dates': (w) =>
    run(w, 'owner', 'addStoreClosure', {
      fromDay: storeDayOf(hourOn(w, 9)),
      toDay: storeDayOf(hourOn(w, 10)),
      note: 'Hari raya',
    }),
  'late days': (w) => run(w, 'owner', 'setLateDays', { days: 9 }),
  'uncollected days': (w) => run(w, 'owner', 'setUncollectedDays', { days: 21 }),
  'automatic messages': (w) =>
    run(w, 'owner', 'setStoreMessages', { sends: true, monthlyLimit: 50_000 }),
  reminders: (w) =>
    run(w, 'owner', 'setReminderSettings', {
      pickupDays: [3, 9],
      reviewDays: 4,
      reviewLink: 'https://uji.id/ulas',
    }),
  skills: (w) =>
    run(w, 'owner', 'setTechnicianSkills', {
      technicians: [{ userId: w.userOf('technician'), repairTypes: ['screen'] }],
    }),
  slips: (w) =>
    run(w, 'owner', 'setPrintSettings', {
      name: ' Toko Uji ',
      address: 'Jl. Uji',
      phone: '0812',
      logoOnDotMatrix: true,
      intakeTerms: ' ',
      handoverTerms: 'Garansi 30 hari',
      receiptNote: null,
    }),
  'an accessory of its own': async (w) => {
    const [{ lists }] = (await w.repair('owner').query('intakeOptionSettings', {})).rows;
    return run(w, 'owner', 'changeIntakeOptions', {
      list: 'accessories',
      items: [...lists.accessories, { id: null, label: 'Uji' }],
    });
  },
  'an accessory hidden': (w) =>
    run(w, 'owner', 'hideIntakeOptions', { list: 'accessories', hidden: ['charger'] }),

  // ── the price list ──
  'on the price list': (w) =>
    run(w, 'owner', 'savePrices', {
      rows: [
        {
          repairType: 'screen',
          models: [{ brand: BRAND, model: 'Uji 57' }],
          grade: 'original',
          amount: 700_000,
        },
      ],
    }),
  "the store's own price": (w, s) =>
    run(w, 'owner', 'setStorePrices', {
      prices: [{ priceId: s['on the price list'].priceIds[0], amount: 750_000 }],
    }),
  part: async (w) => {
    const inventory = w.inventory('owner');
    const { itemId } = await inventory.run('addItem', {
      name: 'LCD Uji 57',
      fits: [{ brand: BRAND, model: 'Uji 57' }],
    });
    await inventory.run('countStock', { counts: [{ itemId, counted: 5 }] });
    await inventory.run('setOpeningCost', { itemId, unitCost: 650_000 });
    return { itemId };
  },
  margin: (w) => run(w, 'owner', 'setPriceMargin', { percent: 30 }),
  'part of the price': (w, s) =>
    run(w, 'owner', 'setPricePart', {
      priceId: s['on the price list'].priceIds[0],
      itemId: s['part'].itemId,
    }),
  'cost kept': (w, s) =>
    run(w, 'owner', 'keepPriceCost', {
      priceId: s['on the price list'].priceIds[0],
      cost: 650_000,
    }),

  // ── a servisan from the counter to home ──
  taken: (w) => take(w, { downPayment: 100_000 }),
  waits: (w, s) => run(w, 'counter', 'setCustomerWaiting', { ...on(s, 'taken'), waiting: true }),
  assigned: (w, s) =>
    run(w, 'counter', 'assignTechnician', {
      ...on(s, 'taken'),
      technicianId: w.userOf('technician'),
    }),
  begun: (w, s) =>
    run(w, 'technician', 'startWork', { ...on(s, 'taken'), beforePhotos: [w.receipt()] }),
  'waits for a part': (w, s) =>
    run(w, 'technician', 'markWaitingForParts', { ...on(s, 'taken'), note: 'Tunggu LCD' }),
  'price proposed': (w, s) =>
    run(w, 'technician', 'proposeQuoteChange', {
      ...on(s, 'taken'),
      kind: 'part',
      description: 'Fleksibel',
      amount: 50_000,
      ...REASON,
    }),
  'proposal agreed': (w, s) =>
    run(w, 'counter', 'applyProposal', {
      ...on(s, 'taken'),
      lineId: s['price proposed'].lineId,
      customerAgreed: true,
    }),
  'price put right': (w, s) =>
    run(w, 'owner', 'correctPrice', {
      ...on(s, 'taken'),
      lineId: s['price proposed'].lineId,
      was: 50_000,
      amount: 40_000,
      customerAgreed: false,
      ...REASON,
    }),
  'another proposed': (w, s) =>
    run(w, 'technician', 'proposeQuoteChange', {
      ...on(s, 'taken'),
      kind: 'labour',
      description: 'Bersihkan',
      amount: 25_000,
      ...REASON,
    }),
  'proposal declined': (w, s) =>
    run(w, 'counter', 'declineProposal', {
      ...on(s, 'taken'),
      lineId: s['another proposed'].lineId,
    }),
  'begun again': (w, s) =>
    run(w, 'technician', 'startWork', { ...on(s, 'taken'), beforePhotos: [] }),
  'part used': (w, s) =>
    w.inventory('technician').run('takePart', {
      itemId: s['part'].itemId,
      qty: 1,
      use: { kind: 'repair_ticket', id: s['taken'].ticketId, label: s['taken'].ticketNumber },
    }),
  repaired: (w, s) =>
    run(w, 'technician', 'markRepaired', {
      ...on(s, 'taken'),
      afterPhotos: [w.receipt()],
      note: 'LCD baru',
    }),
  reminded: (w, s) => run(w, 'counter', 'recordReminder', { ...on(s, 'taken'), about: 'pickup' }),
  'slip printed': (w, s) =>
    run(w, 'counter', 'recordSlipPrinted', { ...on(s, 'taken'), slip: 'intake' }),
  'not found': (w, s) =>
    run(w, 'counter', 'checkPhones', { found: [], missing: [s['taken'].ticketId], shelf: true }),
  'found again': (w, s) =>
    run(w, 'counter', 'checkPhones', { found: [s['taken'].ticketId], missing: [], shelf: false }),
  'discount asked': (w, s) => asks(w, 'repair.discount', discount(s, 'taken', -50_000)),
  'discount allowed': (w, s) =>
    w.approvals('owner').run('approveRequest', { requestId: s['discount asked'].requestId }),
  'second discount asked': (w, s) => asks(w, 'repair.discount', discount(s, 'taken', -20_000)),
  'second discount turned down': (w, s) =>
    w.approvals('owner').run('rejectRequest', {
      requestId: s['second discount asked'].requestId,
      note: 'Sudah dipotong',
    }),
  'third discount asked': (w, s) => asks(w, 'repair.discount', discount(s, 'taken', -30_000)),
  'details corrected': (w, s) =>
    run(w, 'counter', 'correctTicketDetails', {
      ...on(s, 'taken'),
      complaint: 'Layar retak dan bergaris',
    }),
  'handed over': (w, s) => hands(w, on(s, 'taken'), 640_000),

  'review asked': (w, s) =>
    run(w, 'counter', 'recordReminder', { ...on(s, 'taken'), about: 'review' }),

  'warranty reminded': (w, s) =>
    run(w, 'counter', 'recordReminder', { ...on(s, 'taken'), about: 'warranty' }),

  // ── under warranty ──
  claimed: (w, s) =>
    take(w, {
      customer: { customerId: s['taken'].customerId },
      claimOf: s['taken'].ticketId,
      repairTypes: [],
      grades: {},
      quoteLines: [{ ...LABOUR, amount: 0 }],
      peripherals: [],
    }),
  'claim taken': (w, s) => run(w, 'technician', 'claimTicket', on(s, 'claimed')),
  'claim taking undone': (w, s) =>
    run(w, 'technician', 'undoChange', { ...on(s, 'claimed'), change: 'repair.ticket_claimed' }),

  // ── one cancelled ──
  'another phone': (w) =>
    take(w, {
      customer: { name: 'Orang Lain', phone: '0812-1111-2222' },
      device: { ...PHONE, model: 'Uji 80', imei: '356789104455678' },
      complaint: 'Baterai cepat habis',
      repairTypes: ['battery'],
      grades: { battery: 'original' },
      estimatedReadyAt: hourOn(w, 1),
    }),
  'types changed': (w, s) =>
    run(w, 'counter', 'setRepairTypes', {
      ...on(s, 'another phone'),
      repairTypes: ['screen', 'battery'],
      grades: { screen: 'original', battery: 'original' },
    }),
  'price raised': (w, s) =>
    run(w, 'counter', 'changeQuote', {
      ...on(s, 'another phone'),
      kind: 'labour',
      description: 'Tambahan',
      amount: 50_000,
      customerAgreed: true,
      ...REASON,
    }),
  cancelled: (w, s) => run(w, 'owner', 'cancelTicket', { ...on(s, 'another phone'), ...REASON }),
  'fee changed': (w, s) =>
    run(w, 'owner', 'changeCancelFee', { ...on(s, 'another phone'), fee: 5_000, ...REASON }),
  'cancel taken back': (w, s) =>
    run(w, 'owner', 'reopenCancelled', { ...on(s, 'another phone'), ...REASON }),
  'cancelled again': (w, s) =>
    run(w, 'owner', 'cancelTicket', { ...on(s, 'another phone'), ...REASON }),
  'collected cancelled': (w, s) => hands(w, on(s, 'another phone'), 10_000),
  'one beyond repair': async (w) => {
    const { ticketId, ticketNumber } = await take(w, {
      device: { ...PHONE, model: 'Uji 85', imei: null },
      peripherals: [],
    });
    await run(w, 'technician', 'startWork', { ticketId, beforePhotos: [w.receipt()] });
    await run(w, 'technician', 'markUnrepairable', {
      ticketId,
      photos: [w.receipt()],
      reason: 'board',
    });
    return { ticketId, ticketNumber };
  },
  'one sent out': async (w) => {
    const { ticketId, ticketNumber } = await take(w, {
      device: { ...PHONE, model: 'Uji 95', imei: null },
      peripherals: [],
    });
    const out = { ticketId, to: 'Teknisi Uji', phone: '081299001122', photo: w.receipt() };
    await run(w, 'counter', 'sendDeviceOut', out);
    return { ticketId, ticketNumber };
  },
  'one back from outside': async (w) => {
    const { ticketId, ticketNumber } = await take(w, {
      device: { ...PHONE, model: 'Uji 96', imei: null },
      peripherals: [],
    });
    const out = { ticketId, to: 'Servis Uji', phone: null, photo: w.receipt() };
    await run(w, 'counter', 'sendDeviceOut', out);
    await run(w, 'counter', 'takeDeviceBack', { ticketId, price: 65_000 });
    return { ticketId, ticketNumber };
  },
  'the outside repair paid': async (w) => {
    const { rows } = await w.repair('counter').query('outsideJobs', { ticketId: null });
    const job = rows.find((row) => (row as { deviceModel: string }).deviceModel === 'Uji 96')!;
    const paid = await w.money('counter').run('moveCash', {
      kind: 'expense',
      amount: 5_000,
      reason: 'Servis luar',
      receipt: w.receipt(),
      outsideJob: (job as { id: string }).id,
    });
    return paid as { entryId: string };
  },
  'one lost': async (w) => {
    const { ticketId, ticketNumber } = await take(w, {
      device: { ...PHONE, model: 'Uji 90', imei: null },
      peripherals: [],
    });
    await run(w, 'owner', 'markDeviceLost', { ticketId, ...REASON });
    return { ticketId, ticketNumber };
  },

  // ── customers ──
  'name corrected': (w, s) =>
    run(w, 'owner', 'editCustomer', {
      customerId: s['taken'].customerId,
      name: 'Paulina Karet',
      phone: '0812-9900-1133',
    }),
  noted: (w, s) =>
    run(w, 'counter', 'noteCustomer', {
      customerId: s['another phone'].customerId,
      note: 'Minta ditelepon sore',
    }),
  joined: (w, s) =>
    run(w, 'owner', 'joinCustomers', {
      customerId: s['another phone'].customerId,
      into: s['taken'].customerId,
    }),
  separated: (w, s) =>
    run(w, 'owner', 'separateCustomer', { customerId: s['another phone'].customerId }),

  // ── bookings ──
  booked: (w) => run(w, 'counter', 'makeBooking', booking(w)),
  'booking changed': (w, s) =>
    run(w, 'counter', 'changeBooking', {
      ...booking(w, { problem: 'Layar bergaris', at: hourOn(w, 3) }),
      bookingId: s['booked'].bookingId,
    }),
  'booking part': (w, s) =>
    run(w, 'counter', 'setBookingPart', {
      bookingId: s['booked'].bookingId,
      part: { itemId: s['part'].itemId, name: 'LCD Uji 57' },
    }),
  'booking reminded': (w, s) =>
    run(w, 'counter', 'recordBookingReminder', { bookingId: s['booked'].bookingId }),
  'booking came': (w, s) =>
    take(w, {
      bookingId: s['booked'].bookingId,
      peripherals: [],
      technicianId: w.userOf('technician'),
      waiting: true,
      messagesAgreed: true,
    }),
  'paid down': (w, s) =>
    run(w, 'counter', 'recordDownPayment', { ...on(s, 'booking came'), amount: 80_000 }),
  'paid down corrected': (w, s) =>
    run(w, 'owner', 'correctDownPayment', { ...on(s, 'booking came'), amount: 60_000, ...REASON }),
  'taken over': (w, s) =>
    run(w, 'manager', 'startWork', { ...on(s, 'booking came'), beforePhotos: [w.receipt()] }),
  'taking over undone': (w, s) =>
    run(w, 'manager', 'undoChange', { ...on(s, 'booking came'), change: 'repair.work_started' }),
  'started once more': (w, s) =>
    run(w, 'technician', 'startWork', { ...on(s, 'booking came'), beforePhotos: [] }),
  'price waits for the customer': (w, s) =>
    run(w, 'counter', 'changeQuote', {
      ...on(s, 'booking came'),
      kind: 'labour',
      description: 'Tambahan',
      amount: 30_000,
      customerAgreed: false,
      ...REASON,
    }),
  'customer asked': (w, s) => run(w, 'counter', 'recordPriceAsked', on(s, 'booking came')),
  'messages stopped': (w, s) =>
    run(w, 'counter', 'setMessagesAgreed', { ...on(s, 'booking came'), agreed: false }),
  'grades checked': (w, s) => run(w, 'owner', 'markPartGradesChecked', on(s, 'taken')),
  'second booking': (w) => run(w, 'counter', 'makeBooking', booking(w, { customerPhone: null })),
  'second booking cancelled': (w, s) =>
    run(w, 'counter', 'cancelBooking', { bookingId: s['second booking'].bookingId }),
  'booking page off': (w) => run(w, 'owner', 'setBookingLink', { on: false }),

  // ── the list again ──
  'off the price list': (w, s) =>
    run(w, 'owner', 'removePrices', { priceIds: s['on the price list'].priceIds }),
};

type Read = Watched<TwinStore>;
const of = 'repair';
/** Our phones: whatever else the made-up store has is of another brand. */
const ours = { brands: [BRAND] };
const model = { models: [{ brand: BRAND, model: 'Uji 57' }], repairType: null };
const priceOf = (s: Said) => {
  const priceId = s['on the price list']?.priceIds[0];
  return priceId === undefined ? null : { priceId };
};
const ticket = (step: string): Read => ({
  of,
  query: 'getTicket',
  input: (_, s) => (s[step] === undefined ? null : on(s, step)),
});

const WATCHED: Readonly<Record<string, Read>> = {
  listTickets: { of, query: 'listTickets', input: () => ({ filter: ours }) },
  'listTickets, by a technician': {
    of,
    query: 'listTickets',
    by: 'technician',
    input: () => ({ filter: ours, sort: 'queue.asc' }),
  },
  'listTickets, cancelled': {
    of,
    query: 'listTickets',
    input: () => ({ filter: ours, sort: 'cancelledAt.desc' }),
  },
  countTickets: { of, query: 'countTickets', input: () => ({ filter: ours }) },
  'countTickets, not found': {
    of,
    query: 'countTickets',
    input: () => ({ filter: { ...ours, missing: true, location: 'in_store' } }),
  },
  ticketBrands: { of, query: 'ticketBrands', rows: ({ brand }) => brand === BRAND },
  searchTickets: { of, query: 'searchTickets', input: () => ({ text: 'ujimerek' }) },
  getTicket: ticket('taken'),
  'getTicket, the claim': ticket('claimed'),
  'getTicket, the cancelled': ticket('another phone'),
  'getTicket, the lost': ticket('one lost'),
  'getTicket, booked': ticket('booking came'),
  'getTicket, by a technician': { ...ticket('taken'), by: 'technician' },
  customerNote: {
    of,
    query: 'customerNote',
    input: (_, s) => (s['taken'] === undefined ? null : { customerId: s['taken'].customerId }),
    rows: ({ note }) => note !== null,
  },
  ticketGrades: {
    of,
    query: 'ticketGrades',
    input: (_, s) =>
      s['taken'] === undefined
        ? null
        : { ids: ['taken', 'another phone'].flatMap((n) => s[n]?.ticketId ?? []) },
  },
  searchCustomers: { of, query: 'searchCustomers', input: () => ({ text: 'paulina karet' }) },
  getCustomer: {
    of,
    query: 'getCustomer',
    input: (_, s) => (s['taken'] === undefined ? null : { customerId: s['taken'].customerId }),
  },
  // Whoever holds none is not listed, and the list is in no order: each is looked up.
  ...Object.fromEntries(
    (['technician', 'manager'] as const).map((role) => [
      `technicianLoads, the ${role}`,
      { of, query: 'technicianLoads', rows: (row, w) => row['technicianId'] === w.userOf(role) },
    ]),
  ),
  intakeOptionSettings: { of, query: 'intakeOptionSettings' },
  cancelFees: { of, query: 'cancelFees' },
  unrepairableCounts: {
    of,
    query: 'unrepairableCounts',
    input: (w) => ({ since: hourOn(w, -1) }),
    rows: (row, w) => row['technicianId'] === w.userOf('technician'),
  },
  outsideTechnicians: {
    of,
    query: 'outsideTechnicians',
    rows: (row) => row['name'] === 'Teknisi Uji',
  },
  outsideJobs: {
    of,
    query: 'outsideJobs',
    input: () => ({ ticketId: null }),
    rows: (row) => row['deviceModel'] === 'Uji 96',
  },
  outsidePayments: {
    of,
    query: 'outsidePayments',
    input: (_, s) => ({ entryIds: [s['the outside repair paid']?.entryId ?? []].flat() }),
  },
  printSettings: { of, query: 'printSettings' },
  uncollectedDays: { of, query: 'uncollectedDays' },
  lateDays: { of, query: 'lateDays' },
  storeHours: { of, query: 'storeHours' },
  storeMessages: { of, query: 'storeMessages' },
  reminderSettings: { of, query: 'reminderSettings' },
  technicianSkills: { of, query: 'technicianSkills' },
  priceList: { of, query: 'priceList', input: () => ({ text: 'Uji 57' }) },
  pricesForModels: { of, query: 'pricesForModels', input: () => model },
  priceMargin: { of, query: 'priceMargin' },
  priceMargins: { of, query: 'priceMargins', input: () => ({ since: 0 }) },
  priceParts: { of, query: 'priceParts', input: () => ({ since: 0 }) },
  pricePart: {
    of,
    query: 'pricePart',
    input: (_, s) => (priceOf(s) === null ? null : { ...priceOf(s), since: 0 }),
  },
  pricePartChoices: {
    of,
    query: 'pricePartChoices',
    input: (_, s) => (s['off the price list'] === undefined ? priceOf(s) : null),
  },
  priceGaps: {
    of,
    query: 'priceGaps',
    input: () => ({ since: 0 }),
    rows: ({ brand }) => brand === BRAND,
  },
  lastPhoneCheck: { of, query: 'lastPhoneCheck' },
  listFollowUps: {
    of,
    query: 'listFollowUps',
    input: (w) => ({ now: soon(w) + 28 * 24 * HOUR }),
  },
  listBookings: { of, query: 'listBookings', input: (w) => ({ from: hourOn(w, 0) }) },
  getBooking: {
    of,
    query: 'getBooking',
    input: (_, s) => (s['booked'] === undefined ? null : { bookingId: s['booked'].bookingId }),
  },
  bookingLink: { of, query: 'bookingLink' },
  approvalRequests: { of: 'approvals', query: 'approvalRequests' },
  'approvalRequests, mine': {
    of: 'approvals',
    query: 'approvalRequests',
    by: 'counter',
    input: () => ({ mine: true }),
  },
  'approvalRequests, on the servisan': {
    of: 'approvals',
    query: 'approvalRequests',
    input: (_, s) => (s['taken'] === undefined ? null : { targetId: s['taken'].ticketId }),
  },
  approvalRequest: {
    of: 'approvals',
    query: 'approvalRequest',
    by: 'counter',
    input: (_, s) =>
      s['third discount asked'] === undefined
        ? null
        : { requestId: s['third discount asked'].requestId },
  },
  approvalBasis: {
    of: 'approvals',
    query: 'approvalBasis',
    by: 'counter',
    input: (_, s) =>
      s['taken'] === undefined
        ? null
        : { kind: 'repair.discount', input: discount(s, 'taken', -40_000) },
  },
};

/** Both stores begin with the same settings, and with a servisan the technician holds. */
async function level<W extends TwinStore>(w: W): Promise<W> {
  await run(w, 'owner', 'setCancelFees', { beforeWork: 5_000, afterWork: 45_000, unrepairable: 0 });
  await run(w, 'owner', 'setTechnicianSkills', {
    technicians: [{ userId: w.userOf('technician'), repairTypes: ['battery'] }],
  });
  await run(w, 'owner', 'setPriceMargin', { percent: 25 });
  const link = (await w.repair('owner').query('bookingLink', {})).rows[0];
  if (link?.code == null) await run(w, 'owner', 'setBookingLink', { on: true });
  const { ticketId } = await take(w, { device: { ...PHONE, brand: 'Lainmerek', imei: null } });
  await run(w, 'technician', 'claimTicket', { ticketId });
  return levelled(w);
}

/** Reads that answer the same whatever is done in the store; `storeJobs` and `takenStoreJobs` are another store’s doing, and `workReached` is for Windows, which a practice never tells. */
const UNMOVED = [
  'searchDeviceModels',
  'findDeviceModel',
  'intakeHints',
  'nextTicketCounter',
  'storeJobs',
  'takenStoreJobs',
  'workReached',
  'limitUsesOf',
  'peopleNames',
];

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const { store } = await realStore(7501);
  const now = store.now();
  real = await shownBy(await level(store), STEPS, WATCHED);
  madeUp = await shownBy(await level(await madeUpStore(true, now)), STEPS, WATCHED);
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

test('a joined customer asked for a review once is not asked again on either record', async () => {
  const { store } = await realStore(7502);
  const now = store.now();
  for (const w of [store, await madeUpStore(true, now)]) {
    const home = async (customer: Fields): Promise<{ ticketId: string; customerId: string }> => {
      const made = await take(w, { customer, peripherals: [] });
      const id = { ticketId: made.ticketId };
      await run(w, 'technician', 'claimTicket', id);
      await run(w, 'technician', 'startWork', { ...id, beforePhotos: [w.receipt()] });
      await run(w, 'technician', 'markRepaired', {
        ...id,
        afterPhotos: [w.receipt()],
        note: 'Selesai',
      });
      await hands(w, id, 750_000, false);
      return made;
    };
    const kept = await home(CUSTOMER);
    const joined = await home({ name: 'Orang Lain', phone: '0812-1111-2222' });
    const due = async (): Promise<string[]> => {
      const tomorrow = storeDayBounds(soon(w)).start + 24 * HOUR;
      const offsetMs = 9 * HOUR;
      const today = Math.floor((tomorrow + offsetMs) / (24 * HOUR));
      const reviewDue = { days: 1, today, offsetMs };
      const { rows } = await w.repair('owner').query('listTickets', { filter: { reviewDue } });
      const ours = [kept.ticketId, joined.ticketId];
      return ours.filter((id) => rows.some((row) => row.id === id));
    };
    expect(await due()).toEqual([kept.ticketId, joined.ticketId]);
    await run(w, 'owner', 'joinCustomers', {
      customerId: joined.customerId,
      into: kept.customerId,
    });
    await run(w, 'counter', 'recordReminder', { ticketId: joined.ticketId, about: 'review' });
    expect(await due()).toEqual([]);
    await expect(
      run(w, 'counter', 'recordReminder', { ticketId: kept.ticketId, about: 'review' }),
    ).rejects.toThrow();
  }
});

test('every read of Servis and Permintaan is watched, and shows something', () => {
  const shown = new Set(Object.keys(real).map((read) => WATCHED[read]?.query));
  const queries = [...Object.keys(repairModule.queries), ...Object.keys(approvalsModule.queries)];
  expect(queries.filter((query) => !shown.has(query) && !UNMOVED.includes(query))).toEqual([]);
});
