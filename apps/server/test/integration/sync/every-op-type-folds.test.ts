// Every op type a device can push is accepted and folded on real PostgreSQL.
//
// Appliers run on every phone (SQLite) and on the server, inside the push transaction. An applier
// that writes something Postgres refuses (a 32-bit column, a malformed uuid, a missing row it
// expected) fails the whole push, and the device re-sends the same batch forever. Each module's
// registration suite pushes a journey, but those journeys are picked by hand: before this file,
// eight of the fourteen repair op types had never folded on Postgres in any test.
//
// So the list of samples below is checked against the registered modules. A new op type fails
// here until it has a sample that the server accepts and folds. The samples form legal journeys,
// so they also pass every type's rule: a rule that refuses ordinary shop work fails here too.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { shopBarcode } from '@bolusi/modules/inventory';
import { bookingCodeFor, formatTicketNumber, statusCodeFor } from '@bolusi/modules/repair';
import { orderCodeFor } from '@bolusi/modules/sales';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { findUnits } from '@bolusi/core';
import {
  REPORT_DRILLS,
  REPORTS,
  type MediaRef,
  storeDayBounds,
  type ReportId,
  type ReportReq,
  type ReportRes,
  type SignedOperation,
  DEFAULT_STORE_WEEK,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import { runReport } from '../../../src/reports/reports.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, seedUser, seedWorld, provenIdentity } from '../oplog/helpers.js';

/** A status link as a phone makes it: a nonce and the code it gives this servisan. */
function statusLink(world: ChainWorld, ticketId: string): { code: string; nonce: string } {
  const nonce = '0123456789abcdef'.repeat(2);
  const owner = { tenantId: world.tenantId, storeId: world.storeId, ticketId };
  return { code: statusCodeFor(owner, nonce, (data) => serverCryptoPort.sha256(data)), nonce };
}

/** A reseller's order link as a phone makes it: a nonce and the code it gives this customer. */
function orderLink(world: ChainWorld, customerId: string): { code: string; nonce: string } {
  const nonce = 'fedcba9876543210'.repeat(2);
  const owner = { tenantId: world.tenantId, storeId: world.storeId, customerId };
  return { code: orderCodeFor(owner, nonce, (data) => serverCryptoPort.sha256(data)), nonce };
}

/**
 * Built by the server itself (conflict detection; whose goods a Titip jual movement was; a reseller's order and "Setuju" from their link,
 * routes/public-order.ts, folded in public-order.test.ts; a customer's ask for a booking,
 * routes/public-booking.ts; an automatic WhatsApp message that did not go out, folded in
 * whatsapp-automatic.test.ts; a day's bank fee, folded in bank-fees.test.ts; a phone another store
 * has again after giving it back, folded in system-writes.test.ts); a device that pushes it is refused.
 */
const SERVER_WRITTEN = new Set([
  'platform.conflict_detected',
  'sales.quote_ordered',
  'sales.quote_agreed',
  'inventory.stock_owned',
  'repair.booking_requested',
  'repair.message_failed',
  'money.bank_fee_recorded',
  'repair.store_job_withdrawn',
]);

/** The store's answers to an ask only the server writes: folded in public-booking.test.ts. */
const ANSWERS_SERVER_WRITTEN = ['repair.booking_proposed', 'repair.booking_confirmed'];

/** The store's booking page as a phone makes it. */
function bookingPage(world: ChainWorld): { code: string; nonce: string } {
  const nonce = '89abcdef01234567'.repeat(2);
  return { code: bookingCodeFor(world, nonce, (data) => serverCryptoPort.sha256(data)), nonce };
}

let db: Kysely<DB>;
let appForTenant: ForTenant;
let closeDb: (() => Promise<void>) | undefined;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

/** What the store owes the Titip jual supplier for a piece that left (harga setor). */
const CONSIGNED_PAYOUT = 12_000;

const RELEASED_AT = 1_726_000_000_000 + 46 * 86_400_000;
/** Lepas HP and what follows it: the journey's last ops, judged on that day. */
const RELEASED_OPS = 4;

/** Recorded in the command of the change just before it, though the two are no unit. */
const WITH_PREVIOUS: ReadonlySet<string> = new Set([
  'repair.store_job_sent',
  'repair.store_job_taken',
]);

/**
 * Signs the journey as a device would: the ops of one unit (core module/op-units.ts) come from one
 * command, so they carry its one stamp.
 */
function signAsCommands(builder: ChainBuilder, specs: OpSpec[]): SignedOperation[] {
  const unitOf = resolveDeps({ forTenant: appForTenant }).opRegistry.unitOf;
  const follows = new Set<number>();
  const units = findUnits(
    specs.map((spec) => ({
      type: spec.type,
      entityId: spec.entityId ?? '',
      payload: spec.payload ?? {},
    })),
    unitOf,
  );
  for (const unit of units) {
    for (let index = unit.start + 1; index <= unit.end; index += 1) follows.add(index);
  }
  const ops: SignedOperation[] = [];
  specs.forEach((spec, index) => {
    const previous = ops[index - 1];
    ops.push(
      builder.append(
        (follows.has(index) || WITH_PREVIOUS.has(spec.type)) && previous !== undefined
          ? { ...spec, timestamp: previous.timestamp }
          : withPaidMonth(withTrip(withCountTime(spec, ops), ops), previous),
      ),
    );
  });
  return ops;
}

/**
 * A cash adjustment names when its count was made, and a drawer's opening money is recorded in the
 * count's own command: known only once the count is signed.
 */
function withCountTime(spec: OpSpec, signed: readonly SignedOperation[]): OpSpec {
  const payload = spec.payload as { countId?: string; countedAt?: number } | undefined;
  const count = signed.find((op) => op.entityId === payload?.countId);
  if (spec.type === 'money.drawer_opened' && count !== undefined) {
    return { ...spec, timestamp: count.timestamp };
  }
  if (spec.type !== 'money.cash_adjusted' || payload?.countedAt !== 0) return spec;
  return { ...spec, payload: { ...payload, countedAt: count?.timestamp } };
}

/** A monthly cost's month is settled in the command that recorded its cost, just before it. */
function withPaidMonth(spec: OpSpec, previous: SignedOperation | undefined): OpSpec {
  const entryId = (spec.payload as { entryId?: string | null } | undefined)?.entryId;
  if (spec.type !== 'money.recurring_cost_settled' || entryId == null) return spec;
  if (previous?.entityId !== entryId) throw new Error('the cost of a month comes just before it');
  return { ...spec, timestamp: previous.timestamp };
}

/** A return names the trip it ends, and what its technician asks names that return: ids of signed ops. */
function withTrip(spec: OpSpec, signed: readonly SignedOperation[]): OpSpec {
  const last = (type: string) =>
    signed.filter((op) => op.type === type && op.entityId === spec.entityId).at(-1)?.id;
  const payload = spec.payload as { trip?: string };
  if (spec.type === 'repair.outside_priced') {
    return { ...spec, payload: { ...payload, jobId: last('repair.device_came_back') } };
  }
  if (spec.type !== 'repair.device_came_back' || payload.trip === undefined) return spec;
  return { ...spec, payload: { ...payload, trip: last('repair.device_sent_out') } };
}

function productionDeps(now = 1_726_010_000_000): OplogPipelineDeps {
  // A few hours after the journey: a handover undo is held to the day by when the server got it.
  const deps = resolveDeps({ forTenant: appForTenant, now: () => now });
  return {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
  appForTenant = forTenantOn(db);
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000c${n.toString(16).padStart(4, '0')}`;

/** The bank account the seeded missing deposits went into. */
const MISSING_BANK = `account:${id(0x7a2)}`;

/** A colleague who asks for approvals; only someone else may answer them. */
const ASKER = id(0x5ff);

/** A second store of the business: the journey's transfers go to it, and one comes from it. */
const OTHER_STORE = id(0x700);
/** Sent from OTHER_STORE by a device the journey does not include, so it is seeded. */
const INCOMING_TRANSFER = id(0x701);
/** Another phone OTHER_STORE sent here to repair, by a device not in the journey: seeded. */
const INCOMING_PHONE = id(0x707);
/** Asked of this store by OTHER_STORE's device, which the journey does not include: seeded. */
const DECLINED_REQUEST = id(0x731);
const ANSWERED_REQUEST = id(0x732);
/** The business's Gudang, which the store pays for parts it sent (Bayar ke Gudang). */
const GUDANG_STORE = id(0x7f0);

/** One legal journey per module, in push order, touching every op type a device can push. */
function journey(world: ChainWorld): OpSpec[] {
  const photo = (n: number): MediaRef => ({
    mediaId: id(0x100 + n),
    sha256: 'd'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: 1_726_000_000_000,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  });
  /** The resi of the supplier return: noted on the return, and the proof of its shipping cost. */
  const resiPhoto: MediaRef = { ...photo(40), sha256: 'e'.repeat(64) };
  const customer = id(1);
  const ticket = id(2);
  const cancelledTicket = id(3);
  const usedBattery = id(0x9fb);
  const lostTicket = id(0x2e0);
  const claimTicket = id(0x2e4);
  const hopelessTicket = id(0x2e6);
  const outsideTicket = id(0x2e8);
  const storeTicket = id(0x2ec);
  const note = id(4);
  const screen = {
    item: 'screen',
    label: null,
    warrantyDays: 7,
    needsVideo: false,
    grade: { item: 'original', label: null },
  };
  const part = id(8);
  const category = id(9);
  const goods = id(0x90a);
  // A part drawn for the servisan while it is being worked on, and the unused one put back.
  const partsUsed = (): OpSpec[] => {
    const use = { kind: 'repair_ticket', id: ticket, label: formatTicketNumber(world.deviceId, 1) };
    const forWork = { kind: 'shop_work', id: id(0x3a1), label: 'Lem dan alat servis' };
    const movement = (n: number, type: string, payload: Record<string, unknown>): OpSpec => ({
      type,
      entityType: 'inventory_movement',
      entityId: id(0x300 + n),
      payload,
    });
    const lcdFields = [
      { id: 'hp', label: 'HP', kind: 'phones', options: [] },
      { id: 'q', label: 'Kualitas', kind: 'one', options: ['Original', 'OEM'] },
    ];
    return [
      {
        type: 'inventory.category_added',
        entityType: 'inventory_category',
        entityId: category,
        storeId: null,
        payload: { name: 'LCD', isPart: true, fields: lcdFields, nameFormat: 'LCD {HP}' },
      },
      {
        type: 'inventory.category_edited',
        entityType: 'inventory_category',
        entityId: category,
        storeId: null,
        payload: {
          name: 'LCD',
          isPart: true,
          fields: lcdFields,
          nameFormat: 'LCD {HP} {Kualitas}',
          archived: false,
        },
      },
      {
        type: 'inventory.category_added',
        entityType: 'inventory_category',
        entityId: goods,
        storeId: null,
        payload: { name: 'Aksesori', isPart: false, fields: [], nameFormat: 'Aksesori' },
      },
      {
        type: 'inventory.item_added',
        entityType: 'inventory_item',
        entityId: part,
        storeId: null,
        payload: {
          name: 'LCD Samsung Galaxy A14 Original',
          nameAuto: true,
          code: null,
          barcode: '8991234567890',
          categoryId: category,
          values: { q: ['Original'] },
          tags: ['laris'],
          fits: [{ brand: 'Samsung', model: 'Galaxy A14' }],
        },
      },
      {
        type: 'inventory.item_edited',
        entityType: 'inventory_item',
        entityId: part,
        storeId: null,
        payload: {
          name: 'LCD Samsung A14',
          nameAuto: false,
          code: 'LCD-A14',
          barcode: null,
          // Sold over the counter as goods, whose category's warranty covers it (Klaim garansi).
          categoryId: goods,
          values: {},
          tags: [],
          fits: [
            { brand: 'Samsung', model: 'Galaxy A14' },
            { brand: '', model: 'A14 5G' },
          ],
          archived: false,
        },
      },
      movement(1, 'inventory.stock_counted', { itemId: part, counted: 3, expected: 0, note: null }),
      // Harga modal awal on that count: the part has no buy price here yet.
      {
        type: 'inventory.opening_cost_set',
        entityType: 'inventory_cost',
        entityId: id(0x301),
        payload: { itemId: part, unitCost: 150_000 },
      },
      { ...movement(2, 'inventory.item_taken', { itemId: part, qty: 2, use }), schemaVersion: 1 },
      {
        ...movement(3, 'inventory.item_put_back', { itemId: part, qty: 1, use }),
        schemaVersion: 3,
      },
      // Glue taken for work, and put back unused: no servisan named, the take names itself.
      {
        ...movement(0xa1, 'inventory.item_taken', { itemId: part, qty: 1, use: forWork }),
        schemaVersion: 2,
      },
      {
        ...movement(0xa2, 'inventory.item_put_back', { itemId: part, qty: 1, use: forWork }),
        schemaVersion: 4,
      },
      {
        type: 'inventory.minimum_set',
        entityType: 'inventory_minimum',
        entityId: part,
        payload: { minimum: 4 },
      },
      {
        type: 'inventory.minimum_set',
        entityType: 'inventory_minimum',
        entityId: part,
        payload: { minimum: null },
      },
      // Perlu dipesan: a supplier's arrival days, how often this store orders, the part's source.
      {
        type: 'inventory.arrival_days_set',
        entityType: 'inventory_arrival_days',
        entityId: id(0x600),
        payload: { sourceKind: 'supplier', days: 10 },
      },
      {
        type: 'inventory.order_every_set',
        entityType: 'inventory_order_every',
        entityId: world.storeId,
        payload: { days: 21 },
      },
      {
        type: 'inventory.reorder_source_set',
        entityType: 'inventory_reorder_source',
        entityId: part,
        payload: { source: { kind: 'supplier', id: id(0x600) } },
      },
    ];
  };
  /** A supplier, an order drafted, edited and placed, a delivery and the stock it brings in; then
   *  a second order cancelled; a bill recorded on the first and corrected, and one voided. Uses the
   *  part above. */
  const purchasing = (): OpSpec[] => {
    const supplier = id(0x600);
    const order = id(0x601);
    const dropped = id(0x602);
    const receipt = id(0x603);
    const lines = [{ itemId: part, name: 'LCD Samsung A14', qty: 3 }];
    const orderOp = (type: string, entityId: string, payload: Record<string, unknown>): OpSpec => ({
      type,
      entityType: 'purchasing_order',
      entityId,
      payload,
    });
    // v2: a line may be written in packs.
    const billOp = (type: string, entityId: string, payload: Record<string, unknown>): OpSpec => ({
      type,
      entityType: 'purchasing_bill',
      entityId,
      schemaVersion: type === 'purchasing.bill_voided' ? 1 : 3,
      payload,
    });
    // v2: the money side is recorded first, and the payment requires it.
    const payOp = (type: string, entityId: string, payload: Record<string, unknown>): OpSpec => ({
      type,
      entityType: 'purchasing_payment',
      entityId,
      schemaVersion: 2,
      payload,
    });
    const payoutOp = (
      type: string,
      entityId: string,
      payload: Record<string, unknown>,
    ): OpSpec => ({
      type,
      entityType: 'money_entry',
      entityId,
      schemaVersion: 2,
      payload,
    });
    const ownerPayoutOp = (
      type: string,
      entityId: string,
      payload: Record<string, unknown>,
    ): OpSpec => ({ type, entityType: 'money_owner_entry', entityId, payload });
    const payment = {
      supplierId: supplier,
      billId: id(0x610),
      amount: 100_000,
      reference: null,
      note: 'DP nota',
    };
    const bill = {
      supplierId: supplier,
      orderId: order,
      supplierRef: 'INV-889',
      billedOn: 1_726_000_000_000,
      dueOn: 1_727_000_000_000,
      charges: 25_000,
      discount: 5_000,
      note: null,
      lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 2, unitPrice: 350_000 }],
    };
    return [
      {
        type: 'purchasing.supplier_added',
        entityType: 'purchasing_supplier',
        entityId: supplier,
        storeId: null,
        payload: { name: 'Sumber Jaya', phone: '0812 3456 7890', note: null },
      },
      {
        type: 'purchasing.supplier_edited',
        entityType: 'purchasing_supplier',
        entityId: supplier,
        storeId: null,
        payload: {
          name: 'Sumber Jaya Sorong',
          phone: '0812 3456 7890',
          note: 'Buka jam 9',
          archived: false,
        },
      },
      // Seven days of warranty on what it delivers, and a month on this part.
      {
        type: 'purchasing.supplier_warranty_set',
        entityType: 'purchasing_supplier',
        entityId: supplier,
        storeId: null,
        payload: { days: 7 },
      },
      {
        type: 'purchasing.item_warranty_set',
        entityType: 'purchasing_item_warranty',
        entityId: part,
        storeId: null,
        payload: { days: 30 },
      },
      orderOp('purchasing.order_drafted', order, {
        orderNumber: `PO-${formatTicketNumber(world.deviceId, 1)}`,
        supplierId: supplier,
        note: null,
        lines,
      }),
      orderOp('purchasing.order_edited', order, { supplierId: supplier, note: 'Original', lines }),
      orderOp('purchasing.order_placed', order, {}),
      // The supplier's nota, photographed while receiving.
      orderOp('purchasing.nota_photographed', order, { photo: photo(30) }),
      {
        type: 'purchasing.order_received',
        entityType: 'purchasing_receipt',
        entityId: receipt,
        payload: { orderId: order, note: null, lines: [{ itemId: part, qty: 2 }] },
      },
      // The supplier's own words for the part, kept by that receipt.
      {
        type: 'purchasing.supplier_words_kept',
        entityType: 'purchasing_supplier',
        entityId: supplier,
        storeId: null,
        payload: { words: [{ word: 'lcd a14 ori', itemId: part }] },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x604),
        payload: {
          itemId: part,
          qty: 2,
          source: {
            kind: 'purchase_receipt',
            id: receipt,
            label: `PO-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      // What a piece of that delivery cost: keyed to the movement, read only with read_cost.
      {
        type: 'inventory.stock_costed',
        entityType: 'inventory_cost',
        entityId: id(0x604),
        payload: { itemId: part, unitCost: 185_000 },
      },
      // A second delivery recorded by mistake, voided by an owner: its part leaves stock again.
      {
        type: 'purchasing.order_received',
        entityType: 'purchasing_receipt',
        entityId: id(0x607),
        payload: { orderId: order, note: null, lines: [{ itemId: part, qty: 1 }] },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x608),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'purchase_receipt',
            id: id(0x607),
            label: `PO-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      {
        type: 'inventory.receipt_reversed',
        entityType: 'inventory_movement',
        entityId: id(0x609),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'purchase_receipt',
            id: id(0x607),
            label: `PO-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      {
        type: 'purchasing.receipt_voided',
        entityType: 'purchasing_receipt',
        entityId: id(0x607),
        payload: { reason: 'Salah pesanan' },
      },
      // One of them set aside as damaged, and an owner bringing it back.
      {
        type: 'inventory.stock_damaged',
        entityType: 'inventory_movement',
        entityId: id(0x605),
        schemaVersion: 2,
        payload: { itemId: part, qty: 1, note: 'Layar bergaris', cause: 'store' },
      },
      // The owner's word: it came faulty from the supplier.
      {
        type: 'inventory.rusak_cause_changed',
        entityType: 'inventory_movement',
        entityId: id(0x605),
        payload: { cause: 'supplier' },
      },
      {
        type: 'inventory.rusak_restored',
        entityType: 'inventory_movement',
        entityId: id(0x606),
        payload: { itemId: part, qty: 1, note: 'Masih bagus' },
      },
      orderOp('purchasing.order_drafted', dropped, {
        orderNumber: `PO-${formatTicketNumber(world.deviceId, 2)}`,
        supplierId: supplier,
        note: null,
        lines,
      }),
      orderOp('purchasing.order_cancelled', dropped, { reason: 'Salah supplier' }),
      billOp('purchasing.bill_recorded', id(0x610), {
        billNumber: `TG-${formatTicketNumber(world.deviceId, 1)}`,
        ...bill,
      }),
      billOp('purchasing.bill_edited', id(0x610), { ...bill, charges: 15_000, dueOn: null }),
      billOp('purchasing.bill_recorded', id(0x611), {
        billNumber: `TG-${formatTicketNumber(world.deviceId, 2)}`,
        ...bill,
        supplierRef: 'INV-890',
        orderId: null,
      }),
      billOp('purchasing.bill_voided', id(0x611), { reason: 'Nota dobel' }),
      // A nota still owed when the store started on Bolusi: no parts, owed as it is. Another
      // supplier's, so the payments below still meet the bills they were made for.
      {
        type: 'purchasing.supplier_added',
        entityType: 'purchasing_supplier',
        entityId: id(0x613),
        storeId: null,
        payload: { name: 'Toko Lama', phone: null, note: null },
      },
      {
        type: 'purchasing.opening_bill_recorded',
        entityType: 'purchasing_bill',
        entityId: id(0x612),
        payload: {
          billNumber: `TG-${formatTicketNumber(world.deviceId, 3)}`,
          supplierId: id(0x613),
          supplierRef: 'LAMA-1',
          billedOn: Date.UTC(2026, 9, 1),
          dueOn: null,
          amount: 750_000,
          note: null,
        },
      },
      // Paid from the drawer and cancelled (each with the ledger's side), then from the owner.
      payoutOp('money.supplier_paid', id(0x620), { amount: payment.amount, account: 'cash' }),
      payOp('purchasing.supplier_paid', id(0x620), { ...payment, source: 'cash' }),
      payoutOp('money.supplier_payment_voided', id(0x620), { reason: 'Salah ketik' }),
      payOp('purchasing.supplier_payment_voided', id(0x620), { reason: 'Salah ketik' }),
      // From the owner's own money: the owners' book, and cancelled there too.
      ownerPayoutOp('money.owner_supplier_paid', id(0x623), {
        amount: payment.amount,
        account: 'owner_capital',
      }),
      payOp('purchasing.supplier_paid', id(0x623), { ...payment, source: 'owner', billId: null }),
      ownerPayoutOp('money.owner_supplier_payment_voided', id(0x623), { reason: 'Salah ketik' }),
      payOp('purchasing.supplier_payment_voided', id(0x623), { reason: 'Salah ketik' }),
      ownerPayoutOp('money.owner_supplier_paid', id(0x621), {
        amount: payment.amount,
        account: 'owner_capital',
      }),
      payOp('purchasing.supplier_paid', id(0x621), { ...payment, source: 'owner', billId: null }),
      // Paid to the Gudang from the drawer and cancelled, each beside its money.
      payoutOp('money.gudang_paid', id(0x622), { amount: 150_000, account: 'cash' }),
      {
        type: 'purchasing.gudang_paid',
        entityType: 'purchasing_gudang_payment',
        entityId: id(0x622),
        payload: {
          gudangId: GUDANG_STORE,
          amount: 150_000,
          source: 'cash',
          reference: null,
          note: null,
        },
      },
      payoutOp('money.gudang_payment_voided', id(0x622), { reason: 'Salah ketik' }),
      {
        type: 'purchasing.gudang_payment_voided',
        entityType: 'purchasing_gudang_payment',
        entityId: id(0x622),
        payload: { gudangId: GUDANG_STORE, reason: 'Salah ketik' },
      },
      // And from the owner's own money, in the owners' book, then cancelled.
      ownerPayoutOp('money.owner_gudang_paid', id(0x624), {
        amount: 50_000,
        account: 'owner_capital',
      }),
      {
        type: 'purchasing.gudang_paid',
        entityType: 'purchasing_gudang_payment',
        entityId: id(0x624),
        payload: {
          gudangId: GUDANG_STORE,
          amount: 50_000,
          source: 'owner',
          reference: null,
          note: null,
        },
      },
      ownerPayoutOp('money.owner_gudang_payment_voided', id(0x624), { reason: 'Salah ketik' }),
      {
        type: 'purchasing.gudang_payment_voided',
        entityType: 'purchasing_gudang_payment',
        entityId: id(0x624),
        payload: { gudangId: GUDANG_STORE, reason: 'Salah ketik' },
      },
      // Paid well ahead from the owner's own money, then part of that credit given back into the
      // drawer: Kas counts it.
      ownerPayoutOp('money.owner_supplier_paid', id(0x625), {
        amount: 1_000_000,
        account: 'owner_capital',
      }),
      payOp('purchasing.supplier_paid', id(0x625), {
        ...payment,
        amount: 1_000_000,
        source: 'owner',
        billId: null,
      }),
      {
        ...payoutOp('money.supplier_refunded', id(0x626), { amount: 100_000, account: 'cash' }),
        schemaVersion: 1,
      },
      {
        type: 'purchasing.supplier_refunded',
        entityType: 'purchasing_refund',
        entityId: id(0x626),
        payload: {
          supplierId: supplier,
          amount: 100_000,
          account: 'cash',
          reference: null,
          note: null,
        },
      },
      // Two sent back to the supplier: one refused back into stock, one credited on the bill.
      {
        type: 'purchasing.return_sent',
        entityType: 'purchasing_return',
        entityId: id(0x630),
        payload: {
          returnNumber: `RT-${formatTicketNumber(world.deviceId, 1)}`,
          supplierId: supplier,
          orderId: order,
          reason: 'Layar bergaris',
          lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 2, place: 'stock' }],
        },
      },
      {
        type: 'inventory.stock_returned',
        entityType: 'inventory_movement',
        entityId: id(0x631),
        payload: {
          itemId: part,
          qty: 2,
          place: 'stock',
          sink: {
            kind: 'supplier_return',
            id: id(0x630),
            label: `RT-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      {
        type: 'purchasing.return_tracked',
        entityType: 'purchasing_return_tracking',
        entityId: id(0x630),
        payload: { courier: 'JNE', resi: 'JP1234567890', photo: resiPhoto },
      },
      {
        type: 'purchasing.return_settled',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x632),
        payload: {
          returnId: id(0x630),
          outcome: 'refused',
          note: null,
          lines: [{ itemId: part, qty: 1 }],
        },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x633),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'return_refused',
            id: id(0x632),
            label: `RT-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      {
        type: 'purchasing.return_settled',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x634),
        payload: {
          returnId: id(0x630),
          outcome: 'credited',
          note: null,
          lines: [{ itemId: part, qty: 1 }],
        },
      },
      {
        type: 'purchasing.supplier_credited',
        entityType: 'purchasing_credit',
        entityId: id(0x634),
        payload: {
          supplierId: supplier,
          billId: id(0x610),
          returnId: id(0x630),
          amount: 350_000,
          reference: 'CN-7',
          note: null,
        },
      },
      // The credit note was wrong: voided with its result, so that part is out at the supplier again.
      {
        type: 'purchasing.return_settlement_voided',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x634),
        payload: { reason: 'Nominal salah' },
      },
      {
        type: 'purchasing.supplier_credit_voided',
        entityType: 'purchasing_credit',
        entityId: id(0x634),
        payload: { reason: 'Nominal salah' },
      },
      // The refusal was wrong too: what it brought back leaves again, then the answer is undone.
      {
        type: 'inventory.receipt_reversed',
        entityType: 'inventory_movement',
        entityId: id(0x635),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'return_refused',
            id: id(0x632),
            label: `RT-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      {
        type: 'purchasing.return_answer_voided',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x632),
        payload: { reason: 'Ternyata diganti' },
      },
      // The other part was never billed, which brought nothing in: undone without a stock change.
      {
        type: 'purchasing.return_settled',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x635),
        schemaVersion: 2,
        payload: {
          returnId: id(0x630),
          outcome: 'unbilled',
          note: null,
          lines: [{ itemId: part, qty: 1 }],
        },
      },
      {
        type: 'purchasing.return_answer_voided',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x635),
        schemaVersion: 2,
        payload: { reason: 'Ternyata diganti', unbilled: true },
      },
      // The return itself was a mistake: all of it is back.
      {
        type: 'purchasing.return_settled',
        entityType: 'purchasing_return_settlement',
        entityId: id(0x636),
        schemaVersion: 3,
        payload: {
          returnId: id(0x630),
          outcome: 'cancelled',
          note: 'Salah barang',
          lines: [{ itemId: part, qty: 2 }],
        },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x637),
        payload: {
          itemId: part,
          qty: 2,
          source: {
            kind: 'return_cancelled',
            id: id(0x636),
            label: `RT-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
    ];
  };
  /** A transfer sent and cancelled, one sent and settled back, and one from the other store that
   *  arrives here: each with the stock it moves. Uses the part above. */
  const transfers = (): OpSpec[] => {
    const lines = [{ itemId: part, name: 'LCD Samsung A14', qty: 1 }];
    const sent = (n: number, entityId: string): OpSpec[] => {
      const transferNumber = `TR-${formatTicketNumber(world.deviceId, n)}`;
      return [
        {
          type: 'inventory.transfer_sent',
          entityType: 'inventory_transfer',
          entityId,
          payload: { transferNumber, toStoreId: OTHER_STORE, note: null, lines },
        },
        {
          type: 'inventory.stock_sent',
          entityType: 'inventory_movement',
          entityId: id(0x710 + n),
          payload: {
            itemId: part,
            qty: 1,
            sink: { kind: 'transfer', id: entityId, label: transferNumber, toStoreId: OTHER_STORE },
          },
        },
      ];
    };
    const cancelled = id(0x702);
    const settled = id(0x703);
    const settlement = id(0x704);
    const arrival = id(0x705);
    return [
      ...sent(1, cancelled),
      {
        type: 'inventory.transfer_cancelled',
        entityType: 'inventory_transfer',
        entityId: cancelled,
        payload: { toStoreId: OTHER_STORE, reason: 'Salah toko' },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x720),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'transfer_cancel',
            id: cancelled,
            label: `TR-${formatTicketNumber(world.deviceId, 1)}`,
          },
        },
      },
      ...sent(2, settled),
      // It answers what the other store asked for; another ask it declines.
      {
        type: 'inventory.stock_request_answered',
        entityType: 'inventory_stock_request',
        entityId: ANSWERED_REQUEST,
        payload: { toStoreId: OTHER_STORE, transferId: settled },
      },
      {
        type: 'inventory.stock_request_declined',
        entityType: 'inventory_stock_request',
        entityId: DECLINED_REQUEST,
        payload: { toStoreId: OTHER_STORE, reason: 'Stok juga habis' },
      },
      // This store asks the other for a part, then takes it back.
      {
        type: 'inventory.stock_requested',
        entityType: 'inventory_stock_request',
        entityId: id(0x730),
        payload: { fromStoreId: OTHER_STORE, note: null, lines: [{ itemId: part, qty: 2 }] },
      },
      {
        type: 'inventory.stock_request_withdrawn',
        entityType: 'inventory_stock_request',
        entityId: id(0x730),
        payload: { fromStoreId: OTHER_STORE },
      },
      {
        type: 'inventory.transfer_tracked',
        entityType: 'inventory_transfer_tracking',
        entityId: settled,
        payload: {
          toStoreId: OTHER_STORE,
          carrier: 'JNE Cargo',
          resi: 'JNE0098812345',
          boxes: 2,
          expectedOn: Date.UTC(2026, 11, 15) - 9 * 3_600_000,
        },
      },
      {
        type: 'inventory.transfer_settled',
        entityType: 'inventory_transfer_settlement',
        entityId: settlement,
        payload: {
          transferId: settled,
          toStoreId: OTHER_STORE,
          reason: null,
          lines: [{ itemId: part, outcome: 'back', qty: 1 }],
        },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x721),
        payload: {
          itemId: part,
          qty: 1,
          source: {
            kind: 'transfer_settlement',
            id: settlement,
            label: `TR-${formatTicketNumber(world.deviceId, 2)}`,
          },
        },
      },
      {
        type: 'inventory.transfer_received',
        entityType: 'inventory_transfer_arrival',
        entityId: arrival,
        payload: {
          transferId: INCOMING_TRANSFER,
          fromStoreId: OTHER_STORE,
          note: null,
          lines: [{ itemId: part, qty: 1 }],
        },
      },
      {
        type: 'inventory.stock_received',
        entityType: 'inventory_movement',
        entityId: id(0x722),
        payload: {
          itemId: part,
          qty: 1,
          source: { kind: 'transfer_arrival', id: arrival, label: 'TR-B0B-0001' },
        },
      },
      // Recorded at the wrong store: its part leaves stock again and an owner here voids it.
      {
        type: 'inventory.receipt_reversed',
        entityType: 'inventory_movement',
        entityId: id(0x723),
        payload: {
          itemId: part,
          qty: 1,
          source: { kind: 'transfer_arrival', id: arrival, label: 'TR-B0B-0001' },
        },
      },
      {
        type: 'inventory.transfer_arrival_voided',
        entityType: 'inventory_transfer_arrival',
        entityId: arrival,
        payload: { fromStoreId: OTHER_STORE, reason: 'Salah toko' },
      },
      // It came in broken, reported to the sending store, and then taken back.
      {
        type: 'inventory.transfer_damage_reported',
        entityType: 'inventory_transfer_damage',
        entityId: id(0x724),
        payload: {
          transferId: INCOMING_TRANSFER,
          fromStoreId: OTHER_STORE,
          note: 'Dus penyok',
          photo: photo(60),
          lines: [{ itemId: part, qty: 1 }],
        },
      },
      {
        type: 'inventory.transfer_damage_withdrawn',
        entityType: 'inventory_transfer_damage',
        entityId: id(0x724),
        payload: { transferId: INCOMING_TRANSFER, fromStoreId: OTHER_STORE },
      },
    ];
  };
  /** The current version, with the repair types picked at intake (none when left out). */
  const opened = (
    ticketId: string,
    ticketNumber: string,
    lineId: string,
    repairTypes: readonly object[] = [],
  ): OpSpec => ({
    type: 'repair.ticket_opened',
    entityType: 'repair_ticket',
    entityId: ticketId,
    schemaVersion: 6,
    payload: {
      repairTypes,
      claimOf: null,
      ownershipVideo: null,
      ticketNumber,
      customerId: customer,
      device: { brand: 'Samsung', model: 'A14', color: 'Hitam', imei: null, passcode: null },
      complaint: 'Layar retak',
      intakeNotes: '',
      checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
      peripherals: [{ item: 'charger', label: null }],
      estimatedReadyAt: 1_726_200_000_000,
      quoteLines: [{ lineId, kind: 'part', description: 'LCD', amount: 650_000, itemId: null }],
      // Every angle the store asks for (the six defaults): the server checks them too.
      photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot, i) => ({
        slot,
        label: null,
        ref: photo(i === 0 ? 1 : i === 1 ? 2 : 20 + i),
      })),
    },
  });
  /** An opname counted on the device and on a sheet, a part sent back and recounted by a
   *  colleague, approved with its adjustment; then a second opname cancelled. Uses the part above. */
  const opname = (): OpSpec[] => {
    const first = id(0x800);
    const second = id(0x801);
    const opnameNumber = `SO-${formatTicketNumber(world.deviceId, 1)}`;
    const onOpname = (
      type: string,
      payload: Record<string, unknown>,
      entityId = first,
    ): OpSpec => ({
      type,
      entityType: 'inventory_opname',
      entityId,
      payload,
    });
    // The colleague's recount, stamped after the ask (the rule wants a recount made after it).
    const recountedAt = 1_726_005_000_000;
    const counted = (n: number, counted: number, userId?: string, rusak = false): OpSpec => ({
      type: 'inventory.opname_counted',
      entityType: 'inventory_opname_count',
      entityId: id(0x810 + n),
      ...(userId === undefined ? {} : { userId, timestamp: recountedAt }),
      payload: {
        opnameId: first,
        itemId: part,
        counted,
        sheetId: null,
        countedAt: null,
        ...(rusak ? { rusak: true } : {}),
      },
    });
    return [
      onOpname('inventory.opname_started', { opnameNumber, categoryIds: null, note: null }),
      {
        type: 'inventory.opname_sheet_printed',
        entityType: 'inventory_opname_sheet',
        entityId: id(0x802),
        payload: { opnameId: first },
      },
      {
        type: 'inventory.opname_sheet_photographed',
        entityType: 'inventory_opname_sheet',
        entityId: id(0x802),
        payload: { opnameId: first, photo: photo(31) },
      },
      counted(1, 4),
      onOpname('inventory.opname_submitted', {}),
      onOpname('inventory.opname_recount_asked', {
        lines: [{ itemId: part, fromUser: world.userId }],
        note: 'Cek rak belakang',
      }),
      counted(2, 6, ASKER),
      // Its Rusak box, counted empty: nothing there to adjust.
      counted(3, 0, ASKER, true),
      onOpname('inventory.opname_submitted', {}),
      onOpname('inventory.opname_approved', { missingAsZero: false, note: null, adjusted: 1 }),
      {
        type: 'inventory.opname_stock_adjusted',
        entityType: 'inventory_movement',
        entityId: id(0x820),
        payload: {
          itemId: part,
          opnameId: first,
          label: opnameNumber,
          counted: 6,
          expected: 5,
          // As of the colleague's count.
          countedAt: recountedAt,
        },
      },
      onOpname(
        'inventory.opname_started',
        {
          opnameNumber: `SO-${formatTicketNumber(world.deviceId, 2)}`,
          categoryIds: null,
          note: null,
        },
        second,
      ),
      onOpname('inventory.opname_rejected', { note: 'Salah mulai' }, second),
    ];
  };
  /** Discount requests on the open second servisan: one line (650.000) until the third applies. */
  const approvals = (): OpSpec[] => {
    const approvedAt = 1_726_004_000_000;
    const line = {
      ticketId: cancelledTicket,
      kind: 'discount',
      description: 'Diskon langganan',
      amount: -10_000,
      reason: 'Langganan',
      customerAgreed: false,
    };
    const asked = (n: number): OpSpec => ({
      type: 'approvals.request_made',
      entityType: 'approval_request',
      entityId: id(n),
      userId: ASKER,
      payload: {
        kind: 'repair.discount',
        target: { entityType: 'repair_ticket', entityId: cancelledTicket },
        input: line,
        amount: 10_000,
        reason: 'Langganan',
        basis: `received|in_store|650000|1|${customer}`,
      },
    });
    const answered = (type: string, n: number, userId = world.userId): OpSpec => ({
      type,
      entityType: 'approval_request',
      entityId: id(n),
      userId,
      payload: type === 'approvals.request_withdrawn' ? {} : { note: null },
    });
    return [
      asked(0x500),
      answered('approvals.request_rejected', 0x500),
      asked(0x501),
      answered('approvals.request_withdrawn', 0x501, ASKER),
      asked(0x502),
      // The decision, as the approver's in the same command, on a line named after the request.
      { ...answered('approvals.request_approved', 0x502), timestamp: approvedAt },
      {
        timestamp: approvedAt,
        type: 'repair.quote_changed',
        entityType: 'repair_ticket',
        entityId: cancelledTicket,
        schemaVersion: 2,
        payload: {
          lineId: id(0x502),
          kind: 'discount',
          description: 'Diskon langganan',
          amount: -10_000,
          reason: 'Langganan',
          customerAgreed: false,
          fromProposal: false,
          waitsForCustomer: true,
        },
      },
    ];
  };
  const onTicket = (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'repair_ticket',
    entityId: ticket,
    payload,
  });
  const claimFinished = (): OpSpec[] => {
    const onClaim = (type: string, payload: Record<string, unknown>): OpSpec => ({
      ...onTicket(type, payload),
      entityId: claimTicket,
    });
    const intakeOp = opened(claimTicket, formatTicketNumber(world.deviceId, 4), id(0x2e5));
    return [
      {
        ...intakeOp,
        payload: {
          ...(intakeOp.payload as object),
          claimOf: ticket,
          device: {
            brand: 'Samsung',
            model: 'Galaxy A15',
            color: 'Hitam',
            imei: null,
            passcode: null,
          },
        },
      },
      { ...onClaim('repair.ticket_claimed', { from: null }), schemaVersion: 2 },
      onClaim('repair.work_photos_added', { stage: 'before', photos: [photo(7)] }),
      { ...onClaim('repair.work_started', {}), schemaVersion: 2 },
      onClaim('repair.work_photos_added', { stage: 'after', photos: [photo(8)] }),
      {
        ...onClaim('repair.marked_repaired', {
          note: '',
          claimReason: { reason: 'part', part: { itemId: part, name: 'LCD Samsung A14' } },
        }),
        schemaVersion: 3,
      },
      onClaim('repair.claim_reason_changed', { claimReason: { reason: 'work', part: null } }),
    ];
  };
  // A fourth phone cannot be repaired: the technician gives it back (Tidak bisa diperbaiki).
  const gaveUp = (): OpSpec[] => {
    const on = (type: string, payload: Record<string, unknown>): OpSpec => ({
      ...onTicket(type, payload),
      entityId: hopelessTicket,
    });
    const toCheck = opened(hopelessTicket, formatTicketNumber(world.deviceId, 5), id(0x2e7));
    return [
      // Taken in at Rp 0 to be checked first, then priced by the customer's pick.
      {
        ...toCheck,
        payload: {
          ...toCheck.payload,
          quoteLines: [
            { lineId: id(0x2e7), kind: 'labour', description: 'Cek dulu', amount: 0, itemId: null },
          ],
        },
      },
      // Another store's phone: taken in by the same command that opens its servisan.
      {
        type: 'repair.store_job_taken',
        entityType: 'repair_store_job',
        entityId: INCOMING_PHONE,
        payload: { fromStoreId: OTHER_STORE, ticketId: hopelessTicket },
      },
      { ...on('repair.ticket_claimed', { from: null }), schemaVersion: 2 },
      on('repair.price_choices_offered', {
        choices: [
          {
            lineId: id(0x2f8),
            description: 'Ganti layar (Original)',
            amount: 850_000,
            repairType: screen,
          },
          { lineId: id(0x2f9), description: 'Lem layar', amount: 100_000, repairType: null },
        ],
      }),
      {
        ...on('repair.quote_changed', {
          lineId: id(0x2f8),
          kind: 'part',
          description: 'Ganti layar (Original)',
          amount: 850_000,
          reason: 'Ganti layar (Original)',
          customerAgreed: true,
          fromProposal: true,
          waitsForCustomer: false,
        }),
        schemaVersion: 2,
      },
      on('repair.work_photos_added', { stage: 'before', photos: [photo(7)] }),
      { ...on('repair.work_started', {}), schemaVersion: 2 },
      on('repair.work_photos_added', { stage: 'after', photos: [photo(8)] }),
      on('repair.unrepairable_marked', { reason: 'water', note: '', fee: 0 }),
    ];
  };
  // A fifth phone goes to someone else to repair and comes back (Kirim ke teknisi luar).
  const repairedElsewhere = (): OpSpec[] => {
    const on = (type: string, payload: Record<string, unknown>): OpSpec => ({
      ...onTicket(type, payload),
      entityId: outsideTicket,
    });
    return [
      opened(outsideTicket, formatTicketNumber(world.deviceId, 6), id(0x2e9)),
      on('repair.device_sent_out', {
        to: 'Teknisi luar',
        phone: '081234567890',
        note: 'Ganti IC',
        photo: photo(9),
      }),
      {
        ...on('repair.device_came_back', { note: '', from: 'Teknisi luar', price: null }),
        schemaVersion: 2,
      },
      on('repair.outside_priced', { price: 90_000 }),
    ];
  };
  // A sixth goes to the other store and comes back, and one of theirs is repaired here.
  const repairedByAStore = (): OpSpec[] => {
    const on = (type: string, payload: Record<string, unknown>): OpSpec => ({
      ...onTicket(type, payload),
      entityId: storeTicket,
    });
    const onJob = (type: string, entityId: string, payload: Record<string, unknown>): OpSpec => ({
      type,
      entityType: 'repair_store_job',
      entityId,
      payload,
    });
    const job = id(0x708);
    const number = formatTicketNumber(world.deviceId, 7);
    return [
      opened(storeTicket, number, id(0x2ed)),
      on('repair.device_sent_out', { to: 'Toko B', phone: null, note: '', photo: photo(9) }),
      {
        ...onJob('repair.store_job_sent', job, {
          toStoreId: OTHER_STORE,
          ticketId: storeTicket,
          ticketNumber: number,
          device: {
            brand: 'Samsung',
            model: 'Galaxy A14',
            color: 'Hitam',
            imei: null,
            passcode: null,
          },
          complaint: 'Mati total',
          note: '',
          claimOf: null,
        }),
        schemaVersion: 2,
      },
      {
        ...on('repair.device_came_back', {
          note: '',
          from: 'Toko B',
          price: null,
          storeJobId: job,
          trip: '',
        }),
        schemaVersion: 4,
      },
      onJob('repair.store_job_closed', job, { toStoreId: OTHER_STORE }),
      on('repair.outside_priced', { price: 40_000 }),
      // The servisan given up on is the other store's phone: handed back at nothing.
      {
        ...onTicket('repair.device_returned', {
          handoverPhoto: photo(10),
          signature: photo(11),
          note: '',
          unpaidReason: null,
          checklist: [{ item: 'charger', label: null, kind: 'accessory', done: true }],
        }),
        entityId: hopelessTicket,
        schemaVersion: 3,
      },
      onJob('repair.store_job_returned', INCOMING_PHONE, {
        fromStoreId: OTHER_STORE,
        price: 0,
        repaired: false,
      }),
    ];
  };
  const booking = {
    customerName: 'Yohana Wenda',
    customerPhone: '081234567890',
    device: { brand: 'Samsung', model: 'A14' },
    repairTypes: [{ item: 'screen', label: null }],
    problem: 'LCD retak',
    at: storeDayBounds(1_726_000_000_000).end + 10 * 3_600_000,
  };
  const onBooking = (n: number, type: string, payload: Record<string, unknown> = {}): OpSpec => ({
    type,
    entityType: 'repair_booking',
    entityId: id(n),
    payload,
  });
  const document = {
    kind: 'repair.ticket',
    id: ticket,
    label: formatTicketNumber(world.deviceId, 1),
  };
  const money = (type: string, n: number, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'money_entry',
    entityId: id(n),
    payload,
  });
  const credential = (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'user_credential',
    entityId: world.userId,
    payload,
  });

  return [
    // platform
    {
      type: 'platform.user_locale_changed',
      entityType: 'user_pref',
      entityId: world.userId,
      storeId: null,
      payload: { locale: 'en' },
    },
    {
      type: 'platform.conflict_acknowledged',
      entityType: 'conflict',
      entityId: id(5),
      payload: { note: null },
    },
    {
      type: 'platform.search_words_changed',
      entityType: 'search_words',
      entityId: world.tenantId,
      storeId: null,
      payload: { groups: [['aki', 'baterai']] },
    },
    {
      type: 'platform.practice_marked',
      entityType: 'practice',
      entityId: world.userId,
      storeId: null,
      payload: { mark: 'receive' },
    },
    {
      type: 'platform.practice_restarted',
      entityType: 'practice',
      entityId: world.userId,
      storeId: null,
      payload: {},
    },

    // notes
    {
      type: 'notes.note_created',
      entityType: 'note',
      entityId: note,
      schemaVersion: 3,
      payload: { title: 'Stok', body: 'awal', mediaRef: photo(9) },
    },
    { type: 'notes.note_body_edited', entityType: 'note', entityId: note, payload: { body: 'b' } },
    { type: 'notes.note_archived', entityType: 'note', entityId: note, payload: {} },

    // repair
    {
      type: 'repair.intake_options_changed',
      entityType: 'repair_intake_options',
      entityId: world.tenantId,
      storeId: null,
      schemaVersion: 4,
      payload: {
        list: 'checks',
        items: [
          { id: 'screen', label: null },
          { id: 'tinta-bocor', label: 'Tinta bocor' },
        ],
      },
    },
    {
      type: 'repair.intake_options_changed',
      entityType: 'repair_intake_options',
      entityId: world.tenantId,
      storeId: null,
      schemaVersion: 4,
      payload: {
        list: 'repairTypes',
        items: [
          { id: 'screen', label: null, warrantyDays: 7, needsVideo: false },
          { id: 'battery', label: null, warrantyDays: 7, needsVideo: false },
          { id: 'buka-icloud', label: 'Buka iCloud', warrantyDays: 0, needsVideo: true },
        ],
      },
    },
    {
      type: 'repair.intake_options_changed',
      entityType: 'repair_intake_options',
      entityId: world.tenantId,
      storeId: null,
      schemaVersion: 4,
      payload: {
        list: 'grades',
        items: [
          { id: 'original', label: null },
          { id: 'kw', label: null },
          { id: 'copotan', label: 'Copotan' },
        ],
      },
    },
    {
      type: 'repair.intake_options_changed',
      entityType: 'repair_intake_options',
      entityId: world.tenantId,
      storeId: null,
      schemaVersion: 5,
      payload: {
        list: 'brands',
        items: [
          { id: 'samsung', label: 'Samsung' },
          { id: 'zte', label: 'ZTE' },
        ],
        before: [{ id: 'samsung', label: 'Samsung' }],
      },
    },
    {
      type: 'repair.store_cancel_fees_changed',
      schemaVersion: 2,
      entityType: 'repair_store_cancel_fees',
      entityId: world.storeId,
      payload: { beforeWork: 0, afterWork: 25_000, unrepairable: 0 },
    },
    {
      type: 'repair.store_uncollected_days_changed',
      entityType: 'repair_store_uncollected',
      entityId: world.storeId,
      payload: { days: 45 },
    },
    {
      type: 'repair.store_hours_changed',
      entityType: 'repair_store_hours',
      entityId: world.storeId,
      payload: { week: [null, ...DEFAULT_STORE_WEEK.slice(1)] },
    },
    {
      type: 'repair.store_closure_added',
      entityType: 'repair_store_closure',
      entityId: id(0xc01),
      payload: { fromDay: '2026-12-25', toDay: '2026-12-26', note: 'Hari raya' },
    },
    {
      type: 'repair.store_closure_cancelled',
      entityType: 'repair_store_closure',
      entityId: id(0xc01),
      payload: {},
    },
    {
      type: 'repair.store_late_days_changed',
      entityType: 'repair_store_late',
      entityId: world.storeId,
      payload: { days: 5 },
    },
    {
      type: 'repair.store_skills_changed',
      entityType: 'repair_store_skills',
      entityId: world.storeId,
      payload: { technicians: [{ userId: world.userId, repairTypes: ['battery', 'screen'] }] },
    },
    {
      type: 'repair.store_reminders_changed',
      entityType: 'repair_store_reminders',
      entityId: world.storeId,
      payload: { pickupDays: [2, 7], reviewDays: 5, reviewLink: 'https://g.page/r/contoh' },
    },
    {
      type: 'repair.store_messages_changed',
      entityType: 'repair_store_messages',
      entityId: world.storeId,
      payload: { sends: true, monthlyLimit: 500_000 },
    },
    {
      type: 'repair.store_intake_options_changed',
      entityType: 'repair_store_intake_options',
      entityId: world.storeId,
      payload: { list: 'checks', hidden: ['tinta-bocor'] },
    },
    {
      type: 'repair.store_intake_options_changed',
      entityType: 'repair_store_intake_options',
      entityId: world.storeId,
      schemaVersion: 2,
      payload: { list: 'repairTypes', hidden: ['buka-icloud'] },
    },
    {
      type: 'repair.store_intake_options_changed',
      entityType: 'repair_store_intake_options',
      entityId: world.storeId,
      schemaVersion: 4,
      payload: { list: 'grades', hidden: ['copotan'] },
    },
    {
      type: 'repair.store_intake_options_changed',
      entityType: 'repair_store_intake_options',
      entityId: world.storeId,
      schemaVersion: 5,
      payload: { list: 'brands', hidden: ['zte'], before: [] },
    },
    {
      type: 'repair.store_print_settings_changed',
      entityType: 'repair_store_print_settings',
      entityId: world.storeId,
      schemaVersion: 2,
      payload: {
        name: 'Bolusi Cell Sorong',
        address: 'Jl. Basuki Rahmat No. 12',
        phone: '0812-4800-1234',
        logo: photo(12),
        logoOnDotMatrix: false,
        intakeTerms: 'Bawa nota ini saat ambil HP.',
        handoverTerms: null,
        receiptNote: 'Follow IG @bolusicell.',
      },
    },
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: customer,
      payload: { name: 'Yohanis Wenda', phone: null },
    },
    {
      type: 'repair.customer_details_corrected',
      entityType: 'repair_customer',
      entityId: customer,
      payload: { name: 'Yohanis Wenda', phone: '081234567890' },
    },
    {
      type: 'repair.customer_edited',
      entityType: 'repair_customer',
      entityId: customer,
      payload: { name: 'Yohanis Wenda Kogoya' },
      schemaVersion: 2,
    },
    {
      type: 'repair.customer_noted',
      entityType: 'repair_customer',
      entityId: customer,
      payload: { note: 'Minta ditelepon sore' },
    },
    // The same person recorded once more, joined, then on their own again.
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: id(0x9f8),
      payload: { name: 'Pak Yohanis', phone: null },
    },
    {
      type: 'repair.customer_joined',
      entityType: 'repair_customer',
      entityId: id(0x9f8),
      payload: { into: customer },
    },
    {
      type: 'repair.customer_separated',
      entityType: 'repair_customer',
      entityId: id(0x9f8),
      payload: {},
    },
    // sales: the business's price categories, then the customer at Reseller with their own bon
    // limit
    {
      type: 'sales.price_categories_set',
      entityType: 'sales_price_categories',
      entityId: world.tenantId,
      storeId: null,
      schemaVersion: 2,
      payload: {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [
          { id: id(0x900), name: 'Reseller', bonLimit: 500_000 },
          { id: id(0x901), name: 'Grosir', bonLimit: 2_000_000 },
        ],
      },
    },
    {
      type: 'sales.customer_category_set',
      entityType: 'sales_customer',
      entityId: customer,
      payload: { categoryId: id(0x900) },
    },
    {
      type: 'sales.customer_bon_limit_set',
      entityType: 'sales_customer',
      entityId: customer,
      payload: { bonLimit: 1_000_000 },
    },
    {
      type: 'sales.customer_ktp_recorded',
      entityType: 'sales_customer_ktp',
      entityId: customer,
      payload: { nik: '9271011203900001', name: 'YOHANIS CONTOH', photo: photo(41) },
    },
    {
      type: 'sales.customer_ktp_marked',
      entityType: 'sales_customer',
      entityId: customer,
      payload: {},
    },
    { type: 'sales.bill_sent', entityType: 'sales_billing', entityId: customer, payload: {} },
    {
      type: 'sales.payment_promised',
      entityType: 'sales_billing',
      entityId: customer,
      payload: { promisedOn: null },
    },
    opened(ticket, formatTicketNumber(world.deviceId, 1), id(0x200), [screen]),
    onTicket('repair.down_payment_received', { amount: 100_000 }),
    onTicket('repair.down_payment_corrected', { amount: 150_000, reason: 'Salah ketik' }),
    onTicket('repair.slip_printed', { slip: 'intake' }),
    onTicket('repair.part_grades_checked', {}),
    onTicket('repair.status_link_made', statusLink(world, ticket)),
    { ...onTicket('repair.ticket_claimed', { from: null }), schemaVersion: 2 },
    onTicket('repair.work_photos_added', { stage: 'before', photos: [photo(7)] }),
    { ...onTicket('repair.work_started', {}), schemaVersion: 2 },
    {
      ...onTicket('repair.ticket_repair_types_changed', {
        repairTypes: [
          screen,
          {
            item: 'battery',
            label: null,
            warrantyDays: 7,
            needsVideo: false,
            grade: { item: 'kw', label: null },
          },
        ],
      }),
      schemaVersion: 2,
    },
    ...partsUsed(),
    // sales: the part's sell prices on the business's list, then this store's own Umum price
    {
      type: 'sales.prices_set',
      entityType: 'sales_prices',
      entityId: part,
      storeId: null,
      payload: {
        prices: [
          { categoryId: world.tenantId, price: 450_000 },
          { categoryId: id(0x900), price: 400_000 },
        ],
      },
    },
    {
      type: 'sales.store_prices_set',
      entityType: 'sales_store_prices',
      entityId: world.storeId,
      payload: { prices: [{ itemId: part, categoryId: world.tenantId, price: 475_000 }] },
    },
    {
      type: 'sales.price_rules_set',
      entityType: 'sales_price_rule',
      entityId: world.tenantId,
      storeId: null,
      payload: { rules: [{ categoryId: id(0x900), percent: 10 }] },
    },
    ...purchasing(),
    ...transfers(),
    ...opname(),
    onTicket('repair.quote_change_proposed', {
      lineId: id(0x201),
      kind: 'part',
      description: 'Baterai',
      amount: 250_000,
      reason: 'Baterai kembung',
    }),
    onTicket('repair.messages_agreed_set', { agreed: true }),
    onTicket('repair.price_change_asked', { lineIds: [id(0x201)] }),
    onTicket('repair.quote_proposal_declined', { lineId: id(0x201), note: 'Tidak jadi' }),
    {
      ...onTicket('repair.quote_changed', {}),
      schemaVersion: 2,
      payload: {
        lineId: id(0x202),
        kind: 'discount',
        description: 'Diskon',
        amount: -50_000,
        reason: 'Langganan',
        customerAgreed: true,
        fromProposal: false,
        waitsForCustomer: false,
      },
    },
    // A pause tapped by mistake and taken back with Batalkan.
    {
      ...onTicket('repair.work_paused', { note: 'Tunggu sparepart' }),
      schemaVersion: 2,
      id: id(0x2f0),
    },
    onTicket('repair.change_reverted', { undoes: [id(0x2f0)] }),
    // Naming the part it waits for, so its technician is told when it comes in.
    {
      ...onTicket('repair.work_paused', {
        note: 'Tunggu sparepart',
        part: { itemId: part, name: 'LCD Samsung Galaxy A14 Original' },
      }),
      schemaVersion: 2,
    },
    { ...onTicket('repair.work_started', {}), schemaVersion: 2 },
    onTicket('repair.ready_by_changed', { estimatedReadyAt: null }),
    onTicket('repair.note_added', { note: 'Baut kanan bawah hilang' }),
    onTicket('repair.customer_called', {
      phone: '081233334444',
      answered: false,
      note: 'Telepon lagi sore',
    }),
    onTicket('repair.other_phone_set', { phone: '081233334444' }),
    onTicket('repair.shop_damage_set', { damage: { what: 'Kabel layar putus', cost: 150_000 } }),
    onTicket('repair.risks_agreed', {
      agreed: { risks: ['dead'], other: '', dataErase: false },
    }),
    // The customer waits in the store while it is worked on.
    onTicket('repair.customer_waiting_set', { waiting: true }),
    onBooking(0xb01, 'repair.booking_made', booking),
    onBooking(0xb01, 'repair.booking_changed', { ...booking, problem: 'Layar pecah' }),
    onBooking(0xb01, 'repair.booking_part_set', {
      part: { itemId: part, name: 'LCD Samsung Galaxy A14 Original' },
    }),
    onBooking(0xb01, 'repair.booking_reminded'),
    onBooking(0xb01, 'repair.booking_arrived', { ticketId: ticket }),
    onBooking(0xb02, 'repair.booking_made', booking),
    onBooking(0xb02, 'repair.booking_cancelled'),
    {
      type: 'repair.booking_link_set',
      entityType: 'repair_booking_link',
      entityId: world.storeId,
      payload: bookingPage(world),
    },
    onTicket('repair.work_photos_added', { stage: 'after', photos: [photo(8)] }),
    { ...onTicket('repair.marked_repaired', { note: '', claimReason: null }), schemaVersion: 3 },
    onTicket('repair.pickup_reminded', {}),
    onTicket('repair.ticket_details_corrected', {
      device: { brand: 'Samsung', model: 'Galaxy A15', color: 'Hitam', imei: null },
      reason: 'Salah ketik',
    }),
    {
      ...onTicket('repair.ticket_details_corrected', {
        customer: { phone: '081234567899' },
        customerWas: { phone: '081234567890' },
        reason: '',
      }),
      schemaVersion: 2,
    },
    {
      ...onTicket('repair.ticket_details_corrected', {
        customer: { phone: '081234567890' },
        customerWas: { phone: '081234567899' },
        customerOf: customer,
        reason: '',
      }),
      schemaVersion: 3,
    },

    // money: a DP, the charge, a split payment, an owner's refund, a void, and the drawer
    {
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: id(0x400),
      payload: { kind: 'qris', name: 'QRIS BCA toko', active: true },
    },
    {
      type: 'money.central_account_saved',
      entityType: 'money_account',
      entityId: id(0x401),
      storeId: null,
      payload: { kind: 'transfer', name: 'BCA pusat', active: true, storeIds: [] },
    },
    {
      type: 'money.central_account_saved',
      entityType: 'money_account',
      entityId: id(0x64c),
      storeId: null,
      payload: { kind: 'qris', name: 'QRIS pusat', active: true, storeIds: [] },
    },
    {
      type: 'money.fee_rate_set',
      entityType: 'money_fee_rate',
      entityId: id(0x64a),
      payload: { accountId: id(0x400), percent: 70, freeUpTo: 100_000, from: '2024-09-10' },
    },
    {
      type: 'money.central_fee_rate_set',
      entityType: 'money_fee_rate',
      entityId: id(0x64b),
      storeId: null,
      payload: { accountId: id(0x64c), percent: 30, freeUpTo: 500_000, from: '2024-09-10' },
    },
    // Money out of a bank account into the drawer and into another account, each with its charge,
    // and the first cancelled with its charge.
    {
      type: 'money.central_account_saved',
      entityType: 'money_account',
      entityId: id(0x64d),
      storeId: null,
      payload: {
        kind: 'transfer',
        name: 'BRI pusat',
        active: true,
        storeIds: [],
        bank: { bank: 'BRI', number: '003201009876543', holder: 'Bolusi Cell' },
      },
    },
    ...[
      { move: 0x64e, charge: 0x64f, type: 'money.bank_cash_taken' as const },
      { move: 0x650, charge: 0x651, type: 'money.bank_moved' as const },
    ].flatMap(({ move, charge, type }) => [
      {
        type,
        entityType: type === 'money.bank_moved' ? 'money_owner_entry' : 'money_entry',
        entityId: id(move),
        payload: {
          account: `account:${id(0x401)}`,
          amount: 500_000,
          charged: true,
          ...(type === 'money.bank_moved'
            ? { to: `account:${id(0x64d)}`, note: null }
            : { drawer: 'cash', reason: 'Uang kembalian' }),
        },
      },
      {
        type: 'money.bank_charged',
        entityType: 'money_owner_entry',
        entityId: id(charge),
        payload: { account: `account:${id(0x401)}`, amount: 6_500, moveId: id(move) },
      },
    ]),
    {
      type: 'money.owner_money_moved',
      entityType: 'money_owner_entry',
      entityId: id(0x65f),
      payload: {
        kind: 'withdrawal',
        account: `account:${id(0x401)}`,
        amount: 250_000,
        reason: 'Untuk keluarga',
        on: null,
        bankLine: null,
      },
    },
    {
      type: 'money.cash_move_voided',
      entityType: 'money_entry',
      entityId: id(0x64e),
      payload: { reason: 'Salah catat' },
    },
    {
      type: 'money.bank_move_voided',
      entityType: 'money_owner_entry',
      entityId: id(0x64f),
      payload: { reason: 'Salah catat' },
    },
    // The owners' guided entries: equipment, a loan paid on, a bank's balance at the start.
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x640),
      payload: { kind: 'opening_balance', amount: 12_000_000, source: `account:${id(0x401)}` },
    },
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x641),
      payload: {
        kind: 'equipment_bought',
        name: 'Mesin solder',
        amount: 3_600_000,
        source: `account:${id(0x401)}`,
        lifeMonths: 36,
      },
    },
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x642),
      payload: { kind: 'loan_received', name: 'KUR BRI', amount: 20_000_000, source: 'opening' },
    },
    {
      type: 'money.loan_due_set',
      entityType: 'money_owner_entry',
      entityId: id(0x642),
      payload: { due: { day: 5, installment: 1_150_000 } },
    },
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x643),
      payload: {
        kind: 'loan_paid',
        loanId: id(0x642),
        amount: 1_000_000,
        interest: 150_000,
        source: 'owner',
      },
    },
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x644),
      payload: {
        kind: 'equipment_bought',
        name: 'Etalase',
        amount: 900_000,
        source: 'opening',
        lifeMonths: 60,
      },
    },
    {
      type: 'money.book_recorded',
      entityType: 'money_owner_entry',
      entityId: id(0x4bf),
      schemaVersion: 3,
      payload: { kind: 'tax_paid', taxMonth: '2023-01', amount: 540_000, source: 'owner' },
    },
    {
      type: 'money.book_voided',
      entityType: 'money_owner_entry',
      entityId: id(0x644),
      payload: { reason: 'Salah ketik' },
    },
    // More of the supplier's credit (purchasing above) back by transfer: the owners' book.
    {
      type: 'money.owner_supplier_refunded',
      entityType: 'money_owner_entry',
      entityId: id(0x627),
      payload: { amount: 50_000, account: `account:${id(0x401)}` },
    },
    {
      type: 'purchasing.supplier_refunded',
      entityType: 'purchasing_refund',
      entityId: id(0x627),
      payload: {
        supplierId: id(0x600),
        amount: 50_000,
        account: `account:${id(0x401)}`,
        reference: 'TRF 9921',
        note: null,
      },
    },
    money('money.payment_received', 0x402, {
      document,
      account: 'cash',
      amount: 100_000,
      reference: null,
      tendered: 150_000,
    }),
    // A DP fix asked against that payment (read on Postgres the way the device reads it), then
    // taken back.
    {
      type: 'approvals.request_made',
      entityType: 'approval_request',
      entityId: id(0x503),
      userId: ASKER,
      payload: {
        kind: 'repair.downPayment',
        target: { entityType: 'repair_ticket', entityId: ticket },
        input: { ticketId: ticket, amount: 80_000, reason: 'Salah ketik', reference: null },
        amount: 20_000,
        reason: 'Salah ketik',
        basis: `repaired|in_store|600000|3|${customer}|${id(0x402)}`,
      },
    },
    {
      type: 'approvals.request_withdrawn',
      entityType: 'approval_request',
      entityId: id(0x503),
      userId: ASKER,
      payload: {},
    },
    money('money.charge_recorded', 0x403, {
      document,
      amount: 600_000,
      account: 'service_revenue',
    }),
    money('money.payment_received', 0x404, {
      document,
      account: `account:${id(0x400)}`,
      amount: 500_000,
      reference: null,
      tendered: null,
    }),
    // The card machine settled at closing, its slip typed wrong once, then cancelled by an owner.
    {
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: id(0x4b0),
      payload: { kind: 'edc', name: 'EDC BCA', active: true },
    },
    money('money.card_settled', 0x4b1, {
      account: `account:${id(0x4b0)}`,
      amount: 75_000,
      receipt: { ...photo(42), sha256: 'a'.repeat(64) },
    }),
    money('money.card_settlement_corrected', 0x4b1, {
      amount: 57_000,
      receipt: { ...photo(42), sha256: 'a'.repeat(64) },
    }),
    money('money.card_settlement_voided', 0x4b1, { reason: 'Salah mesin' }),
    // The owner finds it on the bank statement.
    money('money.payment_checked', 0x404, { outcome: 'matched' }),
    money('money.payment_received', 0x405, {
      document,
      account: `account:${id(0x401)}`,
      amount: 5_000,
      reference: 'TRF-1',
      tendered: null,
    }),
    { ...money('money.payment_voided', 0x405, { reason: 'Salah catat' }) },
    money('money.charge_reduced', 0x406, { document, amount: 10_000, reason: 'Komplain' }),
    money('money.refund_paid', 0x407, {
      document,
      account: 'cash',
      amount: 10_000,
      reason: 'Komplain',
      reference: null,
    }),
    {
      ...money('money.cash_moved', 0x408, {
        kind: 'withdrawal',
        amount: 50_000,
        reason: 'Setor ke pemilik',
        account: null,
        category: null,
        receipt: null,
      }),
      schemaVersion: 3,
    },
    {
      ...money('money.cash_moved', 0x40b, {
        kind: 'float',
        amount: 5_000_000,
        reason: 'Uang kembalian',
        account: null,
        category: null,
        receipt: null,
      }),
      schemaVersion: 3,
    },
    money('money.cash_move_voided', 0x40b, { reason: 'Kelebihan nol' }),
    // The drawer holds the 100.000 a supplier gave back (the purchasing journey) too.
    {
      ...money('money.cash_counted', 0x409, {
        counted: 130_000,
        note: 'Dihitung',
        firstCounted: null,
        checkedCount: null,
      }),
      schemaVersion: 3,
    },
    {
      ...money('money.cash_adjusted', 0x40a, {
        amount: -10_000,
        countId: id(0x409),
        reason: 'Kurang',
        drawer: 'cash',
        // Filled in with the count's time when signed.
        countedAt: 0,
        opening: 0,
      }),
      schemaVersion: 4,
    },
    // The very first count of a second drawer, which records what it held in the same command.
    {
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: id(0x4c0),
      payload: { kind: 'drawer', name: 'Laci aksesoris', active: true },
    },
    {
      ...money('money.cash_counted', 0x4c1, {
        counted: 250_000,
        note: '',
        drawer: `account:${id(0x4c0)}`,
        firstCounted: null,
        checkedCount: null,
        expectedSeen: 0,
      }),
      schemaVersion: 4,
    },
    money('money.drawer_opened', 0x4c2, {
      drawer: `account:${id(0x4c0)}`,
      amount: 250_000,
      countId: id(0x4c1),
    }),
    // The owner's own category, then a cost with its receipt and other money in, filed under the
    // lists (v3).
    {
      type: 'money.categories_changed',
      entityType: 'money_categories',
      entityId: world.tenantId,
      storeId: null,
      payload: {
        kind: 'expense',
        items: [
          { id: 'utilities', name: null, active: true },
          { id: 'internet', name: null, active: true },
          { id: 'meals', name: 'Konsumsi', active: false },
          { id: 'transport', name: null, active: true },
          { id: 'supplies', name: null, active: true },
          { id: 'upkeep', name: null, active: true },
          { id: 'fees', name: null, active: true },
          { id: id(0x40c), name: 'Sewa tempat', active: true },
        ],
      },
    },
    {
      type: 'money.cost_limit_set',
      entityType: 'money_cost_limit',
      entityId: world.storeId,
      payload: { amount: 750_000 },
    },
    // Two monthly costs due on the journey's day (11 September 2024 on the store's clock): the
    // electricity's month is paid by the store cost below, the internet's an owner skips.
    {
      type: 'money.recurring_cost_saved',
      entityType: 'money_recurring_cost',
      entityId: id(0x40f),
      payload: { name: 'Listrik', category: 'utilities', amount: 20_000, dueDay: 11, active: true },
    },
    {
      type: 'money.recurring_cost_saved',
      entityType: 'money_recurring_cost',
      entityId: id(0x4be),
      payload: {
        name: 'Sewa ruko',
        category: null,
        amount: 12_000_000,
        dueDay: 1,
        everyMonths: 12,
        dueMonth: '2025-01',
        active: true,
      },
      schemaVersion: 2,
    },
    {
      type: 'money.recurring_cost_saved',
      entityType: 'money_recurring_cost',
      entityId: id(0x410),
      payload: { name: 'Wifi', category: 'utilities', amount: 30_000, dueDay: 11, active: true },
    },
    {
      ...money('money.cash_moved', 0x40d, {
        kind: 'expense',
        amount: 20_000,
        reason: 'Token listrik',
        account: null,
        category: 'utilities',
        receipt: photo(15),
      }),
      schemaVersion: 3,
    },
    {
      type: 'money.recurring_cost_settled',
      entityType: 'money_recurring_cost',
      entityId: id(0x40f),
      payload: { month: '2024-09', entryId: id(0x40d) },
    },
    // Glue a technician bought with the drawer's cash, and the cash given back.
    {
      ...money('money.cash_moved', 0x4c0, {
        kind: 'expense',
        amount: 5_000,
        reason: 'Lem UV',
        account: null,
        category: 'repair-supplies',
        receipt: { ...photo(0x4c), sha256: 'b'.repeat(64) },
        shippingOfReturn: null,
        outsideJob: null,
        on: null,
        bankLine: null,
        months: null,
        takenBy: world.userId,
      }),
      schemaVersion: 8,
    },
    money('money.cash_move_voided', 0x4c0, { reason: 'Tidak jadi beli' }),
    // The return's shipping, paid from the drawer with the resi as its proof.
    {
      ...money('money.cash_moved', 0x4a0, {
        kind: 'expense',
        amount: 25_000,
        reason: 'Ongkir retur',
        account: null,
        category: 'transport',
        receipt: resiPhoto,
        shippingOfReturn: id(0x630),
      }),
      schemaVersion: 4,
    },
    {
      type: 'purchasing.return_shipping_paid',
      entityType: 'purchasing_return_shipping',
      entityId: id(0x4a0),
      payload: { returnId: id(0x630), amount: 25_000, drawer: 'cash' },
    },
    {
      type: 'money.recurring_cost_settled',
      entityType: 'money_recurring_cost',
      entityId: id(0x410),
      payload: { month: '2024-09', entryId: null },
    },
    {
      ...money('money.cash_moved', 0x40e, {
        kind: 'income',
        amount: 15_000,
        reason: 'LCD bekas',
        account: null,
        category: 'scrap',
        receipt: null,
      }),
      schemaVersion: 3,
    },

    // Paid in full above, so the phone may leave.
    {
      ...onTicket('repair.device_returned', {
        handoverPhoto: photo(10),
        signature: photo(11),
        note: '',
        unpaidReason: null,
        checklist: [{ item: 'charger', label: null, kind: 'accessory', done: true }],
      }),
      schemaVersion: 3,
    },
    onTicket('repair.slip_printed', { slip: 'handover' }),
    // Handed over by mistake, then handed over again.
    onTicket('repair.handover_reversed', { reason: 'Salah servisan' }),
    {
      ...onTicket('repair.device_returned', {
        handoverPhoto: photo(13),
        signature: photo(14),
        note: '',
        unpaidReason: null,
        collectedBy: 'Maria',
        checklist: [{ item: 'charger', label: null, kind: 'accessory', done: true }],
      }),
      schemaVersion: 4,
    },
    onTicket('repair.review_asked', {}),
    onTicket('repair.warranty_reminded', {}),
    onTicket('repair.check_in_asked', {}),
    // pay: commission on at the store, a colleague's salary, a kasbon, a month's pay taken back,
    // each with its money side in Kas
    {
      type: 'pay.store_commission_set',
      entityType: 'pay_store',
      entityId: world.storeId,
      payload: { commissionPercent: 40 },
    },
    {
      type: 'pay.store_sales_commission_set',
      entityType: 'pay_store',
      entityId: world.storeId,
      payload: { commissionPercent: 10 },
    },
    {
      type: 'pay.store_install_commission_set',
      entityType: 'pay_store',
      entityId: world.storeId,
      payload: { commissionPercent: 50 },
    },
    {
      type: 'pay.terms_set',
      entityType: 'pay_employee',
      entityId: ASKER,
      payload: { salary: 2_000_000, commissionPercent: null },
    },
    // BPJS on for the business, the colleague in JKK alone: the store's share only.
    {
      type: 'pay.bpjs_set',
      entityType: 'pay_business',
      entityId: world.tenantId,
      storeId: null,
      payload: {
        on: true,
        rates: {
          kesehatan: { worker: 100, store: 400, cap: 12_000_000 },
          jht: { worker: 200, store: 370, cap: null },
          jp: { worker: 100, store: 200, cap: 11_086_300 },
          jkk: { worker: 0, store: 24, cap: null },
          jkm: { worker: 0, store: 30, cap: null },
        },
      },
    },
    {
      type: 'pay.bpjs_terms_set',
      entityType: 'pay_employee',
      entityId: ASKER,
      payload: { programmes: ['jkk'], wage: null },
    },
    {
      type: 'pay.tax_set',
      entityType: 'pay_business',
      entityId: world.tenantId,
      storeId: null,
      payload: { on: true },
    },
    {
      type: 'pay.tax_terms_set',
      entityType: 'pay_employee',
      entityId: ASKER,
      payload: { ptkp: 'TK/0' },
    },
    {
      type: 'pay.tax_opening_set',
      entityType: 'pay_employee',
      entityId: ASKER,
      payload: { year: '2024', months: 3, gross: 6_000_000, pension: 0, held: 0 },
    },
    // Attendance: the store's start time and spot, and a clock in with one's own photo.
    {
      type: 'pay.attendance_set',
      entityType: 'pay_store_attendance',
      schemaVersion: 2,
      entityId: world.storeId,
      payload: {
        startMinutes: 480,
        graceMinutes: 5,
        spot: { latE6: -861_453, lngE6: 134_062_042 },
      },
    },
    {
      type: 'pay.attendance_clocked',
      entityType: 'pay_attendance',
      entityId: id(0xa7c),
      payload: { kind: 'in', photo: photo(40) },
    },
    // Leave for a colleague, then taken away.
    {
      type: 'pay.leave_recorded',
      entityType: 'pay_leave',
      entityId: id(0xa7d),
      payload: { userId: ASKER, kind: 'sakit', fromDay: '2026-12-14', days: 2, note: null },
    },
    {
      type: 'pay.leave_recorded',
      entityType: 'pay_leave',
      entityId: id(0xa7f3),
      schemaVersion: 2,
      payload: {
        userId: ASKER,
        kind: 'izin',
        fromDay: '2026-12-20',
        days: 1,
        note: null,
        fromMinutes: 480,
        toMinutes: 600,
      },
    },
    {
      type: 'pay.leave_voided',
      entityType: 'pay_leave',
      entityId: id(0xa7d),
      payload: {},
    },
    // The other one changed: its new record stands in its place.
    {
      type: 'pay.leave_voided',
      entityType: 'pay_leave',
      entityId: id(0xa7f3),
      schemaVersion: 2,
      payload: { replacedBy: id(0xa7f4) },
    },
    {
      type: 'pay.leave_recorded',
      entityType: 'pay_leave',
      entityId: id(0xa7f4),
      schemaVersion: 3,
      payload: {
        userId: ASKER,
        kind: 'cuti',
        fromDay: '2026-12-20',
        days: 2,
        note: null,
        fromMinutes: null,
        toMinutes: null,
        replaces: id(0xa7f3),
      },
    },
    // A colleague's week, and the clock out they forgot, then taken away.
    {
      type: 'pay.schedule_set',
      entityType: 'pay_schedule',
      entityId: ASKER,
      payload: { week: ['off', null, null, null, null, 600, null] },
    },
    {
      type: 'pay.clock_corrected',
      entityType: 'pay_clock_correction',
      entityId: id(0xa7e),
      payload: { userId: ASKER, kind: 'out', at: 1_726_000_000_000, note: 'Lupa absen' },
    },
    {
      type: 'pay.clock_correction_voided',
      entityType: 'pay_clock_correction',
      entityId: id(0xa7e),
      payload: {},
    },
    {
      type: 'money.kasbon_granted',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x800),
      payload: { amount: 500_000, account: 'cash' },
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      schemaVersion: 2,
      entityId: id(0x800),
      payload: {
        userId: ASKER,
        amount: 500_000,
        account: 'cash',
        reason: 'Biaya sekolah',
        installment: 100_000,
      },
    },
    // A kasbon the person already owed before the store started on Bolusi: no money moves.
    {
      type: 'money.kasbon_granted',
      entityType: 'money_entry',
      schemaVersion: 3,
      entityId: id(0x830),
      payload: { amount: 400_000, account: 'opening_balance' },
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      schemaVersion: 4,
      entityId: id(0x830),
      payload: {
        userId: ASKER,
        amount: 400_000,
        account: 'opening_balance',
        reason: 'Kasbon lama',
        installment: 100_000,
      },
    },
    {
      type: 'pay.kasbon_cut_set',
      entityType: 'pay_kasbon',
      entityId: ASKER,
      payload: { installment: 150_000 },
    },
    // Two deposits the cashier made that the owner found missing (seeded): one becomes their
    // kasbon, the other the store's loss.
    {
      type: 'money.kasbon_granted',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x7b0),
      payload: { amount: 300_000, account: MISSING_BANK },
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      schemaVersion: 2,
      entityId: id(0x7b0),
      payload: {
        userId: ASKER,
        amount: 300_000,
        account: MISSING_BANK,
        reason: 'Setoran tidak sampai',
        installment: 300_000,
      },
    },
    {
      type: 'money.deposit_kasbon_recorded',
      entityType: 'money_entry',
      entityId: id(0x7b0),
      payload: { deposit: id(0x7a0) },
    },
    {
      type: 'money.deposit_loss_recorded',
      entityType: 'money_entry',
      entityId: id(0x7b1),
      payload: { deposit: id(0x7a1), amount: 200_000, account: MISSING_BANK, reason: 'Hilang' },
    },
    {
      type: 'money.kasbon_settled',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x801),
      payload: { amount: 50_000, account: 'cash' },
    },
    {
      type: 'pay.advance_settled',
      entityType: 'pay_repayment',
      schemaVersion: 2,
      entityId: id(0x801),
      payload: { userId: ASKER, amount: 50_000, via: 'cash', payoutId: null, note: null },
    },
    {
      type: 'money.kasbon_settled_voided',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x801),
      payload: { reason: 'Salah catat' },
    },
    {
      type: 'pay.repayment_voided',
      entityType: 'pay_repayment',
      schemaVersion: 2,
      entityId: id(0x801),
      payload: { reason: 'Salah catat' },
    },
    // THR paid and taken back, and a bonus paid out with the month's pay.
    {
      type: 'pay.thr_terms_set',
      entityType: 'pay_employee',
      entityId: ASKER,
      payload: { holiday: 'natal', startDay: '2022-01-03' },
    },
    {
      type: 'pay.extra_recorded',
      entityType: 'pay_extra',
      entityId: id(0x7e0),
      payload: {
        kind: 'thr',
        userId: ASKER,
        amount: 2_000_000,
        account: 'cash',
        holiday: 'natal',
        holidayDay: '2024-12-25',
        note: null,
      },
    },
    {
      type: 'money.salary_paid',
      entityType: 'money_entry',
      entityId: id(0x7e0),
      payload: { amount: 2_000_000, account: 'cash' },
    },
    {
      type: 'pay.extra_voided',
      entityType: 'pay_extra',
      entityId: id(0x7e0),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'money.salary_paid_voided',
      entityType: 'money_entry',
      entityId: id(0x7e0),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'pay.extra_recorded',
      entityType: 'pay_extra',
      entityId: id(0x7e1),
      schemaVersion: 2,
      payload: {
        kind: 'bonus',
        userId: ASKER,
        amount: 100_000,
        account: null,
        holiday: null,
        holidayDay: null,
        note: 'Rajin',
        pph21: null,
      },
    },
    {
      type: 'pay.salary_paid',
      entityType: 'pay_payout',
      entityId: id(0x802),
      schemaVersion: 5,
      payload: {
        userId: ASKER,
        month: '2024-09',
        salary: 2_000_000,
        commission: 0,
        deduction: 100_000,
        repaymentId: id(0x803),
        bonus: 100_000,
        extraIds: [id(0x7e1)],
        paid: 2_000_000,
        account: 'cash',
        note: null,
        bpjs: 0,
        bpjsStore: 4_800,
        // TER category A is 0% on Rp 2.104.800 (the salary, the bonus and the store's JKK).
        pph21: 0,
        taxGross: 2_104_800,
        taxPension: 0,
        taxMethod: 'ter',
      },
    },
    {
      type: 'money.salary_paid',
      entityType: 'money_entry',
      entityId: id(0x802),
      payload: { amount: 2_000_000, account: 'cash' },
    },
    {
      type: 'pay.advance_settled',
      entityType: 'pay_repayment',
      schemaVersion: 2,
      entityId: id(0x803),
      payload: { userId: ASKER, amount: 100_000, via: 'salary', payoutId: id(0x802), note: null },
    },
    {
      type: 'money.kasbon_settled',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x803),
      payload: { amount: 100_000, account: 'salaries' },
    },
    {
      type: 'pay.payout_voided',
      entityType: 'pay_payout',
      entityId: id(0x802),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'money.salary_paid_voided',
      entityType: 'money_entry',
      entityId: id(0x802),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'pay.repayment_voided',
      entityType: 'pay_repayment',
      schemaVersion: 2,
      entityId: id(0x803),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'money.kasbon_settled_voided',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x803),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'pay.commission_adjusted',
      entityType: 'pay_adjustment',
      entityId: id(0x804),
      payload: { userId: ASKER, amount: -10_000, reason: 'Kembali dalam garansi' },
    },
    {
      type: 'pay.adjustment_voided',
      entityType: 'pay_adjustment',
      entityId: id(0x804),
      payload: { reason: 'Salah orang' },
    },
    {
      type: 'money.kasbon_granted_voided',
      entityType: 'money_entry',
      schemaVersion: 2,
      entityId: id(0x800),
      payload: { reason: 'Batal' },
    },
    {
      type: 'pay.advance_voided',
      entityType: 'pay_advance',
      schemaVersion: 2,
      entityId: id(0x800),
      payload: { reason: 'Batal' },
    },
    // the business's price list, with one store's own price; one row is then removed
    {
      type: 'repair.price_saved',
      entityType: 'repair_price',
      entityId: id(0x810),
      storeId: null,
      payload: {
        repairType: 'screen',
        models: [
          { brand: 'Samsung', model: 'Galaxy A12' },
          { brand: '', model: 'A12s' },
        ],
        grade: 'original',
        amount: 450_000,
      },
    },
    {
      type: 'repair.price_saved',
      entityType: 'repair_price',
      entityId: id(0x811),
      storeId: null,
      payload: {
        repairType: 'battery',
        models: [{ brand: 'Xiaomi', model: 'Redmi Note 10' }],
        grade: null,
        amount: 150_000,
      },
    },
    {
      type: 'repair.store_prices_set',
      entityType: 'repair_store_prices',
      entityId: world.storeId,
      payload: {
        prices: [
          { priceId: id(0x810), amount: 475_000 },
          { priceId: id(0x811), amount: null },
        ],
      },
    },
    {
      type: 'repair.price_removed',
      entityType: 'repair_price',
      entityId: id(0x811),
      storeId: null,
      payload: {},
    },
    // the owner's minimum margin, and a row's price kept though its part costs more
    {
      type: 'repair.price_margin_set',
      entityType: 'repair_price_margin',
      entityId: world.tenantId,
      storeId: null,
      payload: { percent: 35 },
    },
    {
      type: 'repair.price_cost_kept',
      entityType: 'repair_price_cost',
      entityId: id(0x810),
      storeId: null,
      payload: { cost: 320_000 },
    },
    // the owner names the part a row's margin watches (the LCD drawn for the servisan)
    {
      type: 'repair.price_part_set',
      entityType: 'repair_price_cost',
      entityId: id(0x810),
      storeId: null,
      payload: { itemId: id(8) },
    },
    opened(cancelledTicket, formatTicketNumber(world.deviceId, 2), id(0x210)),
    // A check of the shelves: the first phone found, the second not.
    {
      type: 'repair.phones_checked',
      entityType: 'repair_phone_check',
      entityId: id(0x2a0),
      payload: { found: [ticket], missing: [cancelledTicket], shelf: true },
    },
    {
      type: 'repair.unlisted_phone_found',
      entityType: 'repair_unlisted_phone',
      entityId: id(0x2a1),
      payload: { what: 'Redmi hitam, layar retak', photo: null },
    },
    {
      type: 'repair.technician_assigned',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      payload: { technicianId: world.userId },
    },
    // approvals: a colleague asks for a discount three times; it is rejected, withdrawn, approved
    ...approvals(),
    {
      type: 'repair.quote_corrected',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      payload: {
        lineId: id(0x210),
        description: 'LCD',
        was: 650_000,
        amount: 600_000,
        reason: 'Salah ketik',
        customerAgreed: false,
      },
    },
    {
      type: 'repair.ticket_cancelled',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      schemaVersion: 2,
      payload: { reason: 'Pelanggan batal', fee: 0, standardFee: 0 },
    },
    {
      type: 'repair.cancel_fee_changed',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      payload: { fee: 20_000, reason: 'Sudah dicek' },
    },
    // An owner takes the cancel back (Buka lagi), then the customer cancels again for good.
    {
      type: 'repair.ticket_reopened',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      schemaVersion: 2,
      payload: { reason: 'Pelanggan jadi servis' },
    },
    {
      type: 'repair.ticket_cancelled',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      schemaVersion: 2,
      payload: { reason: 'Pelanggan batal lagi', fee: 0, standardFee: 0 },
    },
    ...gaveUp(),
    ...repairedElsewhere(),
    ...repairedByAStore(),
    // A third phone is stolen from the shelf: an owner closes it as lost (HP hilang).
    opened(lostTicket, formatTicketNumber(world.deviceId, 3), id(0x2e1)),
    {
      type: 'repair.device_lost',
      entityType: 'repair_ticket',
      entityId: lostTicket,
      payload: { reason: 'Dicuri dari rak', settlement: 'Diganti HP bekas setara' },
    },
    // The first phone comes back under warranty with a dead LCD, which an owner reads as the work.
    ...claimFinished(),

    // auth (the genesis `auth.device_enrolled` is pushed first, by the test)
    {
      type: 'auth.device_changes_transferred',
      entityType: 'device',
      entityId: world.deviceId,
      payload: { fromDeviceIds: [id(0x300)], opCount: 1 },
    },
    {
      type: 'auth.user_switched',
      entityType: 'auth_session',
      entityId: id(6),
      payload: { previousSessionId: null, previousUserId: null },
    },
    credential('auth.pin_changed', { targetUserId: world.userId, verifierRef: world.userId }),
    credential('auth.pin_reset', { targetUserId: world.userId, verifierRef: world.userId }),
    credential('auth.pin_locked_out', {
      consecutiveFailures: 10,
      windowStartedAt: 1_726_000_000_000,
    }),
    credential('auth.pin_lockout_cleared', {}),
    {
      type: 'auth.permission_denied',
      entityType: 'permission_denial',
      payload: {
        permissionId: 'auth.role_manage',
        surface: 'command',
        target: 'auth.manageRole',
        reason: 'not_granted',
        scopeStoreId: null,
        suppressedRepeats: 0,
      },
    },
    {
      type: 'auth.session_ended',
      entityType: 'auth_session',
      entityId: id(6),
      payload: { reason: 'manual_lock' },
    },
    // The store rounds a sale paid all in cash to Rp 500 from now on.
    {
      type: 'sales.cash_rounding_set',
      entityType: 'sales_cash_rounding',
      entityId: world.storeId,
      payload: { step: 500 },
    },
    // Two of the LCD as a paket at one price, for the whole business.
    {
      type: 'sales.paket_set',
      entityType: 'sales_paket',
      entityId: id(0x9a0),
      payload: {
        name: 'Paket LCD',
        items: [{ itemId: part, qty: 2 }],
        price: 750_000,
        archived: false,
      },
    },
    // A month of warranty on accessories, in force when the sale below is made.
    {
      type: 'sales.warranty_set',
      entityType: 'sales_warranty',
      entityId: goods,
      storeId: null,
      payload: { days: 30 },
    },
    // sales: the Reseller customer buys two at the Reseller price, paid in cash after the drawer's
    // count, so the count's difference stays as counted. The cart was opened for a QR first, which
    // the customer did not use.
    {
      type: 'sales.checkout_opened',
      entityType: 'sales_sale',
      entityId: id(0x950),
      payload: { saleNumber: `J-${formatTicketNumber(world.deviceId, 1)}`, total: 800_000 },
    },
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x950),
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 1)}`,
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 2, unitPrice: 400_000 }],
        total: 800_000,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(0x951),
      payload: {
        itemId: part,
        qty: 2,
        sink: { kind: 'sale', id: id(0x950), label: `J-${formatTicketNumber(world.deviceId, 1)}` },
      },
    },
    money('money.charge_recorded', 0x952, {
      document: {
        kind: 'sales.sale',
        id: id(0x950),
        label: `J-${formatTicketNumber(world.deviceId, 1)}`,
      },
      amount: 800_000,
      account: 'sales_revenue',
    }),
    money('money.payment_received', 0x953, {
      document: {
        kind: 'sales.sale',
        id: id(0x950),
        label: `J-${formatTicketNumber(world.deviceId, 1)}`,
      },
      account: 'cash',
      amount: 800_000,
      reference: null,
      tendered: 800_000,
    }),
    { type: 'sales.sale_settled', entityType: 'sales_sale', entityId: id(0x950), payload: {} },
    // The buyer wrote "lcd a14" in a WhatsApp order; the cashier matched it to the part once.
    {
      type: 'sales.order_word_learned',
      entityType: 'sales_order_word',
      entityId: id(0x95f),
      payload: { customerId: customer, said: 'LCD a14', itemId: part },
    },
    // "Penawaran": the counter quotes the Reseller customer an LCD for the week, then withdraws it.
    {
      type: 'sales.quote_issued',
      entityType: 'sales_quote',
      entityId: id(0x9f0),
      payload: {
        quoteNumber: `P-${formatTicketNumber(world.deviceId, 1)}`,
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        discount: null,
        pakets: [],
        total: 400_000,
        validUntil: RELEASED_AT + 7 * 86_400_000,
        note: 'Harga minggu ini',
      },
    },
    // The customer leaves a DP on it, kept as their Titipan.
    money('money.payment_received', 0x9f1, {
      document: { kind: 'customer_deposit', id: customer, label: 'Titipan' },
      account: 'cash',
      amount: 100_000,
      reference: null,
      tendered: 100_000,
    }),
    {
      type: 'sales.quote_down_paid',
      entityType: 'sales_quote',
      entityId: id(0x9f0),
      payload: { entryIds: [id(0x9f1)] },
    },
    {
      type: 'sales.quote_cancelled',
      entityType: 'sales_quote',
      entityId: id(0x9f0),
      payload: { reason: 'Diganti' },
    },
    // "Link pesanan": the owner makes the Reseller customer's order link.
    {
      type: 'sales.order_link_set',
      entityType: 'sales_order_link',
      entityId: customer,
      payload: orderLink(world, customer),
    },
    // "Kirim ke kasir": an order on the cashier's list, opened there, and not bought after all.
    {
      type: 'sales.counter_order_sent',
      entityType: 'sales_counter_order',
      entityId: id(0x9fa),
      payload: {
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 2, unitPrice: 400_000 }],
        pakets: [],
        total: 800_000,
      },
    },
    {
      type: 'sales.counter_order_taken',
      entityType: 'sales_counter_order',
      entityId: id(0x9fa),
      payload: { released: false },
    },
    {
      type: 'sales.counter_order_closed',
      entityType: 'sales_counter_order',
      entityId: id(0x9fa),
      payload: { why: 'cancelled' },
    },
    // A cart emptied before it was paid, one of its items without a price.
    {
      type: 'sales.cart_emptied',
      entityType: 'sales_emptied_cart',
      entityId: id(0x9ee),
      payload: {
        lines: [
          { itemId: id(0x9ef), name: 'LCD Oppo A3s', qty: 2, unitPrice: 250_000 },
          { itemId: id(0x9f0), name: 'Tempered glass', qty: 1, unitPrice: null },
        ],
      },
    },
    {
      type: 'sales.opening_answered',
      entityType: 'sales_opening_answer',
      entityId: world.storeId,
      payload: { none: true },
    },
    // "Mulai pakai Bolusi": the owner copies a bon from the paper book, cancels it as entered on
    // the wrong customer, and enters the customer's old Titipan, then cancels that too.
    {
      type: 'sales.opening_bon_recorded',
      entityType: 'sales_opening_bon',
      entityId: id(0x9e0),
      payload: { customerId: customer, amount: 300_000, dueOn: 1_800_000_000_000, note: null },
    },
    {
      ...money('money.charge_recorded', 0x9e1, {
        document: { kind: 'sales.opening_bon', id: id(0x9e0), label: 'Bon sebelum Bolusi' },
        amount: 300_000,
        account: 'opening_balance',
      }),
      schemaVersion: 2,
    },
    {
      type: 'sales.opening_bon_voided',
      entityType: 'sales_opening_bon',
      entityId: id(0x9e0),
      payload: { reason: 'Salah pelanggan' },
    },
    money('money.charge_reduced', 0x9e2, {
      document: { kind: 'sales.opening_bon', id: id(0x9e0), label: 'Bon sebelum Bolusi' },
      amount: 300_000,
      reason: 'Salah pelanggan',
    }),
    money('money.deposit_opened', 0x9e3, {
      document: { kind: 'customer_deposit', id: customer, label: 'Titipan' },
      amount: 100_000,
      note: null,
    }),
    money('money.deposit_opening_voided', 0x9e3, { reason: 'Salah catat' }),
    // One of the two comes back the next morning (Retur barang): to stock, its price off the sale.
    {
      type: 'sales.sale_returned',
      entityType: 'sales_return',
      entityId: id(0x95a),
      payload: {
        saleId: id(0x950),
        reason: 'Salah tipe',
        lines: [{ itemId: part, qty: 1, damaged: false }],
        amount: 400_000,
      },
    },
    money('money.charge_reduced', 0x95c, {
      document: {
        kind: 'sales.sale',
        id: id(0x950),
        label: `J-${formatTicketNumber(world.deviceId, 1)}`,
      },
      amount: 400_000,
      reason: 'Salah tipe',
    }),
    {
      type: 'inventory.item_sale_reversed',
      schemaVersion: 2,
      entityType: 'inventory_movement',
      entityId: id(0x95b),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x950), label: `J-${formatTicketNumber(world.deviceId, 1)}` },
      },
    },
    // The other piece fails within its category's month of warranty (Klaim garansi): the same
    // part swapped, the faulty one into Rusak, no money.
    {
      type: 'sales.warranty_claimed',
      entityType: 'sales_warranty_claim',
      entityId: id(0x95d),
      payload: { saleId: id(0x950), itemId: part, qty: 1, reason: 'Layar bergaris' },
    },
    {
      type: 'inventory.item_warranty_swapped',
      entityType: 'inventory_movement',
      entityId: id(0x95e),
      payload: {
        itemId: part,
        qty: 1,
        sink: {
          kind: 'warranty',
          id: id(0x95d),
          label: `J-${formatTicketNumber(world.deviceId, 1)}`,
        },
        cause: 'supplier',
      },
      schemaVersion: 2,
    },
    // A second sale of one more, then taken back the same day (Batalkan penjualan): the piece
    // returns and the charge comes off sales revenue, leaving the cash as money to give back.
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x956),
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 2)}`,
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        total: 400_000,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(0x957),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x956), label: `J-${formatTicketNumber(world.deviceId, 2)}` },
      },
    },
    money('money.charge_recorded', 0x958, {
      document: {
        kind: 'sales.sale',
        id: id(0x956),
        label: `J-${formatTicketNumber(world.deviceId, 2)}`,
      },
      amount: 400_000,
      account: 'sales_revenue',
    }),
    money('money.payment_received', 0x959, {
      document: {
        kind: 'sales.sale',
        id: id(0x956),
        label: `J-${formatTicketNumber(world.deviceId, 2)}`,
      },
      account: 'cash',
      amount: 400_000,
      reference: null,
      tendered: 400_000,
    }),
    { type: 'sales.sale_settled', entityType: 'sales_sale', entityId: id(0x956), payload: {} },
    {
      type: 'sales.sale_cancelled',
      entityType: 'sales_sale',
      entityId: id(0x956),
      payload: { reason: 'Salah barang' },
    },
    money('money.charge_reduced', 0x955, {
      document: {
        kind: 'sales.sale',
        id: id(0x956),
        label: `J-${formatTicketNumber(world.deviceId, 2)}`,
      },
      amount: 400_000,
      reason: 'Salah barang',
    }),
    {
      type: 'inventory.item_sale_reversed',
      schemaVersion: 2,
      entityType: 'inventory_movement',
      entityId: id(0x954),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x956), label: `J-${formatTicketNumber(world.deviceId, 2)}` },
      },
    },
    // Jasa: a service category and "Ongkir" in it, sold with no stock and cancelled the same day.
    // Nothing leaves stock or comes back; the cancel's unit holds the service taken back instead.
    {
      type: 'inventory.category_added',
      entityType: 'inventory_category',
      entityId: id(0x960),
      storeId: null,
      schemaVersion: 3,
      payload: { name: 'Jasa', isPart: false, service: true, fields: [], nameFormat: 'Jasa' },
    },
    {
      type: 'inventory.item_added',
      entityType: 'inventory_item',
      entityId: id(0x961),
      storeId: null,
      payload: {
        name: 'Ongkir',
        nameAuto: false,
        code: null,
        barcode: null,
        categoryId: id(0x960),
        values: {},
        tags: [],
        fits: [],
      },
    },
    {
      type: 'sales.prices_set',
      entityType: 'sales_prices',
      entityId: id(0x961),
      storeId: null,
      payload: { prices: [{ categoryId: world.tenantId, price: 25_000 }] },
    },
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x962),
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 3)}`,
        customerId: null,
        categoryId: world.tenantId,
        lines: [{ itemId: id(0x961), name: 'Ongkir', qty: 1, unitPrice: 25_000 }],
        total: 25_000,
      },
    },
    money('money.charge_recorded', 0x963, {
      document: {
        kind: 'sales.sale',
        id: id(0x962),
        label: `J-${formatTicketNumber(world.deviceId, 3)}`,
      },
      amount: 25_000,
      account: 'sales_revenue',
    }),
    money('money.payment_received', 0x964, {
      document: {
        kind: 'sales.sale',
        id: id(0x962),
        label: `J-${formatTicketNumber(world.deviceId, 3)}`,
      },
      account: 'cash',
      amount: 25_000,
      reference: null,
      tendered: 25_000,
    }),
    { type: 'sales.sale_settled', entityType: 'sales_sale', entityId: id(0x962), payload: {} },
    {
      type: 'sales.sale_cancelled',
      entityType: 'sales_sale',
      entityId: id(0x962),
      payload: { reason: 'Tidak jadi dikirim' },
    },
    money('money.charge_reduced', 0x965, {
      document: {
        kind: 'sales.sale',
        id: id(0x962),
        label: `J-${formatTicketNumber(world.deviceId, 3)}`,
      },
      amount: 25_000,
      reason: 'Tidak jadi dikirim',
    }),
    {
      type: 'sales.service_taken_back',
      entityType: 'sales_sale',
      entityId: id(0x962),
      payload: { itemId: id(0x961), qty: 1 },
    },
    // Tukar barang: the piece sold is brought back for another at the same price. Its worth moves to
    // the new sale and no cash does.
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x970),
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 4)}`,
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        total: 400_000,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(0x971),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x970), label: `J-${formatTicketNumber(world.deviceId, 4)}` },
      },
    },
    money('money.charge_recorded', 0x972, {
      document: {
        kind: 'sales.sale',
        id: id(0x970),
        label: `J-${formatTicketNumber(world.deviceId, 4)}`,
      },
      amount: 400_000,
      account: 'sales_revenue',
    }),
    money('money.payment_received', 0x973, {
      document: {
        kind: 'sales.sale',
        id: id(0x970),
        label: `J-${formatTicketNumber(world.deviceId, 4)}`,
      },
      account: 'cash',
      amount: 400_000,
      reference: null,
      tendered: 400_000,
    }),
    { type: 'sales.sale_settled', entityType: 'sales_sale', entityId: id(0x970), payload: {} },
    {
      type: 'sales.sale_exchanged',
      entityType: 'sales_return',
      entityId: id(0x974),
      payload: {
        saleId: id(0x970),
        reason: 'Layar bergaris',
        lines: [{ itemId: part, qty: 1, damaged: true }],
        amount: 400_000,
        exchangeTo: id(0x977),
      },
    },
    money('money.charge_exchanged', 0x975, {
      document: {
        kind: 'sales.sale',
        id: id(0x970),
        label: `J-${formatTicketNumber(world.deviceId, 4)}`,
      },
      amount: 400_000,
      reason: 'Layar bergaris',
      exchangeTo: id(0x977),
    }),
    {
      type: 'inventory.item_exchanged',
      entityType: 'inventory_movement',
      entityId: id(0x976),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x970), label: `J-${formatTicketNumber(world.deviceId, 4)}` },
        exchangeTo: id(0x977),
        damaged: true,
        cause: 'supplier',
      },
    },
    {
      type: 'sales.sale_recorded',
      entityType: 'sales_sale',
      entityId: id(0x977),
      payload: {
        saleNumber: `J-${formatTicketNumber(world.deviceId, 5)}`,
        customerId: customer,
        categoryId: id(0x900),
        lines: [{ itemId: part, name: 'LCD Samsung A14', qty: 1, unitPrice: 400_000 }],
        total: 400_000,
      },
    },
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(0x978),
      payload: {
        itemId: part,
        qty: 1,
        sink: { kind: 'sale', id: id(0x977), label: `J-${formatTicketNumber(world.deviceId, 5)}` },
      },
    },
    money('money.charge_recorded', 0x979, {
      document: {
        kind: 'sales.sale',
        id: id(0x977),
        label: `J-${formatTicketNumber(world.deviceId, 5)}`,
      },
      amount: 400_000,
      account: 'sales_revenue',
    }),
    money('money.refund_paid', 0x97a, {
      document: {
        kind: 'sales.sale',
        id: id(0x970),
        label: `J-${formatTicketNumber(world.deviceId, 4)}`,
      },
      account: 'exchanged_sale',
      amount: 400_000,
      reason: 'Layar bergaris',
      reference: null,
      exchangeTo: id(0x977),
    }),
    money('money.payment_received', 0x97b, {
      document: {
        kind: 'sales.sale',
        id: id(0x977),
        label: `J-${formatTicketNumber(world.deviceId, 5)}`,
      },
      account: 'exchanged_sale',
      amount: 400_000,
      reference: null,
      tendered: null,
    }),
    { type: 'sales.sale_settled', entityType: 'sales_sale', entityId: id(0x977), payload: {} },
    // Bought by the supplier in packs of 10: a nota may be written in packs.
    {
      type: 'inventory.item_pack_set',
      entityType: 'inventory_item',
      entityId: id(8),
      storeId: null,
      payload: { pack: { name: 'Pak', size: 10 } },
    },
    // Titip jual: an owner makes a new item a supplier's and sets the harga setor; the supplier
    // leaves five with no bill, a count finds one gone (owed at the harga setor), and the supplier
    // takes one back (nothing owed).
    {
      type: 'purchasing.supplier_added',
      entityType: 'purchasing_supplier',
      entityId: id(0x9b0),
      storeId: null,
      payload: { name: 'Cahaya Cell', phone: null, note: null },
    },
    {
      type: 'inventory.item_added',
      entityType: 'inventory_item',
      entityId: id(0x9b1),
      storeId: null,
      payload: {
        name: 'Kabel data Type-C',
        nameAuto: false,
        code: null,
        barcode: null,
        categoryId: goods,
        values: {},
        tags: [],
        fits: [],
      },
    },
    {
      type: 'inventory.item_consigned',
      entityType: 'inventory_item',
      entityId: id(0x9b1),
      storeId: null,
      payload: { supplierId: id(0x9b0) },
    },
    {
      type: 'inventory.consignment_priced',
      entityType: 'inventory_consignment',
      entityId: id(0x9b1),
      storeId: null,
      payload: { supplierId: id(0x9b0), payout: CONSIGNED_PAYOUT },
    },
    {
      type: 'purchasing.consignment_received',
      entityType: 'purchasing_consignment_move',
      entityId: id(0x9b2),
      payload: {
        supplierId: id(0x9b0),
        label: 'Cahaya Cell',
        note: null,
        lines: [{ itemId: id(0x9b1), qty: 5 }],
      },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x9b3),
      payload: {
        itemId: id(0x9b1),
        qty: 5,
        source: { kind: 'consignment_receipt', id: id(0x9b2), label: 'Cahaya Cell' },
      },
    },
    {
      type: 'inventory.stock_counted',
      entityType: 'inventory_movement',
      entityId: id(0x9b4),
      payload: { itemId: id(0x9b1), counted: 4, expected: 5, note: 'Hilang satu' },
    },
    {
      type: 'purchasing.consignment_taken_back',
      entityType: 'purchasing_consignment_move',
      entityId: id(0x9b5),
      payload: {
        supplierId: id(0x9b0),
        label: 'Cahaya Cell',
        note: 'Tidak laku',
        lines: [{ itemId: id(0x9b1), qty: 1, place: 'stock' }],
      },
    },
    {
      type: 'inventory.stock_taken_back',
      entityType: 'inventory_movement',
      entityId: id(0x9b6),
      payload: {
        itemId: id(0x9b1),
        qty: 1,
        place: 'stock',
        sink: { kind: 'consignment_return', id: id(0x9b5), label: 'Cahaya Cell' },
      },
    },
    // Harga kirim, a Gudang's, pushed while the test makes this store one (GUDANG_OPS): a markup
    // on the LCD category, and an owner's price on the settled transfer's line.
    {
      type: 'inventory.markup_set',
      entityType: 'inventory_markup',
      entityId: id(9),
      payload: { percent: 15 },
    },
    {
      type: 'inventory.transfer_priced',
      entityType: 'inventory_transfer_price',
      entityId: id(0x703),
      payload: { itemId: id(8), unitPrice: 150_000 },
    },
    // Its first barcode label, printed at the Gudang: the part has no barcode since its edit.
    {
      type: 'inventory.barcode_assigned',
      entityType: 'inventory_item',
      entityId: id(8),
      storeId: null,
      payload: { barcode: shopBarcode(id(8)) },
    },
    // Last, and pushed on its own once the server's clock is past it: nobody collected the
    // cancelled phone, so after the store's 45 days an owner lets it go (Lepas HP).
    {
      type: 'repair.device_released',
      entityType: 'repair_ticket',
      entityId: cancelledTicket,
      timestamp: RELEASED_AT,
      schemaVersion: 2,
      payload: { reason: 'Tidak diambil', photo: photo(16), signature: null },
    },
    // A battery listed for that phone out of it into stock, now that the phone is the shop's.
    {
      type: 'inventory.item_added',
      entityType: 'inventory_item',
      entityId: usedBattery,
      storeId: null,
      timestamp: RELEASED_AT + 1,
      payload: {
        name: 'Baterai A14 bekas',
        nameAuto: false,
        code: null,
        barcode: null,
        categoryId: null,
        values: {},
        tags: [],
        fits: [{ brand: 'Samsung', model: 'Galaxy A14' }],
      },
    },
    {
      type: 'inventory.stock_received',
      entityType: 'inventory_movement',
      entityId: id(0x9fa),
      timestamp: RELEASED_AT + 2,
      payload: {
        itemId: usedBattery,
        qty: 1,
        source: {
          kind: 'donor_phone',
          id: cancelledTicket,
          label: formatTicketNumber(world.deviceId, 2),
        },
      },
    },
    // As the server's own follow-up prices it, which this journey does not run.
    {
      type: 'inventory.stock_costed',
      entityType: 'inventory_cost',
      entityId: id(0x9fa),
      timestamp: RELEASED_AT + 3,
      payload: { itemId: usedBattery, unitCost: 0 },
    },
  ];
}

test('the journey covers every op type a device can push, across every registered module', () => {
  const world = makeWorld(3201, serverCryptoPort);
  const declared = SERVER_MODULES.flatMap((module) => Object.keys(module.operations));
  const pushable = declared.filter((type) => !SERVER_WRITTEN.has(type)).sort();
  const sampled = new Set(['auth.device_enrolled', ...journey(world).map((spec) => spec.type)]);

  expect(pushable.length).toBeGreaterThan(20);
  expect([...sampled, ...ANSWERS_SERVER_WRITTEN].sort()).toEqual(pushable);
  for (const type of SERVER_WRITTEN) expect(declared).toContain(type);
});

/** The journey's ops just before Lepas HP that only a Gudang writes (harga kirim, labels). */
const GUDANG_OPS = 3;

/** Folds the whole journey on PostgreSQL, with the rows it needs from devices it leaves out. */
async function foldJourney(): Promise<ChainWorld> {
  const world = makeWorld(3202, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort);
  await seedWorld(db, world);
  // The author holds every permission, so a refusal here is about the op, never about the role.
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(7),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  await seedUser(db, world.tenantId, ASKER);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: ASKER,
    roleId: id(0x5fe),
    roleName: 'cashier',
    permissionIds: [
      'approvals.use',
      'pay.own',
      'repair.read',
      'repair.quote_change',
      'repair.intake',
      'inventory.read',
      'inventory.count',
    ],
  });
  // The other store, and the transfer it sent here (another store's device, so not in the journey).
  await db
    .insertInto('stores')
    .values({
      id: OTHER_STORE,
      tenantId: world.tenantId,
      name: 'Toko B',
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('stores')
    .values({
      id: GUDANG_STORE,
      tenantId: world.tenantId,
      name: 'Gudang Jakarta',
      kind: 'warehouse',
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('inventoryTransfers')
    .values({
      id: INCOMING_TRANSFER,
      tenantId: world.tenantId,
      storeId: OTHER_STORE,
      toStoreId: world.storeId,
      transferNumber: 'TR-B0B-0001',
      note: null,
      sentBy: ASKER,
      sentAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('inventoryTransferLines')
    .values({
      transferId: INCOMING_TRANSFER,
      position: 0,
      tenantId: world.tenantId,
      itemId: id(8),
      itemName: 'LCD Samsung A14',
      qty: 1,
    })
    .execute();
  // …and the stock that left the other store for it, which reaches this store with the transfer.
  await db
    .insertInto('inventoryMovements')
    .values({
      id: id(0x706),
      tenantId: world.tenantId,
      storeId: OTHER_STORE,
      itemId: id(8),
      kind: 'sent',
      qty: -1,
      counted: null,
      useKind: 'transfer',
      useId: INCOMING_TRANSFER,
      useLabel: 'TR-B0B-0001',
      note: null,
      userId: ASKER,
      at: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('repairStoreJobs')
    .values({
      id: INCOMING_PHONE,
      tenantId: world.tenantId,
      storeId: OTHER_STORE,
      toStoreId: world.storeId,
      ticketId: id(0x709),
      ticketNumber: 'B0B-0001',
      complaint: 'Mati total',
      sentBy: ASKER,
      sentAt: 1_726_000_000_000n,
    })
    .execute();
  // Two asks from the other store, which this store answers.
  for (const requestId of [DECLINED_REQUEST, ANSWERED_REQUEST]) {
    await db
      .insertInto('inventoryStockRequests')
      .values({
        id: requestId,
        tenantId: world.tenantId,
        storeId: OTHER_STORE,
        fromStoreId: world.storeId,
        linesJson: JSON.stringify([{ itemId: id(8), qty: 1 }]),
        note: null,
        createdBy: ASKER,
        createdAt: 1_726_000_000_000n,
        closedAs: null,
        closedBy: null,
        closedAt: null,
        closeReason: null,
        transferId: null,
      })
      .execute();
  }
  // The store's bank account, and two deposits into it the cashier made and the owner flagged
  // missing on the statement (the cashier's own phone, so not in the journey).
  await db
    .insertInto('moneyAccounts')
    .values({
      id: id(0x7a2),
      tenantId: world.tenantId,
      storeId: world.storeId,
      kind: 'transfer',
      name: 'BRI toko',
      active: 1,
      roleIdsJson: null,
      storeIdsJson: null,
      createdAt: 1_726_000_000_000n,
      updatedAt: 1_726_000_000_000n,
      updatedBy: world.userId,
    })
    .execute();
  for (const [n, amount] of [
    [0x7a0, 300_000],
    [0x7a1, 200_000],
  ] as const) {
    await db
      .insertInto('moneyEntries')
      .values({
        id: id(n),
        tenantId: world.tenantId,
        storeId: world.storeId,
        kind: 'cash_moved',
        subKind: 'deposit',
        amount: BigInt(amount),
        account: MISSING_BANK,
        drawer: 'cash',
        reason: 'Setor',
        createdBy: ASKER,
        createdAt: 1_726_000_000_000n,
        checkedOutcome: 'missing',
        checkedBy: world.userId,
        checkedAt: 1_726_000_100_000n,
        documentId: null,
        documentKind: null,
        documentLabel: null,
        category: null,
        firstCounted: null,
        provider: null,
        receiptJson: null,
        reference: null,
        relatedEntryId: null,
        tendered: null,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      })
      .execute();
  }
  // Conflicts are recorded only by the server, so the one the journey acknowledges is seeded.
  await db
    .insertInto('conflicts')
    .values({
      id: id(5),
      tenantId: world.tenantId,
      storeId: world.storeId,
      entityType: 'note',
      entityId: id(4),
      conflictKey: 'note.body',
      severity: 'minor',
      status: 'surfaced',
      opAId: id(0x300),
      opBId: id(0x301),
      detectedAt: 1_726_000_000_000n,
    })
    .execute();
  const ops = [builder.genesis(), ...signAsCommands(builder, journey(world))];

  const identity = await provenIdentity(db, world);
  const result = await processPushBatch(
    productionDeps(),
    identity,
    ops.slice(0, -RELEASED_OPS - GUDANG_OPS),
  );
  // Harga kirim is written only at a Gudang: the store is one for these two.
  await db
    .updateTable('stores')
    .set({ kind: 'warehouse' })
    .where('id', '=', world.storeId)
    .execute();
  const atGudang = await processPushBatch(
    productionDeps(),
    identity,
    ops.slice(-RELEASED_OPS - GUDANG_OPS, -RELEASED_OPS),
  );
  await db.updateTable('stores').set({ kind: 'store' }).where('id', '=', world.storeId).execute();
  const released = await processPushBatch(
    productionDeps(RELEASED_AT + 60_000),
    identity,
    ops.slice(-RELEASED_OPS),
  );

  const refused = [...result.results, ...atGudang.results, ...released.results]
    .map((r, i) => ({ type: ops[i]!.type, ...r }))
    .filter((r) => r.status !== 'accepted');
  // A cart paid by a QR from Bolusi is on record only: the one an old app still opens is refused.
  expect(refused.map((r) => [r.type, 'reason' in r ? r.reason : r.status])).toEqual([
    ['sales.checkout_opened', 'sales.refusal.qrRemoved'],
  ]);
  return world;
}

test('every sampled op is accepted and folds on PostgreSQL', async () => {
  const world = await foldJourney();

  // The label's code is the part's: scanning it at any store finds the part.
  const labelled = await db
    .selectFrom('inventoryItems')
    .select('barcode')
    .where('id', '=', id(8))
    .executeTakeFirstOrThrow();
  expect(labelled.barcode).toBe(shopBarcode(id(8)));

  // The folds landed: each journey's end state is in the server's projections.
  const tickets = await db
    .selectFrom('repairTickets')
    .select(['ticketNumber', 'outcome', 'location', 'downPayment', 'repairTypesJson'])
    .orderBy('ticketNumber')
    .execute();
  expect(tickets).toEqual([
    {
      ticketNumber: formatTicketNumber(world.deviceId, 1),
      outcome: 'repaired',
      location: 'returned',
      downPayment: '150000',
      repairTypesJson: expect.stringContaining('"item":"battery"'),
    },
    {
      ticketNumber: formatTicketNumber(world.deviceId, 2),
      outcome: 'cancelled',
      location: 'released',
      downPayment: null,
      repairTypesJson: '[]',
    },
    {
      ticketNumber: formatTicketNumber(world.deviceId, 3),
      outcome: 'received',
      location: 'lost',
      downPayment: null,
      repairTypesJson: '[]',
    },
    {
      ticketNumber: formatTicketNumber(world.deviceId, 4),
      outcome: 'repaired',
      location: 'in_store',
      downPayment: null,
      repairTypesJson: '[]',
    },
    {
      ticketNumber: formatTicketNumber(world.deviceId, 5),
      outcome: 'cancelled',
      location: 'returned',
      downPayment: null,
      // The grade of the price the customer picked.
      repairTypesJson: expect.stringContaining('"item":"original"'),
    },
    ...[6, 7].map((counter) => ({
      ticketNumber: formatTicketNumber(world.deviceId, counter),
      outcome: 'in_repair',
      location: 'in_store',
      downPayment: null,
      repairTypesJson: '[]',
    })),
  ]);
  const notes = await db.selectFrom('notes').select('archived').execute();
  expect(notes).toEqual([{ archived: true }]);
  // The money folds balance, and the servisan is settled: 100k DP + 500k QRIS, less the owner's 10k.
  const books = await sql<{ debit: string; credit: string }>`
    SELECT SUM(debit) AS debit, SUM(credit) AS credit FROM money_lines
  `.execute(db);
  expect(books.rows[0]!.debit).toBe(books.rows[0]!.credit);
  const owed = await sql<{ balance: string }>`
    SELECT SUM(debit - credit) AS balance FROM money_lines
    WHERE account = 'receivable' AND document_id = ${id(2)}
  `.execute(db);
  expect(Number(owed.rows[0]!.balance)).toBe(0);
  // Each photo is noted under the change that names it, for who may download it (media/reads.ts).
  const intakePhotos = await db
    .selectFrom('mediaReads as r')
    .innerJoin('operations as o', (join) =>
      join.onRef('o.tenantId', '=', 'r.tenantId').on('o.type', '=', 'repair.ticket_opened'),
    )
    .select(['r.mediaId', 'r.deviceId', 'o.deviceId as opDeviceId'])
    .where('r.opType', '=', 'repair.ticket_opened')
    .execute();
  expect(intakePhotos.length).toBeGreaterThan(0);
  // Under the device whose change named it.
  for (const row of intakePhotos) expect(row.deviceId).toBe(row.opDeviceId);
});

test('every report agrees with the others on the folded journey, and each figure opens its records', async () => {
  const world = await foldJourney();
  const stores = (await db.selectFrom('stores').select('id').execute()).map((store) => store.id);
  const run = (req: ReportReq) =>
    appForTenant(world.tenantId, (tdb) =>
      runReport(tdb, req, stores, async () => stores, RELEASED_AT + 120_000, '2024-10-31'),
    );
  // The journey's days, as the whole business and as its one working store.
  for (const storeId of [undefined, world.storeId]) {
    const range = { from: '2024-09-01', to: '2024-10-31', ...(storeId ? { storeId } : {}) };
    const reports = new Map<ReportId, ReportRes>();
    for (const report of REPORTS) reports.set(report, await run({ report, ...range }));
    /** A table's figure: one row's (by key or term), else the total, else every row added up. */
    const figure = (report: ReportId, table: string, column: string, row?: string): number => {
      const found = reports.get(report)!.tables.find((one) => one.id === table)!;
      const at = found.columns.findIndex((one) => one.id === column) - 1;
      if (row !== undefined) {
        const one = found.rows.find((r) => r.key === row || r.term === row);
        return one === undefined ? 0 : one.values[at]!;
      }
      return found.total?.values[at] ?? found.rows.reduce((sum, r) => sum + (r.values[at] ?? 0), 0);
    };
    const line = (name: string) => figure('profit', 'profit', 'amount', `line.${name}`);

    // Laba rugi is what Perbandingan toko, Penjualan, Servisan, Stok and Kontrol staf count.
    expect(figure('stores', 'stores', 'profit')).toBe(figure('profit', 'profit', 'amount'));
    expect(figure('stores', 'stores', 'income')).toBe(
      line('revenue') + line('sales') + line('otherIncome'),
    );
    expect(figure('sales', 'items', 'income')).toBe(line('sales'));
    // `+ 0`: no cost on either side is one zero, whichever sign the sum left it with.
    expect(figure('sales', 'items', 'cost') + 0).toBe(-line('goods') + 0);
    expect(figure('repairs', 'technicians', 'income')).toBe(line('revenue'));
    expect(figure('repairs', 'technicians', 'cost')).toBe(-line('parts'));
    expect(figure('stock', 'stockLosses', 'stockLoss')).toBe(line('stock'));
    expect(figure('staff', 'staff', 'cashDifference')).toBe(line('cash'));
    expect(figure('stores', 'stores', 'cashDifference')).toBe(line('cash'));
    expect(figure('money', 'methods', 'amount')).toBe(figure('stores', 'stores', 'payments'));
    for (const method of ['Cash', 'Qris', 'Edc', 'Transfer']) {
      if (storeId !== undefined) break;
      expect(figure('money', 'methodStores', `method${method}`)).toBe(
        figure('money', 'methods', 'amount', method.toLowerCase()),
      );
    }
    expect(figure('money', 'storeCash', 'cashIn')).toBe(
      figure('money', 'methods', 'amount', 'cash'),
    );
    expect(figure('money', 'storeCredit', 'creditLeft')).toBe(figure('money', 'owed', 'unpaid'));
    // Neraca holds the money Arus kas ends with, and what Stok and Uang say is held and owed.
    expect(figure('balance', 'assets', 'amount', 'asset.money')).toBe(
      figure('cashflow', 'cashflow', 'amount'),
    );
    expect(figure('balance', 'assets', 'amount', 'asset.receivable')).toBe(
      figure('money', 'owed', 'unpaid'),
    );
    expect(figure('balance', 'debts', 'amount', 'debt.suppliers')).toBe(
      figure('money', 'suppliers', 'owed'),
    );
    // Titip jual: the one piece a count found gone is owed at its harga setor; the three still
    // on the shelf are the supplier's, owed nothing and no asset of the store's.
    expect(figure('money', 'suppliers', 'owed', id(0x9b0))).toBe(CONSIGNED_PAYOUT);
    const held = reports.get('stock')!.tables.find((one) => one.id === 'stockStores')!;
    const value = held.columns.findIndex((one) => one.id === 'stockValue') - 1;
    expect(figure('balance', 'assets', 'amount', 'asset.stock')).toBe(
      held.rows.reduce((sum, r) => sum + (r.values[value] ?? 0), 0),
    );
    // Untuk akuntan balances, and each account stands as Neraca and Laba rugi have it.
    const trial = reports.get('accountant')!.tables[0]!;
    expect(trial.total!.values[0]).toBe(trial.total!.values[1]);
    const balanceOf = (term: string) => {
      const one = trial.rows.find((r) => r.term === term);
      return one === undefined ? 0 : one.values[0]! - one.values[1]!;
    };
    expect(balanceOf('acct.stock')).toBe(figure('balance', 'assets', 'amount', 'asset.stock'));
    expect(balanceOf('acct.equipment')).toBe(
      figure('balance', 'assets', 'amount', 'asset.equipment'),
    );
    expect(balanceOf('acct.loans')).toBe(-figure('balance', 'debts', 'amount', 'debt.loans'));
    for (const name of ['stock', 'cash', 'depreciation', 'revenue']) {
      expect(balanceOf(`line.${name}`)).toBe(-line(name));
    }
    // The equipment worn down in the days is what Neraca's equipment lost in them.
    const bought = 3_600_000;
    expect(figure('balance', 'assets', 'amount', 'asset.equipment')).toBe(
      bought + line('depreciation'),
    );

    // Every figure that opens its records adds up to itself, or counts them.
    for (const [report, res] of reports) {
      for (const table of res.tables) {
        for (const column of REPORT_DRILLS[table.id] ?? []) {
          const at = table.columns.findIndex((one) => one.id === column) - 1;
          for (const row of [...table.rows, ...(table.total === null ? [] : [table.total])]) {
            const cell = row.values[at];
            if (cell === null || cell === undefined || cell === 0) continue;
            const records = (
              await run({ report, ...range, open: { table: table.id, column, row: row.key } })
            ).tables[0]!;
            const own = records.columns.findIndex((one) => one.id === column) - 1;
            // A figure the records carry adds up; a count of them is how many there are.
            const listed =
              own >= 0
                ? records.rows.reduce((sum, r) => sum + (r.values[own] ?? 0), 0)
                : records.rows.length;
            expect({ report, table: table.id, column, row: row.key, listed }).toEqual({
              report,
              table: table.id,
              column,
              row: row.key,
              listed: cell,
            });
          }
        }
      }
    }
  }
});

/**
 * Records another store's owner may change from their own store: the business's part catalogue and
 * supplier list are shared by every store (with the warranty days a supplier gives, on its own row
 * or for one part), and the fold bookkeeping moves with any accepted op.
 */
const SHARED_ACROSS_STORES = new Set([
  'projection_watermarks',
  'inventory_item_categories',
  'purchasing_suppliers',
  'purchasing_item_warranties',
  'purchasing_supplier_words',
]);
/** The log and the device directory, which every push writes. */
const PUSH_BOOKKEEPING = new Set([
  'operations',
  'refused_operations',
  'devices',
  'device_anomalies',
  'tenant_op_counters',
  'person_sessions',
  'kysely_migration',
  'kysely_migration_lock',
]);

test('an owner of another store changes nothing of this store through any op type', async () => {
  const world = await foldJourney();
  // Holds every permission there, and works only there, on that store's own device.
  const intruder = {
    ...makeWorld(4404, serverCryptoPort),
    tenantId: world.tenantId,
    storeId: OTHER_STORE,
  };
  await db
    .insertInto('devices')
    .values({
      id: intruder.deviceId,
      tenantId: world.tenantId,
      storeId: OTHER_STORE,
      kind: 'member',
      signingKeyPublic: intruder.publicKeyB64,
      status: 'active',
      enrolledAt: 1_726_000_000_000n,
      lastSeq: 0n,
      lastHash: null,
      lastSyncAt: null,
    })
    .execute();
  await db
    .insertInto('users')
    .values({
      id: intruder.userId,
      tenantId: world.tenantId,
      name: 'Pemilik toko B',
      status: 'active',
      createdAt: 1_726_000_000_000n,
    })
    .execute();
  await db
    .insertInto('userStores')
    .values({ userId: intruder.userId, storeId: OTHER_STORE, tenantId: world.tenantId })
    .execute();
  await db
    .insertInto('userRoles')
    .values({
      tenantId: world.tenantId,
      userId: intruder.userId,
      roleId: id(7),
      storeId: OTHER_STORE,
    })
    .execute();
  const identity = await provenIdentity(db, intruder);
  const builder = new ChainBuilder(intruder, serverCryptoPort);
  await processPushBatch(productionDeps(), identity, [builder.genesis()]);

  const tables = (
    await sql<{ name: string }>`
      SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `.execute(db)
  ).rows
    .map((row) => row.name)
    .filter((name) => !PUSH_BOOKKEEPING.has(name));
  // Every row but the other store's own: what this store and the business hold.
  const outsideB = async (): Promise<Map<string, Set<string>>> => {
    const held = new Map<string, Set<string>>();
    for (const table of tables) {
      const rows = (
        await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(table)}`.execute(db)
      ).rows;
      held.set(
        table,
        new Set(
          rows
            .filter((row) => row.storeId !== OTHER_STORE)
            .map((row) =>
              JSON.stringify(row, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
            ),
        ),
      );
    }
    return held;
  };

  // Each change of the journey, about this store's records, signed as B's owner in B.
  const specs = journey(world).map((spec) => ({
    ...spec,
    storeId: spec.storeId === null ? null : OTHER_STORE,
    userId: intruder.userId,
  }));
  const unitOf = resolveDeps({ forTenant: appForTenant }).opRegistry.unitOf;
  const units = findUnits(
    specs.map((spec) => ({
      type: spec.type,
      entityId: spec.entityId ?? '',
      payload: spec.payload ?? {},
    })),
    unitOf,
  );
  const unitEnd = new Map(units.map((unit) => [unit.start, unit.end]));
  const touched: string[] = [];
  for (let start = 0; start < specs.length;) {
    const end = unitEnd.get(start) ?? start;
    const signed = specs.slice(start, end + 1).map((spec) => builder.append(spec));
    const before = await outsideB();
    await processPushBatch(productionDeps(), identity, signed);
    const after = await outsideB();
    for (const table of tables) {
      if (SHARED_ACROSS_STORES.has(table)) continue;
      const was = before.get(table)!;
      const now = after.get(table)!;
      if (was.size !== now.size || [...was].some((row) => !now.has(row)))
        touched.push(`${signed.map((op) => op.type).join('+')} -> ${table}`);
    }
    start = end + 1;
  }
  expect(touched).toEqual([]);
}, 300_000);
