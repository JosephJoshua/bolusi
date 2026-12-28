/**
 * A `PurchasingRuntime` over in-memory demo orders for the browser preview, built by the repair
 * demo so a delivery received here lands on the same demo shelf the parts list shows. Uses the
 * module's own pure pieces (stage, still to come, the order message) and mirrors the commands'
 * checks closely enough that a reviewer sees the same flow and refusals.
 */
import { DomainError, tablePage, type CommandFrom } from '@bolusi/core';
import type { ReadNotaRes, ThumbnailRef } from '@bolusi/schemas';
import { keepsCounter, storeDayBounds, storeDayOf } from '@bolusi/schemas';

import { demoSpendCheck } from '../money/demo-spend.js';
import { opensAhead } from '../repair/ahead-access.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PURCHASING_REFUSALS } from './rules.js';
import {
  demoStoreKind,
  DEMO_BOOKED_PART,
  DEMO_LESSON_PART,
  DEMO_CONSIGNOR,
  DEMO_WAITED_PART,
  type DemoInventoryRuntime,
} from '../inventory/demo.js';
import { daysOverdue, type ArrivalDays } from '../inventory/reorder.js';
import type { ItemPack } from '../inventory/item-pack.js';
import type { DemoMoneyLedger } from '../money/demo.js';
import { CASH_ACCOUNT, MONEY_PERMISSION } from '../money/constants.js';
import type { DrawerRow } from '../money/queries.js';
import { MONEY_REFUSALS } from '../money/rules.js';
import {
  OWNER_FUNDS,
  PURCHASING_PERMISSION,
  type BillStatus,
  type OrderStatus,
} from './constants.js';
import { allocate, consignmentBalance, takesCreditGivenBack } from './payments/balances.js';
import { missingOn, type IncompleteDeliveryRow } from './incomplete.js';
import { demoClaims } from './claims/demo.js';
import {
  CONSIGNMENT_PAYMENTS_SHOWN,
  type ConsignmentVisitRow,
  type SupplierConsignmentRow,
  lastSettledAt,
} from './consignment/queries.js';
import { demoReturns } from './returns/demo.js';
import {
  SUPPLIER_REFUNDS_SHOWN,
  type PaymentRow,
  type PaymentSourceRow,
} from './payments/queries.js';
import type {
  GudangAccountDetailRow,
  GudangAccountRow,
  GudangArrivalRow,
  GudangPaymentRow,
} from './gudang/queries.js';
import {
  BILL_TABLE,
  billOverdue,
  billTotal,
  listBillsInput,
  type BillDetailRow,
  type BillRow,
} from './bills/queries.js';
import {
  listOrdersInput,
  ORDER_TABLE,
  orderKept,
  orderGoods,
  overdueFirst,
  orderStage,
  voidCoversReturned,
  stillToCome,
  supplierMatches,
  type OrderDetailRow,
  type OrderLineRow,
  type OrderRow,
  type ReceiptCostRow,
  type RepricedDeliveryRow,
  type ReceiptRow,
  type SupplierRow,
} from './queries.js';
import type { PurchasingRuntime } from './runtime.js';
import { notaWord, type NotaReadOutcome } from './nota-match.js';
import type { OftenFaultyOutcome } from './often-faulty-outcome.js';
import type { PhotoCapture } from '../screen-kit/index.js';
import { demoClock, type DemoClock } from '../shared/demo-clock.js';
import { demoSynonyms } from '../shared/demo-search-words.js';
import { costOfPieces } from '../inventory/cost.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import { deliveryCosts, storableCosts } from './bills/landed.js';

/** Parts the preview's stories need short: none is on an order. */
const NEVER_ORDERED: ReadonlySet<string> = new Set([
  DEMO_WAITED_PART,
  DEMO_BOOKED_PART,
  DEMO_LESSON_PART,
]);

export interface DemoPurchasingOptions {
  /** The made-up Kas, which what is paid to and by suppliers moves. */
  readonly money: Pick<
    DemoMoneyLedger,
    'query' | 'run' | 'payoutAccounts' | 'recordPayout' | 'voidPayout' | 'stands' | 'settledAfter'
  >;
  readonly now: number;
  /** The made-up store's clock, when other modules' demos share it. */
  readonly clock?: DemoClock | undefined;
  readonly actor: () => {
    readonly userId: string;
    readonly name: string;
    readonly permissions: readonly string[];
  };
  readonly inventory: DemoInventoryRuntime;
  readonly storeName: string;
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
  /** The demo's camera, for the supplier's nota. */
  readonly capturePhoto?: PhotoCapture | undefined;
}

interface Person {
  readonly userId: string;
  readonly name: string;
}

/** Who bought and paid before the preview opened. */
const DEMO_OWNER: Person = { userId: 'u-andi', name: 'Andi Pratama' };

interface DemoOrder {
  id: string;
  orderNumber: string;
  supplierId: string;
  status: OrderStatus;
  note: string | null;
  by: Person;
  createdAt: number;
  orderedAt: number | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  lines: { itemId: string; name: string; qty: number; inPack?: ItemPack | null }[];
  /** Saved from a form Tanya AI filled. */
  aiDrafted?: boolean;
}

interface DemoBill {
  id: string;
  billNumber: string;
  supplierId: string;
  orderId: string | null;
  supplierRef: string | null;
  billedOn: number;
  dueOn: number | null;
  charges: number;
  discount: number;
  note: string | null;
  status: BillStatus;
  by: Person;
  createdAt: number;
  updatedAt: number;
  voidedAt: number | null;
  voidedBy: Person | null;
  voidReason: string | null;
  lines: { itemId: string; name: string; qty: number; unitPrice: number; pack: ItemPack | null }[];
}

interface DemoPayment {
  id: string;
  supplierId: string;
  billId: string | null;
  amount: number;
  source: string;
  reference: string | null;
  note: string | null;
  /** Paid through "Bayar titip jual". */
  consignment: boolean;
  by: Person;
  createdAt: number;
  voidedAt: number | null;
  voidedBy: Person | null;
  voidReason: string | null;
}

/** The cost in Kas of the seeded return's shipping. */
const seededShipping = 'cash-return-1';

/** The preview business's Gudang, which this store owes for parts it sent. */
export const DEMO_GUDANG_ID = '00000000-0000-4000-8000-0000000064d6';

type Input = Record<string, unknown>;
type Line = { itemId: string; qty: number; unitCost?: number | null };

const DAY = 86_400_000;

/** The demo delivery that brought a part in over its order, which the demo flags in Perlu dicek. */
export const DEMO_OVER_RECEIPT_ID = 'rcpt-over';
/** The demo delivery whose typed price its bill replaced: the done order's first part. */
export const DEMO_REPRICED_MOVEMENT_ID = 'mv-repriced';

export function demoPurchasingRuntime(options: DemoPurchasingOptions): PurchasingRuntime {
  const { now, actor, inventory, money } = options;
  const seededBank = money.payoutAccounts().find((row) => row.kind === 'bank')!.ref;
  const accountOf = (source: string) => {
    const account = money.payoutAccounts().find((row) => row.ref === source);
    return {
      sourceKind: account?.kind ?? ('owner' as const),
      accountName: account?.name ?? null,
      severalDrawers: money.payoutAccounts().filter((row) => row.kind === 'cash').length > 1,
    };
  };
  const person = (): Person => ({ userId: actor().userId, name: actor().name });
  let ids = 0;
  const { now: later, tick: clock } = options.clock ?? demoClock(now);
  const newId = (prefix: string): string => `${prefix}-${String((ids += 1))}`;
  const suppliers: SupplierRow[] = [
    {
      id: 'sup-1',
      name: 'Sumber Jaya Sparepart',
      phone: '0812 4455 6677',
      note: null,
      archived: false,
      warrantyDays: 7,
    },
    {
      id: 'sup-2',
      name: 'Mitra Ponsel Jayapura',
      phone: '0821 9988 1122',
      note: 'Kirim lewat kapal, 3 hari',
      archived: false,
      warrantyDays: 14,
    },
    {
      id: 'sup-3',
      name: 'Toko Abadi',
      phone: null,
      note: null,
      archived: false,
      warrantyDays: null,
    },
    {
      id: 'sup-4',
      name: 'Cahaya Cell Sorong',
      phone: '0852 4411 2233',
      note: null,
      archived: false,
      warrantyDays: 30,
    },
    {
      id: 'sup-5',
      name: 'Global Part Makassar',
      phone: '0811 4200 7788',
      note: null,
      archived: false,
      warrantyDays: null,
    },
    {
      id: 'sup-6',
      name: 'Sinar Ponsel Manokwari',
      phone: null,
      note: null,
      archived: false,
      warrantyDays: null,
    },
    {
      id: 'sup-7',
      name: 'Jaya Abadi Aksesoris',
      phone: '0813 4400 5566',
      note: null,
      archived: false,
      warrantyDays: null,
    },
  ];
  const orders: DemoOrder[] = [];
  const notaPhotos: { mediaId: string; orderId: string; addedAt: number }[] = [];
  /** Per supplier, its nota words for parts, as receipts kept them. */
  const supplierWords = new Map<string, Map<string, string>>();
  type DemoReceiptLine = ReceiptRow['lines'][number] & { movementId: string };
  const receipts: (Omit<ReceiptRow, 'lines' | 'reversible'> & {
    orderId: string;
    lines: DemoReceiptLine[];
  })[] = [];
  let counter = 0;
  const nextNumber = (): string => `PO-W4M-${String((counter += 1)).padStart(4, '0')}`;

  const bills: DemoBill[] = [];
  const payments: DemoPayment[] = [];
  // The business's Gudang in Jakarta: two Kiriman came in at harga kirim, one bank payment so far.
  const gudang = { id: DEMO_GUDANG_ID, name: 'Gudang Jakarta' };
  const gudangArrivals: GudangArrivalRow[] = [
    // Two LCDs that came in wrong, sent back to the Gudang: they lower what the store owes.
    {
      arrivalId: 'gt-back-1',
      transferId: 'gt-back-1',
      transferNumber: 'TR-K7Q-0003',
      at: now - 2 * DAY,
      amount: -640_000,
      unpriced: 0,
      sentBack: true,
    },
    {
      arrivalId: 'ga-2',
      transferId: 'gt-2',
      transferNumber: 'TR-JKT-0009',
      at: now - 3 * DAY,
      amount: 1_820_000,
      unpriced: 0,
    },
    {
      arrivalId: 'ga-1',
      transferId: 'gt-1',
      transferNumber: 'TR-JKT-0007',
      at: now - 12 * DAY,
      amount: 4_350_000,
      unpriced: 0,
    },
  ];
  const gudangPayments: GudangPaymentRow[] = [
    {
      id: 'gp-1',
      gudangId: DEMO_GUDANG_ID,
      amount: 4_000_000,
      source: seededBank,
      ...accountOf(seededBank),
      reference: 'TRF 0412 7781',
      note: null,
      createdByName: 'Pak Yosef',
      createdAt: now - 5 * DAY,
      voidedAt: null,
      voidedByName: null,
      voidReason: null,
      drawerSettled: false,
    },
  ];
  const gudangAccount = (): GudangAccountDetailRow => {
    const received = gudangArrivals
      .filter((row) => row.sentBack !== true)
      .reduce((sum, row) => sum + row.amount, 0);
    const returned = gudangArrivals
      .filter((row) => row.sentBack === true)
      .reduce((sum, row) => sum - row.amount, 0);
    const paid = gudangPayments
      .filter((row) => row.voidedAt === null)
      .reduce((sum, row) => sum + row.amount, 0);
    return {
      gudangId: gudang.id,
      received,
      returned,
      paid,
      owed: received - returned - paid,
      unpriced: 0,
      arrivals: gudangArrivals,
      payments: [...gudangPayments]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((p) => ({ ...p, drawerSettled: money.settledAfter(p.id) })),
    };
  };
  /** Money suppliers gave back, off their credit. */
  const refunds: {
    id: string;
    supplierId: string;
    amount: number;
    account: string;
    reference: string | null;
    by: string;
    createdAt: number;
  }[] = [];
  let billCounter = 0;
  const nextBillNumber = (): string => `TG-W4M-${String((billCounter += 1)).padStart(4, '0')}`;

  const itemName = async (itemId: string): Promise<string> =>
    (await inventory.query('getItem', { itemId })).rows[0]?.name ?? itemId;

  const returns = demoReturns({
    clock,
    newId: (prefix) => newId(prefix),
    actor: person,
    orderNumber: (orderId) => orders.find((o) => o.id === orderId)?.orderNumber ?? null,
    supplierName: (supplierId) => suppliers.find((s) => s.id === supplierId)?.name ?? '',
    billNumber: (billId) => bills.find((b) => b.id === billId)?.billNumber ?? null,
    itemName,
    requireSupplier: (supplierId) => requireSupplier(supplierId),
    requireBill: (billId, supplierId) => requireOpenBill(billId, supplierId),
    creditWith: (supplierId) => balances().creditLeft.get(supplierId) ?? 0,
    moveStock: inventory.returnDemoStock,
    undoStock: inventory.reverseDemoReturn,
    reversible: inventory.demoReversible,
  });

  const claims = demoClaims({
    suppliers: () => suppliers,
    isItem: (itemId) => inventory.demoItem(itemId) !== null,
    stock: inventory.demoSupplierFaults,
    supplierOfReceipt: () =>
      new Map(
        receipts
          .filter((receipt) => receipt.voidedAt === null)
          .map((receipt) => [
            receipt.id,
            orders.find((order) => order.id === receipt.orderId)!.supplierId,
          ]),
      ),
    salesOfClaims: () =>
      actor().permissions.includes(SALES_PERMISSION.read) ? inventory.demoSalesOfClaims : new Map(),
    seedRusak: inventory.seedDemoRusak,
    returnSupplier: (returnId) => returns.supplierOf(returnId),
    drawers: async () => {
      const may = (id: string) => actor().permissions.includes(id);
      if (!may(MONEY_PERMISSION.read) || !may(MONEY_PERMISSION.moveCash)) return [];
      const drawers = (await money.query('drawers', {})).rows as readonly DrawerRow[];
      const owner = may(MONEY_PERMISSION.manageAccounts);
      return Promise.all(
        drawers
          .filter((row) => row.usable && row.active)
          .map(async ({ ref, name, cashOutLimit }) => {
            const taken = (await money.query('cashedOutToday', { drawer: ref, at: later() }))
              .rows as readonly { readonly total: number }[];
            return {
              ref,
              name,
              limit: owner ? null : cashOutLimit,
              takenToday: taken[0]!.total,
            };
          }),
      );
    },
    payShipping: async (returnId, { amount, drawer, reason, category, receipt }) => {
      const cost = await money.run('moveCash', {
        kind: 'expense',
        amount,
        reason,
        account: null,
        drawer: drawer ?? CASH_ACCOUNT,
        category: category ?? null,
        receipt,
        shippingOfReturn: returnId,
      });
      return (cost as { readonly entryId: string }).entryId;
    },
    // What the preview was seeded with was paid before its Kas began.
    stands: (entryId) => entryId === seededShipping || money.stands(entryId),
  });

  const itemPack = (itemId: string): ItemPack | null => inventory.demoItem(itemId)?.pack ?? null;
  const cameOn = (order: DemoOrder): readonly DemoReceiptLine[] =>
    receipts
      .filter((receipt) => receipt.orderId === order.id && receipt.voidedAt === null)
      .flatMap((receipt) => receipt.lines);
  const lineOf = (order: DemoOrder, line: DemoOrder['lines'][number]): OrderLineRow => ({
    ...line,
    inPack: line.inPack ?? null,
    itemPack: itemPack(line.itemId),
    received: cameOn(order)
      .filter((got) => got.itemId === line.itemId)
      .reduce((sum, got) => sum + got.qty, 0),
    returned: returns.sentBack(order.id, line.itemId),
  });
  const linesOf = (order: DemoOrder): OrderLineRow[] =>
    order.lines.map((line) => lineOf(order, line));
  /** What its deliveries brought that it never asked for, as `goodsOf` lists it. */
  const unorderedOf = (order: DemoOrder): OrderLineRow[] => {
    const names = new Map(cameOn(order).map((line) => [line.itemId, line.name]));
    for (const line of order.lines) names.delete(line.itemId);
    return [...names]
      .map(([itemId, name]) => lineOf(order, { itemId, name, qty: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  };
  const goodsOf = (order: DemoOrder): readonly OrderLineRow[] =>
    orderGoods({ lines: linesOf(order), unordered: unorderedOf(order) });
  /** How many days each supplier takes to deliver, as Perlu dipesan counts them at `at`. */
  const arrivalsAt = async (at: number | null): Promise<ReadonlyMap<string, ArrivalDays>> => {
    if (at === null || !inventory.hasPermission(INVENTORY_PERMISSION.read)) return new Map();
    const { sources } = (await inventory.query('reorderSources', { now: at })).rows[0]!;
    return new Map(
      sources.flatMap((source) =>
        source.kind === 'supplier' ? [[source.id, source.arrival] as const] : [],
      ),
    );
  };
  const row = (
    order: DemoOrder,
    at: number | null,
    arrivals: ReadonlyMap<string, ArrivalDays>,
  ): OrderRow => {
    const lines = linesOf(order);
    const stage = orderStage(order.status, lines);
    const takes = arrivals.get(order.supplierId);
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      supplierId: order.supplierId,
      supplierName: suppliers.find((s) => s.id === order.supplierId)?.name ?? '',
      status: order.status,
      stage,
      lineCount: lines.length,
      orderedQty: lines.reduce((sum, line) => sum + line.qty, 0),
      receivedQty: lines.reduce((sum, line) => sum + line.received, 0),
      createdAt: order.createdAt,
      orderedAt: order.orderedAt,
      overdueDays:
        stage === 'ordered' && order.orderedAt !== null && at !== null && takes !== undefined
          ? daysOverdue(order.orderedAt, takes, at)
          : null,
    };
  };
  const detail = (
    order: DemoOrder,
    at: number | null,
    arrivals: ReadonlyMap<string, ArrivalDays>,
  ): OrderDetailRow => ({
    ...row(order, at, arrivals),
    supplierPhone: suppliers.find((s) => s.id === order.supplierId)?.phone ?? null,
    note: order.note,
    createdBy: order.by.userId,
    createdByName: order.by.name,
    aiDrafted: order.aiDrafted === true,
    cancelledAt: order.cancelledAt,
    cancelReason: order.cancelReason,
    lines: linesOf(order),
    unordered: unorderedOf(order),
    receipts: receipts
      .filter((r) => r.orderId === order.id)
      .sort((a, b) => b.at - a.at)
      .map((receipt) => ({
        id: receipt.id,
        at: receipt.at,
        userId: receipt.userId,
        userName: receipt.userName,
        note: receipt.note,
        voidedAt: receipt.voidedAt,
        voidedByName: receipt.voidedByName,
        voidReason: receipt.voidReason,
        lines: receipt.lines.map(({ itemId, name, qty }) => ({ itemId, name, qty })),
        reversible:
          receipt.voidedAt === null &&
          voidCoversReturned(receipt.lines, goodsOf(order)) &&
          inventory.demoReversible(receipt.id, receipt.lines),
      })),
    notaPhotos: notaPhotos
      .filter((photo) => photo.orderId === order.id)
      .sort((a, b) => b.addedAt - a.addedAt)
      .map(({ mediaId, addedAt }) => ({
        mediaId,
        addedAt,
        ref: {
          kind: 'signed' as const,
          mediaId,
          sha256: '0'.repeat(64),
          mime: 'image/jpeg' as const,
        },
      })),
    supplierWords: [...(supplierWords.get(order.supplierId) ?? new Map<string, string>())]
      .filter(([, itemId]) => order.lines.some((line) => line.itemId === itemId))
      .map(([word, itemId]) => ({ word, itemId })),
  });
  const find = (orderId: unknown): DemoOrder => {
    const order = orders.find((o) => o.id === orderId);
    if (order === undefined)
      throw new DomainError('ENTITY_NOT_FOUND', { entityId: String(orderId) });
    return order;
  };
  const invalid = (field: string, issue: string) =>
    new DomainError('VALIDATION_FAILED', { field, issue });
  const named = async (lines: readonly Line[]) =>
    Promise.all(lines.map(async (line) => ({ ...line, name: await itemName(line.itemId) })));
  /** A supplier's Titip jual is never ordered or billed: it is paid as it sells. */
  const requireOwnGoods = (itemIds: readonly string[]): void => {
    if (itemIds.every((id) => inventory.demoConsignment.ownerOf(id) === null)) return;
    throw PURCHASING_REFUSALS.refuse('consignedItem', { code: 'VALIDATION_FAILED' });
  };

  // Titip jual: what each supplier's pieces that are gone come to, as balances.ts reads it.
  const consignmentTotal = (supplierId: string): number =>
    inventory.demoConsignment.entries(supplierId).reduce((sum, entry) => sum + entry.amount, 0);
  /** Money paid through "Bayar titip jual": it pays Titip jual and no bill (balances.ts). */
  const consignmentPaid = (supplierId: string): number =>
    payments
      .filter((p) => p.consignment && p.supplierId === supplierId && p.voidedAt === null)
      .reduce((sum, p) => sum + p.amount, 0);
  const balances = (withoutPayment?: string) =>
    allocate(
      bills
        .filter((b) => b.status === 'open')
        .map((b) => ({ ...b, total: billTotal(b.lines, b.charges - b.discount) })),
      [
        ...payments.filter((p) => p.voidedAt === null && !p.consignment && p.id !== withoutPayment),
        ...returns.creditParts(),
        ...refunds.map((r) => ({ supplierId: r.supplierId, billId: null, amount: -r.amount })),
      ],
    );
  /** The visits so far, newest first: the seeded delivery, then what the preview records. */
  const visits: (ConsignmentVisitRow & {
    supplierId: string;
    lines: { itemId: string; qty: number }[];
  })[] = [
    {
      id: 'demo-titip-1',
      supplierId: DEMO_CONSIGNOR,
      direction: 'in',
      at: now - 12 * DAY,
      userName: 'Siti Rahayu',
      note: null,
      pieces: 36,
      lines: [
        { itemId: 'item-demo-titip-kabel', qty: 20 },
        { itemId: 'item-demo-titip-earphone', qty: 10 },
        { itemId: 'item-demo-titip-powerbank', qty: 6 },
      ],
    },
  ];
  inventory.demoConsignment.nameSuppliers(() =>
    suppliers.map((s) => ({ id: s.id, name: s.name, archived: s.archived })),
  );
  const paymentRow = (payment: DemoPayment): PaymentRow => ({
    id: payment.id,
    supplierId: payment.supplierId,
    billId: payment.billId,
    consignment: payment.consignment,
    amount: payment.amount,
    source: payment.source,
    ...accountOf(payment.source),
    reference: payment.reference,
    note: payment.note,
    createdBy: payment.by.userId,
    createdByName: payment.by.name,
    createdAt: payment.createdAt,
    voidedAt: payment.voidedAt,
    voidedByName: payment.voidedBy?.name ?? null,
    voidReason: payment.voidReason,
    drawerSettled: payment.voidedAt === null && money.settledAfter(payment.id),
  });
  const billRow = (bill: DemoBill): BillRow => {
    const total = billTotal(bill.lines, bill.charges - bill.discount);
    const paid = bill.status === 'open' ? (balances().paid.get(bill.id) ?? 0) : 0;
    return {
      ...billFields0(bill),
      total,
      paid,
      balance: bill.status === 'open' ? total - paid : 0,
      opening: bill.lines.length === 0,
    };
  };
  const billFields0 = (bill: DemoBill) => ({
    id: bill.id,
    billNumber: bill.billNumber,
    supplierId: bill.supplierId,
    supplierName: suppliers.find((s) => s.id === bill.supplierId)?.name ?? '',
    supplierRef: bill.supplierRef,
    orderId: bill.orderId,
    orderNumber: orders.find((o) => o.id === bill.orderId)?.orderNumber ?? null,
    billedOn: bill.billedOn,
    dueOn: bill.dueOn,
    status: bill.status,
    createdAt: bill.createdAt,
    updatedAt: bill.updatedAt,
  });
  const requireSupplier = (supplierId: unknown): void => {
    if (suppliers.some((s) => s.id === supplierId)) return;
    throw PURCHASING_REFUSALS.refuse('supplierNotFound', { code: 'ENTITY_NOT_FOUND' });
  };
  /** A nota is for a placed order of the supplier who sent it. */
  const requireBillOrder = (supplierId: string, orderId: string | null): void => {
    requireSupplier(supplierId);
    if (orderId === null) return;
    const order = orders.find((o) => o.id === orderId);
    if (order === undefined) {
      throw PURCHASING_REFUSALS.refuse('orderNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    if (order.status === 'draft') throw PURCHASING_REFUSALS.refuse('orderNotPlaced');
    if (order.supplierId !== supplierId) {
      throw PURCHASING_REFUSALS.refuse('orderOtherSupplier', { code: 'VALIDATION_FAILED' });
    }
  };
  /** A payment or credit note names a standing bill of the same supplier. */
  const requireOpenBill = (billId: string, supplierId: string): void => {
    const bill = bills.find((b) => b.id === billId);
    if (bill === undefined) {
      throw PURCHASING_REFUSALS.refuse('billNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    if (bill.status === 'void') throw PURCHASING_REFUSALS.refuse('billVoid');
    if (bill.supplierId !== supplierId) {
      throw PURCHASING_REFUSALS.refuse('billOtherSupplier', { code: 'VALIDATION_FAILED' });
    }
  };
  const billDetail = (bill: DemoBill): BillDetailRow => {
    const order = orders.find((o) => o.id === bill.orderId);
    const onOrder = order === undefined ? undefined : linesOf(order);
    return {
      ...billRow(bill),
      charges: bill.charges,
      discount: bill.discount,
      note: bill.note,
      createdBy: bill.by.userId,
      createdByName: bill.by.name,
      createdAt: bill.createdAt,
      voidedAt: bill.voidedAt,
      voidedByName: bill.voidedBy?.name ?? null,
      voidReason: bill.voidReason,
      lines: bill.lines.map((line) => {
        const ordered = onOrder?.find((one) => one.itemId === line.itemId);
        return {
          itemId: line.itemId,
          name: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
          amount: line.qty * line.unitPrice,
          pack: line.pack,
          pieces: line.qty * (line.pack?.size ?? 1),
          itemPack: itemPack(line.itemId),
          ordered: onOrder === undefined ? null : (ordered?.qty ?? null),
          received: onOrder === undefined ? null : (ordered?.received ?? 0),
          billedElsewhere: bills
            .filter((b) => b.id !== bill.id && b.status === 'open' && b.orderId === bill.orderId)
            .flatMap((b) => b.lines)
            .filter((l) => l.itemId === line.itemId)
            .reduce((sum, l) => sum + l.qty * (l.pack?.size ?? 1), 0),
        };
      }),
      payments: payments.filter((p) => p.billId === bill.id).map(paymentRow),
      fromCredit: bill.status === 'open' ? (balances().fromCredit.get(bill.id) ?? 0) : 0,
      supplierCredit: balances().credit.get(bill.supplierId) ?? 0,
    };
  };
  const findBill = (billId: unknown): DemoBill => {
    const bill = bills.find((b) => b.id === billId);
    if (bill === undefined) throw new DomainError('ENTITY_NOT_FOUND', { entityId: String(billId) });
    if (bill.status === 'void') throw invalid('billId', 'bill is void');
    return bill;
  };
  /** The bill's details as the commands take them, each part named as the list names it. */
  const billFields = async (input: Input, had: DemoBill['lines'] = []) => {
    const ref = typeof input['supplierRef'] === 'string' ? input['supplierRef'].trim() : '';
    const dueOn = (input['dueOn'] as number | null | undefined) ?? null;
    if (dueOn !== null && dueOn < Number(input['billedOn'])) {
      throw invalid('dueOn', 'due before the bill date');
    }
    const orderId = (input['orderId'] as string | null | undefined) ?? null;
    requireBillOrder(String(input['supplierId']), orderId);
    const billed = input['lines'] as { itemId: string; pack?: ItemPack | null }[];
    for (const { itemId, pack } of billed) {
      const before = had.filter((line) => line.itemId === itemId);
      // A line the bill already had stays, whatever its item became.
      if (before.length === 0) requireOwnGoods([itemId]);
      if (pack == null) continue;
      const known = [
        itemPack(itemId)?.size,
        ...before.map((line) => line.pack?.size),
        ...(orders.find((o) => o.id === orderId)?.lines ?? [])
          .filter((line) => line.itemId === itemId)
          .map((line) => line.inPack?.size),
      ];
      if (!known.includes(pack.size)) {
        throw PURCHASING_REFUSALS.refuse('wrongPack', { code: 'VALIDATION_FAILED' });
      }
    }
    return {
      supplierId: String(input['supplierId']),
      orderId,
      supplierRef: ref === '' ? null : ref,
      billedOn: Number(input['billedOn']),
      dueOn,
      charges: Number(input['charges'] ?? 0),
      discount: Number(input['discount'] ?? 0),
      note: (input['note'] as string | null | undefined) ?? null,
      lines: await Promise.all(
        (
          input['lines'] as {
            itemId: string;
            qty: number;
            unitPrice: number;
            pack?: ItemPack | null;
          }[]
        ).map(async (line) => ({
          ...line,
          pack: line.pack ?? null,
          name: await itemName(line.itemId),
        })),
      ),
    };
  };
  // Pages photographed before any order ("Isi dari foto nota"), each as the demo's AI read it.
  const looseNota = new Map<string, ReadNotaRes>();
  /** A nota for goods bought on the spot: parts of Barang in the supplier's shorthand, a few a page. */
  const readLooseNota = async (mediaId: string): Promise<ReadNotaRes> => {
    const kept = looseNota.get(mediaId);
    if (kept !== undefined) return kept;
    const parts = (await inventory.query('listItems', { limit: 50, stockOnly: true })).rows.filter(
      ({ id }) => id !== DEMO_LESSON_PART,
    );
    const page = demoLooseNota(
      parts.map((part) => part.name),
      looseNota.size,
    );
    looseNota.set(mediaId, page);
    return page;
  };
  /** The page a nota photo is: its place among the order's photos since its last delivery. */
  const notaPageOf = (mediaId: string): ReadNotaRes | null => {
    const loose = looseNota.get(mediaId);
    if (loose !== undefined) return loose;
    const photo = notaPhotos.find((one) => one.mediaId === mediaId);
    if (photo === undefined) return null;
    const order = find(photo.orderId);
    const lastReceipt = Math.max(
      0,
      ...receipts
        .filter((one) => one.orderId === order.id && one.at < photo.addedAt)
        .map((one) => one.at),
    );
    const index = notaPhotos
      .filter((one) => one.orderId === order.id && one.addedAt > lastReceipt)
      .sort((a, b) => a.addedAt - b.addedAt)
      .indexOf(photo);
    return demoNota(linesOf(order))[index] ?? EMPTY_PAGE;
  };
  const notaTwice = (
    fields: { supplierId: string; supplierRef: string | null },
    id: string | null,
  ) =>
    fields.supplierRef !== null &&
    bills.some(
      (b) =>
        b.id !== id &&
        b.status === 'open' &&
        b.supplierId === fields.supplierId &&
        b.supplierRef?.toLowerCase() === fields.supplierRef?.toLowerCase(),
    );

  /**
   * The deliveries of an order that stand, newest first, each part in the order's own order and what
   * was never ordered after them.
   */
  const deliveriesOf = (order: DemoOrder) =>
    receipts
      .filter((receipt) => receipt.orderId === order.id && receipt.voidedAt === null)
      .sort((a, b) => b.at - a.at)
      .flatMap((receipt) =>
        goodsOf(order).flatMap((ordered) =>
          receipt.lines
            .filter((line) => line.itemId === ordered.itemId)
            .map((line) => ({ ...line, receiptId: receipt.id, at: receipt.at })),
        ),
      );
  const landedOf = (orderId: string) =>
    storableCosts(bills.filter((bill) => bill.orderId === orderId && bill.status === 'open'));
  /** Deliveries whose price a bill set after they came in, with when a bill last changed. */
  const pricedByBills = new Map<string, number>();
  /** What the order's standing bills say its deliveries cost, as `priceDeliveriesOps` writes it. */
  const bringToBills = (orderId: string | null, wanted?: ReadonlySet<string>): void => {
    const order = orders.find((one) => one.id === orderId);
    if (order === undefined) return;
    for (const [movementId, cost] of deliveryCosts(landedOf(order.id), deliveriesOf(order))) {
      if (wanted !== undefined && !wanted.has(movementId)) continue;
      const priced = costOfPieces(cost.total, cost.qty);
      const was = inventory.demoCostOf(movementId);
      if (was?.unitCost === priced.unitCost && was.totalCost === priced.totalCost) continue;
      inventory.priceDemoStock(movementId, priced);
      // Named deliveries are priced as they are counted in.
      if (wanted === undefined)
        pricedByBills.set(movementId, Math.max(...bills.map((bill) => bill.updatedAt)));
    }
  };
  const priceDeliveries: typeof bringToBills = (orderId, wanted) => {
    const may = actor().permissions;
    if (may.includes(INVENTORY_PERMISSION.receive) && may.includes(INVENTORY_PERMISSION.readCost)) {
      bringToBills(orderId, wanted);
    }
  };

  const receive = (
    order: DemoOrder,
    lines: readonly Line[],
    at: number,
    note: string | null,
    more: { readonly id?: string; readonly by?: Person; readonly firstMovementId?: string } = {},
  ): string => {
    const id = more.id ?? newId('rcpt');
    const by = more.by ?? person();
    receipts.push({
      id,
      orderId: order.id,
      at,
      userId: by.userId,
      userName: by.name,
      note,
      voidedAt: null,
      voidedByName: null,
      voidReason: null,
      lines: lines.map((line, index) => ({
        itemId: line.itemId,
        qty: line.qty,
        name:
          order.lines.find((l) => l.itemId === line.itemId)?.name ??
          inventory.demoItem(line.itemId)?.name ??
          '',
        movementId: inventory.receiveDemoStock(
          line.itemId,
          line.qty,
          { id, label: order.orderNumber },
          line.unitCost ?? null,
          {
            at,
            ...(index === 0 && more.firstMovementId !== undefined
              ? { id: more.firstMovementId }
              : {}),
          },
        ),
      })),
    });
    return id;
  };

  /** The same shop twice on the list is refused, as `addSupplier` and `editSupplier` do. */
  const requireNewName = (name: string, except?: string): void => {
    if (
      suppliers.some(
        (s) => s.id !== except && !s.archived && s.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw PURCHASING_REFUSALS.refuseOnDevice('supplierNameUsed');
    }
  };

  // Perlu dipesan reads these orders as restock-supplies.ts reads them on a device.
  inventory.setDemoReorderSupplies(
    () =>
      orders
        .filter((order) => order.status !== 'cancelled')
        .map((order) => {
          const supplier = suppliers.find((one) => one.id === order.supplierId);
          const draft = order.status === 'draft';
          const firstIn = receipts
            .filter((receipt) => receipt.orderId === order.id && receipt.voidedAt === null)
            .map((receipt) => receipt.at)
            .sort((a, b) => a - b)[0];
          return {
            source: { kind: 'supplier' as const, id: order.supplierId },
            name: supplier?.name ?? null,
            retired: supplier?.archived ?? true,
            asked: !draft,
            askedAt: order.orderedAt ?? order.createdAt,
            arrivedAt: draft ? null : (firstIn ?? null),
            lines: linesOf(order).map((line) => ({
              itemId: line.itemId,
              coming: draft ? 0 : Math.max(0, line.qty - line.received),
              drafted: draft ? line.qty : 0,
            })),
          };
        }),
    () =>
      suppliers.map(({ id, name, archived }) => ({
        kind: 'supplier' as const,
        id,
        name,
        retired: archived,
      })),
  );

  const recordVisit = (direction: 'in' | 'out', input: Input): { moveId: string } => {
    const supplierId = String(input['supplierId']);
    const supplier = suppliers.find((s) => s.id === supplierId);
    const lines = input['lines'] as { itemId: string; qty: number; place?: 'stock' | 'rusak' }[];
    const theirs = new Set(inventory.demoConsignment.itemsOf(supplierId).map((i) => i.itemId));
    if (supplier === undefined || lines.some((line) => !theirs.has(line.itemId))) {
      throw PURCHASING_REFUSALS.refuse('notConsignedHere', { code: 'VALIDATION_FAILED' });
    }
    const id = newId('titip');
    for (const line of lines) {
      inventory.demoConsignment.move(
        direction,
        { itemId: line.itemId, qty: line.qty, place: line.place ?? 'stock' },
        { id, label: supplier.name },
      );
    }
    const note = typeof input['note'] === 'string' ? input['note'].trim() : '';
    visits.unshift({
      id,
      supplierId,
      direction,
      at: clock(),
      userName: actor().name,
      note: note === '' ? null : note,
      pieces: lines.reduce((sum, line) => sum + line.qty, 0),
      lines: lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
    });
    return { moveId: id };
  };
  const queries: Record<string, (input: Input) => Promise<unknown>> = {
    ...returns.queries,
    ...claims.queries,
    gudangAccounts: () => {
      const { gudangId, received, returned, paid, owed, unpriced } = gudangAccount();
      const rows: GudangAccountRow[] = [{ gudangId, received, returned, paid, owed, unpriced }];
      return Promise.resolve({ rows, nextCursor: null });
    },
    gudangAccount: () => Promise.resolve({ rows: [gudangAccount()], nextCursor: null }),
    gudangPayment: (input) =>
      Promise.resolve({
        rows: gudangPayments.filter((p) => p.id === input['paymentId']),
        nextCursor: null,
      }),
    paymentParties: (input) => {
      const ids = input['ids'] as readonly string[];
      return Promise.resolve({
        rows: [
          ...[...payments, ...refunds]
            .filter((row) => ids.includes(row.id))
            .map((row) => ({
              id: row.id,
              kind: 'supplier',
              partyId: row.supplierId,
              name: suppliers.find((one) => one.id === row.supplierId)?.name ?? null,
            })),
          ...gudangPayments
            .filter((row) => ids.includes(row.id))
            .map((row) => ({ id: row.id, kind: 'gudang', partyId: row.gudangId, name: null })),
        ],
        nextCursor: null,
      });
    },
    supplierPaymentGivenBack: (input) => {
      const payment = payments.find((p) => p.id === input['paymentId']);
      if (payment === undefined || payment.consignment) {
        return Promise.resolve({ rows: [], nextCursor: null });
      }
      const left = (withoutPayment?: string) =>
        balances(withoutPayment).creditLeft.get(payment.supplierId) ?? 0;
      const givenBack = takesCreditGivenBack(left(), left(payment.id));
      return Promise.resolve({ rows: [{ givenBack }], nextCursor: null });
    },
    supplierPayment: (input) =>
      Promise.resolve({
        rows: payments.filter((p) => p.id === input['paymentId']).map(paymentRow),
        nextCursor: null,
      }),
    nextOrderNumber: () =>
      Promise.resolve({
        rows: [{ orderNumber: `PO-W4M-${String(counter + 1).padStart(4, '0')}` }],
        nextCursor: null,
      }),
    nextBillNumber: () =>
      Promise.resolve({
        rows: [{ billNumber: `TG-W4M-${String(billCounter + 1).padStart(4, '0')}` }],
        nextCursor: null,
      }),
    orderItems: (input) => queries['billItems']!(input),
    orderBills: (input) =>
      Promise.resolve({
        rows: bills
          .filter(
            (b) =>
              b.orderId === input['orderId'] && b.status === 'open' && b.id !== input['except'],
          )
          .map((b) => ({
            billId: b.id,
            charges: b.charges,
            discount: b.discount,
            lines: b.lines.map(({ itemId, qty, unitPrice, pack }) => ({
              itemId,
              qty,
              unitPrice,
              pack: { size: pack?.size ?? 1 },
            })),
          })),
        nextCursor: null,
      }),
    supplierWords: (input) => {
      const words = supplierWords.get(String(input['supplierId'])) ?? new Map<string, string>();
      return Promise.resolve({
        rows: (input['words'] as string[]).flatMap((word) => {
          const itemId = words.get(word);
          return itemId === undefined ? [] : [{ word, itemId }];
        }),
        nextCursor: null,
      });
    },
    listSuppliers: (input) =>
      Promise.resolve({
        rows: suppliers
          .filter((s) => input['includeArchived'] === true || !s.archived)
          .filter((s) => supplierMatches(s, String(input['text'] ?? '').trim()))
          .sort((a, b) => a.name.localeCompare(b.name, 'id')),
        nextCursor: null,
      }),
    listOrders: async (input) => {
      const parsed = listOrdersInput.parse(input);
      const arrivals = await arrivalsAt(parsed.now);
      const rows = orders
        .map((order) => row(order, parsed.now, arrivals))
        .filter((o) => parsed.supplierId === null || o.supplierId === parsed.supplierId)
        .filter((o) => parsed.supplierIds.length === 0 || parsed.supplierIds.includes(o.supplierId))
        .filter((o) =>
          orderKept(o, parsed, actor().permissions.includes(PURCHASING_PERMISSION.buy)),
        )
        .sort((a, b) => b.createdAt - a.createdAt);
      return tablePage(overdueFirst(rows), parsed, ORDER_TABLE, demoSynonyms());
    },
    listBills: (input) => {
      const filter = input['filter'] ?? 'open';
      const today = Number(input['today'] ?? 0);
      const rows = bills
        .filter((b) => filter === 'all' || b.status === 'open')
        .filter((b) => input['opening'] !== true || b.lines.length === 0)
        .filter(
          (b) =>
            input['orderId'] === undefined ||
            input['orderId'] === null ||
            b.orderId === input['orderId'],
        )
        .filter((b) => {
          const ids = (input['supplierIds'] as string[] | undefined) ?? [];
          return ids.length === 0 || ids.includes(b.supplierId);
        })
        .sort((a, b) =>
          filter === 'all'
            ? b.billedOn - a.billedOn || b.createdAt - a.createdAt
            : (a.dueOn ?? Number.POSITIVE_INFINITY) === (b.dueOn ?? Number.POSITIVE_INFINITY)
              ? a.billedOn - b.billedOn
              : (a.dueOn ?? Number.POSITIVE_INFINITY) - (b.dueOn ?? Number.POSITIVE_INFINITY),
        )
        .map(billRow)
        .filter(
          (row) =>
            (filter !== 'unpaid' || row.balance > 0) &&
            (filter !== 'overdue' || billOverdue(row, today)),
        );
      return Promise.resolve(
        tablePage(rows, listBillsInput.parse(input), BILL_TABLE, demoSynonyms()),
      );
    },
    paymentSources: () =>
      Promise.resolve({
        rows: [
          ...money
            .payoutAccounts()
            .filter((row) => row.usable && (row.kind !== 'cash' || keepsCounter(demoStoreKind())))
            .map(({ ref, kind, name, balance }) => ({ source: ref, kind, name, balance })),
          { source: OWNER_FUNDS, kind: 'owner', name: null, balance: null },
        ] satisfies PaymentSourceRow[],
        nextCursor: null,
      }),
    supplierConsignment: (input) => {
      const supplierId = String(input['supplierId']);
      const who = actor().permissions;
      const readsMoney =
        who.includes(INVENTORY_PERMISSION.readCost) && who.includes(PURCHASING_PERMISSION.bills);
      const paidAt = payments
        .filter((p) => p.consignment && p.supplierId === supplierId && p.voidedAt === null)
        .reduce<number | null>((last, p) => Math.max(last ?? 0, p.createdAt), null);
      const lastPaidAt = readsMoney ? paidAt : null;
      const asked =
        (input['since'] as number | 'lastPayment' | 'unpaid' | 'start' | undefined) ??
        'lastPayment';
      const entries = inventory.demoConsignment.entries(supplierId);
      const paid = payments
        .filter((p) => p.consignment && p.supplierId === supplierId && p.voidedAt === null)
        .map((p) => ({ at: p.createdAt, amount: p.amount }));
      const since =
        asked === 'lastPayment'
          ? lastPaidAt
          : asked === 'unpaid'
            ? readsMoney
              ? lastSettledAt(entries, paid)
              : null
            : asked === 'start'
              ? null
              : asked;
      const from = since ?? Number.NEGATIVE_INFINITY;
      const own = visits.filter((v) => v.supplierId === supplierId);
      const moved = (itemId: string, direction: 'in' | 'out'): number =>
        own
          .filter((v) => v.direction === direction && v.at >= from)
          .flatMap((v) => v.lines)
          .filter((line) => line.itemId === itemId)
          .reduce((sum, line) => sum + line.qty, 0);
      const balance = consignmentBalance(consignmentTotal(supplierId), consignmentPaid(supplierId));
      const period = entries.filter((e) => e.at >= from).reduce((sum, e) => sum + e.amount, 0);
      const page: SupplierConsignmentRow = {
        items: inventory.demoConsignment.itemsOf(supplierId).map((item) => {
          const gone = entries.filter((e) => e.itemId === item.itemId && e.at >= from);
          return {
            itemId: item.itemId,
            name: item.name,
            theirs: true,
            onHand: item.onHand,
            rusak: item.rusak,
            received: moved(item.itemId, 'in'),
            takenBack: moved(item.itemId, 'out'),
            gone: readsMoney ? gone.reduce((sum, e) => sum + e.pieces, 0) : null,
            missing: readsMoney
              ? gone.reduce((sum, e) => sum + (e.missing ? e.pieces : 0), 0)
              : null,
            amount: readsMoney ? gone.reduce((sum, e) => sum + e.amount, 0) : null,
            payout: readsMoney ? item.payout : null,
          };
        }),
        visits: own.slice(0, 10).map((visit) => ({
          id: visit.id,
          direction: visit.direction,
          at: visit.at,
          userName: visit.userName,
          note: visit.note,
          pieces: visit.pieces,
        })),
        payments: readsMoney
          ? payments
              .filter((p) => p.consignment && p.supplierId === supplierId)
              .map(paymentRow)
              .reverse()
              .slice(0, CONSIGNMENT_PAYMENTS_SHOWN)
          : [],
        since,
        lastPaidAt,
        money: readsMoney
          ? { ...balance, period, carried: balance.total - balance.paid - period }
          : null,
      };
      return Promise.resolve({ rows: [page], nextCursor: null });
    },
    consignmentDebts: () => {
      const who = actor().permissions;
      return Promise.resolve({
        rows: who.includes(INVENTORY_PERMISSION.readCost)
          ? suppliers
              .map((s) => ({
                supplierId: s.id,
                supplierName: s.name,
                owed: consignmentBalance(consignmentTotal(s.id), consignmentPaid(s.id)).owed,
              }))
              .filter((row) => row.owed > 0)
              .sort((a, b) => a.supplierName.localeCompare(b.supplierName))
          : [],
        nextCursor: null,
      });
    },
    supplierRefunds: (input) =>
      Promise.resolve({
        rows: refunds
          .filter((r) => r.supplierId === input['supplierId'])
          .reverse()
          .slice(0, SUPPLIER_REFUNDS_SHOWN)
          .map((r) => ({
            id: r.id,
            amount: r.amount,
            ...accountOf(r.account),
            reference: r.reference,
            createdByName: r.by,
            createdAt: r.createdAt,
          })),
        nextCursor: null,
      }),
    supplierCredit: (input) => {
      const all = balances();
      const owed = bills
        .filter((b) => b.status === 'open' && b.supplierId === input['supplierId'])
        .reduce(
          (sum, b) => sum + billTotal(b.lines, b.charges - b.discount) - (all.paid.get(b.id) ?? 0),
          0,
        );
      return Promise.resolve({
        rows: [{ credit: all.credit.get(String(input['supplierId'])) ?? 0, owed }],
        nextCursor: null,
      });
    },
    getBill: (input) => {
      const bill = bills.find((b) => b.id === input['billId']);
      return Promise.resolve({
        rows: bill === undefined ? [] : [billDetail(bill)],
        nextCursor: null,
      });
    },
    billItems: async (input) => ({
      rows: (
        await Promise.all(
          (input['itemIds'] as string[]).map(
            async (itemId) => (await inventory.query('getItem', { itemId })).rows[0],
          ),
        )
      ).flatMap((item) =>
        item === undefined
          ? []
          : [{ id: item.id, name: item.name, archived: item.archived, pack: item.pack }],
      ),
      nextCursor: null,
    }),
    orderCosts: (input) => {
      if (!actor().permissions.includes(INVENTORY_PERMISSION.readCost)) {
        throw new DomainError('PERMISSION_DENIED', {});
      }
      const order = orders.find((one) => one.id === input['orderId']);
      const rows: ReceiptCostRow[] = (order === undefined ? [] : deliveriesOf(order)).map(
        (line) => ({
          receiptId: line.receiptId,
          at: line.at,
          movementId: line.movementId,
          itemId: line.itemId,
          name: line.name,
          qty: line.qty,
          unitCost: inventory.demoCostOf(line.movementId)?.unitCost ?? null,
          totalCost: inventory.demoCostOf(line.movementId)?.totalCost ?? null,
          pricedAt:
            pricedByBills.get(line.movementId) ?? inventory.demoCostOf(line.movementId)?.at ?? null,
        }),
      );
      return Promise.resolve({ rows, nextCursor: null });
    },
    repricedDeliveries: (input) => {
      const wanted = new Set(input['movementIds'] as readonly string[]);
      const rows = orders.flatMap((order) =>
        deliveriesOf(order).flatMap((line): RepricedDeliveryRow[] => {
          const cost = inventory.demoCostOf(line.movementId);
          if (!wanted.has(line.movementId) || cost === null || cost.replaced === null) return [];
          return [
            {
              movementId: line.movementId,
              orderId: order.id,
              orderNumber: order.orderNumber,
              supplierName: suppliers.find((one) => one.id === order.supplierId)?.name ?? '',
              itemName: line.name,
              qty: line.qty,
              unitCost: cost.unitCost,
              typedCost: cost.replaced.unitCost,
              typedBy: cost.replaced.by,
              receivedAt: line.at,
            },
          ];
        }),
      );
      return Promise.resolve({ rows, nextCursor: null });
    },
    incompleteDeliveries: () => {
      const may = actor().permissions;
      if (!may.includes(PURCHASING_PERMISSION.bills)) {
        throw new DomainError('PERMISSION_DENIED', {});
      }
      const rows = orders.flatMap((order): IncompleteDeliveryRow[] => {
        const arrived = deliveriesOf(order);
        const first = receipts
          .filter((receipt) => receipt.orderId === order.id && receipt.voidedAt === null)
          .sort((a, b) => a.at - b.at)[0];
        const standing = bills.filter(
          (bill) => bill.orderId === order.id && bill.status === 'open',
        );
        const missing = missingOn(
          goodsOf(order).map((line) => ({
            received: line.received,
            returned: line.returned,
            billed: standing
              .flatMap((bill) => bill.lines)
              .filter((one) => one.itemId === line.itemId)
              .reduce((sum, one) => sum + one.qty * (one.pack?.size ?? 1), 0),
            noPrice:
              may.includes(INVENTORY_PERMISSION.readCost) &&
              arrived.some(
                (one) =>
                  one.itemId === line.itemId && inventory.demoCostOf(one.movementId) === null,
              ),
          })),
        );
        if (first === undefined || missing.unpriced + missing.unbilled === 0) return [];
        return [
          {
            id: order.id,
            orderNumber: order.orderNumber,
            supplierName: suppliers.find((one) => one.id === order.supplierId)?.name ?? '',
            receivedAt: first.at,
            receivedBy: first.userName,
            ...missing,
          },
        ];
      });
      return Promise.resolve({
        rows: rows.sort((a, b) => a.receivedAt - b.receivedAt),
        nextCursor: null,
      });
    },
    receiptOrders: (input) => {
      const ids = new Set(input['receiptIds'] as readonly string[]);
      return Promise.resolve({
        rows: receipts
          .filter((receipt) => ids.has(receipt.id))
          .map((receipt) => ({ receiptId: receipt.id, orderId: receipt.orderId })),
        nextCursor: null,
      });
    },
    getOrder: async (input) => {
      const order = orders.find((o) => o.id === input['orderId']);
      const at = (input['now'] as number | null | undefined) ?? null;
      return {
        rows: order === undefined ? [] : [detail(order, at, await arrivalsAt(at))],
        nextCursor: null,
      };
    },
  };

  const commands: Record<string, (input: Input, from?: CommandFrom) => Promise<unknown>> = {
    ...returns.commands,
    ...claims.commands,
    addSupplier: (input) => {
      const name = String(input['name']).trim();
      requireNewName(name);
      const id = newId('sup');
      suppliers.push({
        id,
        name,
        phone: (input['phone'] as string | null) ?? null,
        note: (input['note'] as string | null) ?? null,
        archived: false,
        warrantyDays: null,
      });
      return Promise.resolve({ supplierId: id });
    },
    editSupplier: (input) => {
      const supplier = suppliers.find((s) => s.id === input['supplierId']);
      if (supplier === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
      if (input['archived'] !== true) requireNewName(String(input['name']).trim(), supplier.id);
      Object.assign(supplier, {
        name: String(input['name']).trim(),
        phone: input['phone'] ?? null,
        note: input['note'] ?? null,
        archived: input['archived'] === true,
      });
      return Promise.resolve({ supplierId: supplier.id });
    },
    draftOrder: async (input, from) => {
      const asked = input['orderId'];
      if (typeof asked === 'string' && orders.some((one) => one.id === asked)) {
        throw invalid('orderId', 'already exists');
      }
      requireOwnGoods((input['lines'] as Line[]).map((line) => line.itemId));
      const id = typeof asked === 'string' ? asked : newId('po');
      const order: DemoOrder = {
        id,
        orderNumber: nextNumber(),
        supplierId: String(input['supplierId']),
        status: input['place'] === true ? 'ordered' : 'draft',
        note: (input['note'] as string | null) ?? null,
        by: person(),
        createdAt: clock(),
        orderedAt: input['place'] === true ? clock() : null,
        cancelledAt: null,
        cancelReason: null,
        lines: await named(input['lines'] as Line[]),
        aiDrafted: from !== undefined,
      };
      orders.push(order);
      for (const photo of (input['notaPhotos'] ?? []) as { mediaId: string }[]) {
        notaPhotos.push({ mediaId: photo.mediaId, orderId: id, addedAt: clock() });
      }
      const kept = supplierWords.get(order.supplierId) ?? new Map<string, string>();
      for (const { itemId, text } of (input['notaWords'] ?? []) as {
        itemId: string;
        text: string;
      }[]) {
        const word = notaWord(text);
        if (word !== '' && order.lines.some((line) => line.itemId === itemId))
          kept.set(word, itemId);
      }
      supplierWords.set(order.supplierId, kept);
      return { orderId: id, orderNumber: order.orderNumber };
    },
    editOrder: async (input) => {
      const order = find(input['orderId']);
      if (order.status !== 'draft') throw invalid('orderId', `order is ${order.status}`);
      requireOwnGoods((input['lines'] as Line[]).map((line) => line.itemId));
      order.supplierId = String(input['supplierId']);
      order.note = (input['note'] as string | null) ?? null;
      order.lines = await named(input['lines'] as Line[]);
      if (input['place'] === true) {
        order.status = 'ordered';
        order.orderedAt = clock();
      }
      return { orderId: order.id };
    },
    cancelOrder: (input) => {
      const order = find(input['orderId']);
      order.status = 'cancelled';
      order.cancelledAt = clock();
      order.cancelReason = (input['reason'] as string | null | undefined) ?? null;
      return Promise.resolve({ orderId: order.id });
    },
    recordBill: async (input) => {
      const fields = await billFields(input);
      if (notaTwice(fields, null))
        throw PURCHASING_REFUSALS.refuse('notaUsed', { code: 'VALIDATION_FAILED' });
      const at = clock();
      const bill: DemoBill = {
        id: newId('bill'),
        billNumber: nextBillNumber(),
        ...fields,
        status: 'open',
        by: person(),
        createdAt: at,
        updatedAt: at,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      };
      bills.push(bill);
      priceDeliveries(bill.orderId);
      return { billId: bill.id, billNumber: bill.billNumber };
    },
    recordOpeningBill: (input) => {
      requireSupplier(input['supplierId']);
      const ref = typeof input['supplierRef'] === 'string' ? input['supplierRef'].trim() : '';
      const note = typeof input['note'] === 'string' ? input['note'].trim() : '';
      const at = clock();
      const bill: DemoBill = {
        id: newId('bill'),
        billNumber: nextBillNumber(),
        supplierId: String(input['supplierId']),
        orderId: null,
        supplierRef: ref === '' ? null : ref,
        billedOn: Number(input['billedOn']),
        dueOn: (input['dueOn'] as number | null | undefined) ?? null,
        charges: Number(input['amount']),
        discount: 0,
        note: note === '' ? null : note,
        status: 'open',
        by: person(),
        createdAt: at,
        updatedAt: at,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
        lines: [],
      };
      bills.push(bill);
      return Promise.resolve({ billId: bill.id, billNumber: bill.billNumber });
    },
    editBill: async (input) => {
      const bill = findBill(input['billId']);
      // A nota from before Bolusi, the only kind with no parts, is not edited.
      if (bill.lines.length === 0) {
        throw PURCHASING_REFUSALS.refuse('openingBillFixed', { code: 'INVALID_TRANSITION' });
      }
      const fields = await billFields(input, bill.lines);
      if (notaTwice(fields, bill.id))
        throw PURCHASING_REFUSALS.refuse('notaUsed', { code: 'VALIDATION_FAILED' });
      const before = bill.orderId;
      Object.assign(bill, fields, { updatedAt: clock() });
      priceDeliveries(bill.orderId);
      if (before !== bill.orderId) priceDeliveries(before);
      return { billId: bill.id };
    },
    receiveConsignment: (input) => Promise.resolve(recordVisit('in', input)),
    takeBackConsignment: (input) => Promise.resolve(recordVisit('out', input)),
    paySupplier: (input) => {
      const billId = (input['billId'] as string | null | undefined) ?? null;
      requireSupplier(input['supplierId']);
      if (billId !== null) requireOpenBill(billId, String(input['supplierId']));
      const reference = typeof input['reference'] === 'string' ? input['reference'].trim() : '';
      const note = typeof input['note'] === 'string' ? input['note'].trim() : '';
      const payment: DemoPayment = {
        id: newId('pay'),
        supplierId: String(input['supplierId']),
        billId,
        amount: Number(input['amount']),
        source: String(input['source']),
        reference: reference === '' ? null : reference,
        note: note === '' ? null : note,
        consignment: input['consignment'] === true,
        by: person(),
        createdAt: clock(),
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      };
      money.recordPayout({
        id: payment.id,
        kind: 'supplier_paid',
        amount: payment.amount,
        account: payment.source,
        own: payment.source === OWNER_FUNDS,
      });
      payments.push(payment);
      return Promise.resolve({ paymentId: payment.id });
    },
    payGudang: (input) => {
      if (input['gudangId'] !== gudang.id) {
        throw PURCHASING_REFUSALS.refuse('notAGudang', { code: 'VALIDATION_FAILED' });
      }
      const source = String(input['source']);
      const id = newId('gp');
      const amount = Number(input['amount']);
      money.recordPayout({
        id,
        kind: 'gudang_paid',
        amount,
        account: source,
        own: source === OWNER_FUNDS,
      });
      gudangPayments.push({
        id,
        gudangId: gudang.id,
        amount,
        source,
        ...accountOf(source),
        reference: (input['reference'] as string | null) ?? null,
        note: (input['note'] as string | null | undefined) ?? null,
        createdByName: actor().name,
        createdAt: clock(),
        voidedAt: null,
        voidedByName: null,
        voidReason: null,
        drawerSettled: false,
      });
      return Promise.resolve({ paymentId: id });
    },
    voidGudangPayment: (input) => {
      const index = gudangPayments.findIndex((p) => p.id === input['paymentId']);
      if (index < 0) {
        throw PURCHASING_REFUSALS.refuse('paymentNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      if (gudangPayments[index]!.voidedAt !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
      money.voidPayout(gudangPayments[index]!.id, String(input['reason']).trim());
      gudangPayments[index] = {
        ...gudangPayments[index]!,
        voidedAt: clock(),
        voidedByName: actor().name,
        voidReason: String(input['reason']).trim(),
      };
      return Promise.resolve({ paymentId: input['paymentId'] });
    },
    receiveSupplierRefund: (input) => {
      const supplierId = String(input['supplierId']);
      const amount = Number(input['amount']);
      // As the rule: never more than the credit the store still has with the supplier.
      if (amount > (balances().credit.get(supplierId) ?? 0))
        throw PURCHASING_REFUSALS.refuse('aboveCredit', { code: 'VALIDATION_FAILED' });
      const refundId = newId('refund');
      money.recordPayout({
        id: refundId,
        kind: 'supplier_refunded',
        amount,
        account: String(input['account']),
        own: false,
      });
      const reference = typeof input['reference'] === 'string' ? input['reference'].trim() : '';
      refunds.push({
        id: refundId,
        supplierId,
        amount,
        account: String(input['account']),
        reference: reference === '' ? null : reference,
        by: actor().name,
        createdAt: clock(),
      });
      return Promise.resolve({ refundId });
    },
    voidSupplierPayment: (input) => {
      const payment = payments.find((p) => p.id === input['paymentId']);
      if (payment === undefined) {
        throw PURCHASING_REFUSALS.refuse('paymentNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      if (payment.voidedAt !== null) throw MONEY_REFUSALS.refuse('alreadyVoided');
      money.voidPayout(payment.id, String(input['reason']).trim());
      payment.voidedAt = clock();
      payment.voidedBy = person();
      payment.voidReason = String(input['reason']).trim();
      return Promise.resolve({ paymentId: payment.id });
    },
    voidBill: (input) => {
      const bill = findBill(input['billId']);
      if (bill.lines.length === 0) {
        if (!actor().permissions.includes(MONEY_PERMISSION.recordAccountMoney)) {
          throw PURCHASING_REFUSALS.refuse('openingBillOwners', { code: 'PERMISSION_DENIED' });
        }
        if (payments.some((p) => p.billId === bill.id && p.voidedAt === null)) {
          throw PURCHASING_REFUSALS.refuse('openingBillPaid', { code: 'INVALID_TRANSITION' });
        }
      }
      bill.status = 'void';
      bill.voidedAt = clock();
      bill.updatedAt = bill.voidedAt;
      bill.voidedBy = person();
      bill.voidReason = String(input['reason']).trim();
      priceDeliveries(bill.orderId);
      return Promise.resolve({ billId: bill.id });
    },
    addNotaPhoto: (input) => {
      const order = find(input['orderId']);
      if (order.status !== 'ordered') throw invalid('orderId', 'not placed');
      const photo = input['photo'] as { mediaId: string };
      notaPhotos.push({ mediaId: photo.mediaId, orderId: order.id, addedAt: clock() });
      return Promise.resolve({ orderId: order.id });
    },
    receiveOrder: (input) => {
      const order = find(input['orderId']);
      if (order.status !== 'ordered') throw invalid('orderId', `order is ${order.status}`);
      const lines = (input['lines'] as Line[]).filter((line) => line.qty > 0);
      if (lines.length === 0) throw invalid('lines', 'nothing arrived');
      if (lines.some((line) => inventory.demoItem(line.itemId) === null)) {
        throw PURCHASING_REFUSALS.refuse('itemNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      const unordered = lines
        .map((line) => line.itemId)
        .filter((id) => order.lines.every((line) => line.itemId !== id));
      requireOwnGoods(unordered);
      const words = supplierWords.get(order.supplierId) ?? new Map<string, string>();
      for (const { itemId, text } of (input['notaWords'] ?? []) as {
        itemId: string;
        text: string;
      }[]) {
        const word = notaWord(text);
        if (word !== '' && lines.some((line) => line.itemId === itemId)) words.set(word, itemId);
      }
      supplierWords.set(order.supplierId, words);
      const receiptId = receive(order, lines, clock(), (input['note'] as string | null) ?? null);
      // A part its bills already priced comes in at that price, unless one was typed.
      if (actor().permissions.includes(PURCHASING_PERMISSION.bills)) {
        const untyped = new Set(
          lines.filter((line) => line.unitCost == null).map((line) => line.itemId),
        );
        priceDeliveries(
          order.id,
          new Set(
            deliveriesOf(order)
              .filter((line) => line.receiptId === receiptId && untyped.has(line.itemId))
              .map((line) => line.movementId),
          ),
        );
      }
      return Promise.resolve({ receiptId });
    },
    voidReceipt: (input) => {
      if (!actor().permissions.includes(INVENTORY_PERMISSION.voidReceipt)) {
        throw new DomainError('PERMISSION_DENIED', {});
      }
      const order = find(input['orderId']);
      const index = receipts.findIndex((r) => r.id === input['receiptId']);
      const receipt = receipts[index];
      if (receipt === undefined) throw invalid('receiptId', 'unknown');
      if (receipt.voidedAt !== null) {
        throw PURCHASING_REFUSALS.refuse('receiptVoided', { code: 'VALIDATION_FAILED' });
      }
      if (!voidCoversReturned(receipt.lines, goodsOf(order))) {
        throw PURCHASING_REFUSALS.refuse('receiptReturned', { code: 'VALIDATION_FAILED' });
      }
      for (const line of receipt.lines) {
        inventory.reverseDemoStock(line.itemId, line.qty, {
          id: receipt.id,
          label: order.orderNumber,
        });
      }
      receipts[index] = {
        ...receipt,
        voidedAt: clock(),
        voidedByName: actor().name,
        voidReason: (input['reason'] as string | null | undefined) ?? null,
      };
      return Promise.resolve({ receiptId: receipt.id });
    },
  };

  // Seeds: a delivery half in, one placed this morning, a draft, and one done last week.
  const seeded = (async () => {
    // Orders are made of parts: someone who may not see parts has none to see.
    if (!inventory.hasPermission(INVENTORY_PERMISSION.read)) return;
    // The parts a servisan waits for stay off these orders, so Belanja offers to order them;
    // a supplier's Titip jual is never ordered.
    const parts = (
      await inventory.query('listItems', { limit: 50, stockOnly: true, owner: 'own' })
    ).rows.filter(({ id }) => !NEVER_ORDERED.has(id));
    const pick = (i: number) => parts[i % Math.max(1, parts.length)]!;
    if (parts.length === 0) return;
    const make = async (
      supplierId: string,
      lines: readonly [number, number][],
      status: OrderStatus,
      daysAgo: number,
      note: string | null = null,
    ): Promise<DemoOrder> => {
      const order: DemoOrder = {
        id: newId('po'),
        orderNumber: nextNumber(),
        supplierId,
        status,
        note,
        by: DEMO_OWNER,
        createdAt: now - daysAgo * DAY,
        orderedAt: status === 'draft' ? null : now - daysAgo * DAY + 3_600_000,
        cancelledAt: null,
        cancelReason: null,
        lines: lines.map(([i, qty]) => ({ itemId: pick(i).id, name: pick(i).name, qty })),
      };
      orders.push(order);
      return order;
    };
    const done = await make(
      'sup-2',
      [
        [3, 2],
        [4, 5],
      ],
      'ordered',
      8,
    );
    // The first part's price was typed under what the nota says, which its bill below puts right.
    receive(
      done,
      done.lines.map((line, i) => ({ ...line, unitCost: i === 0 ? 177_500 : 45_000 })),
      now - 5 * DAY,
      null,
      { firstMovementId: DEMO_REPRICED_MOVEMENT_ID },
    );
    const half = await make(
      'sup-1',
      [
        [0, 1],
        [1, 2],
        [2, 4],
      ],
      'ordered',
      3,
      'Yang original, jangan KW',
    );
    // All it brought is still on the shelf, so it can be taken back.
    receive(
      half,
      [
        { itemId: half.lines[0]!.itemId, qty: 1, unitCost: 320_000 },
        { itemId: half.lines[2]!.itemId, qty: 1 },
      ],
      now - DAY,
      null,
    );
    await make('sup-1', [[5, 2]], 'ordered', 0);
    // Longer ago than this supplier takes, and still nothing.
    await make('sup-2', [[5, 1]], 'ordered', 12);
    // Two of a part on the shelf ordered, both in, then one more the supplier sent after.
    const stocked = Math.max(
      0,
      parts.findIndex((part) => part.onHand >= 3),
    );
    const over = await make('sup-1', [[stocked, 2]], 'ordered', 4);
    receive(over, [{ itemId: over.lines[0]!.itemId, qty: 2 }], now - 3 * DAY, null);
    receive(
      over,
      [{ itemId: over.lines[0]!.itemId, qty: 1 }],
      now - 2 * 3_600_000,
      'Datang satu lagi, katanya susulan',
      { id: DEMO_OVER_RECEIPT_ID },
    );
    // A month's restock: every repair part (cases come from another supplier), so its nota runs
    // over two pages.
    await make(
      'sup-2',
      parts.flatMap((part, i): [number, number][] =>
        part.productId === null ? [[i, 2 + (i % 4)]] : [],
      ),
      'ordered',
      1,
      'Stok bulanan',
    );
    // Bills: the done order's nota on 30 days, the half-in order billed in full ahead of its
    // parts, a cash buy with no order, and one entered twice and voided.
    const day = (daysAgo: number): number => storeDayBounds(now - daysAgo * DAY).start;
    const bill = (
      fields: Omit<
        DemoBill,
        | 'id'
        | 'billNumber'
        | 'by'
        | 'createdAt'
        | 'updatedAt'
        | 'voidedAt'
        | 'voidedBy'
        | 'voidReason'
        | 'status'
      >,
      status: BillStatus = 'open',
    ): void => {
      bills.push({
        id: newId('bill'),
        billNumber: nextBillNumber(),
        ...fields,
        status,
        by: DEMO_OWNER,
        createdAt: fields.billedOn + 10 * 3_600_000,
        updatedAt: fields.billedOn + (status === 'void' ? 11 : 10) * 3_600_000,
        voidedBy: status === 'void' ? DEMO_OWNER : null,
        voidedAt: status === 'void' ? fields.billedOn + 11 * 3_600_000 : null,
        voidReason: status === 'void' ? 'Nota dicatat dua kali' : null,
      });
    };
    const priced = (order: DemoOrder, prices: readonly number[]) =>
      order.lines.map((line, i) => ({ ...line, unitPrice: prices[i] ?? 0, pack: null }));
    bill({
      supplierId: done.supplierId,
      orderId: done.id,
      supplierRef: 'INV/MP/2611',
      billedOn: day(5),
      dueOn: day(5) + 3 * DAY,
      charges: 45_000,
      discount: 0,
      note: null,
      lines: priced(done, [185_000, 65_000]),
    });
    bringToBills(done.id);
    bill({
      supplierId: half.supplierId,
      orderId: half.id,
      supplierRef: 'SJ-0912',
      billedOn: day(2),
      dueOn: day(2) + 14 * DAY,
      charges: 0,
      discount: 0,
      note: 'Nota datang duluan',
      lines: priced(half, [350_000, 120_000, 25_000]),
    });
    bill({
      supplierId: 'sup-3',
      orderId: null,
      supplierRef: null,
      billedOn: day(1),
      dueOn: null,
      charges: 0,
      discount: 0,
      note: null,
      lines: [{ itemId: pick(2).id, name: pick(2).name, qty: 10, unitPrice: 15_000, pack: null }],
    });
    bill(
      {
        supplierId: done.supplierId,
        orderId: done.id,
        supplierRef: 'INV/MP/2611-B',
        billedOn: day(5),
        dueOn: null,
        charges: 0,
        discount: 0,
        note: null,
        lines: priced(done, [185_000, 65_000]),
      },
      'void',
    );
    // Payments: the done order's nota, now overdue, partly paid by transfer; the cash buy paid from
    // the owner's own money, which no drawer shows.
    const pay = (billIndex: number, amount: number, source: string, daysAgo: number) => {
      const target = bills[billIndex]!;
      payments.push({
        id: newId('pay'),
        supplierId: target.supplierId,
        billId: target.id,
        amount,
        source,
        reference: source === seededBank ? 'TRF 2611 0912' : null,
        note: null,
        consignment: false,
        by: DEMO_OWNER,
        createdAt: day(daysAgo) + 14 * 3_600_000,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      });
    };
    pay(0, 200_000, seededBank, 4);
    pay(2, 150_000, OWNER_FUNDS, 1);
    // Paid ahead to Sinar Ponsel, which has no bill to take it: its credit, to take back as money.
    payments.push({
      id: newId('pay'),
      supplierId: 'sup-6',
      billId: null,
      amount: 250_000,
      source: OWNER_FUNDS,
      reference: null,
      note: null,
      consignment: false,
      by: DEMO_OWNER,
      createdAt: day(6) + 11 * 3_600_000,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
    });
    await make(
      'sup-3',
      [
        [1, 1],
        [3, 1],
      ],
      'draft',
      0,
    );
    // Returns: one the supplier refused last week, one still partly with the supplier.
    const waiting = await returns.seed(
      parts,
      ['sup-1', 'sup-2'],
      (days) => day(days) + 10 * 3_600_000,
      DEMO_OWNER,
    );
    // Ready to claim: one whose warranty ends tomorrow and one with time left from the same
    // supplier, one past its warranty, and one no delivery names a supplier for. The return sent
    // over two weeks ago went by courier, its shipping paid from the drawer.
    const lot = (
      i: number,
      qty: number,
      supplierId: string | null,
      delivered: number | null,
      into: number,
      ticket: { id: string; label: string } | null,
      note: string | null,
    ) => ({
      itemId: pick(i).id,
      qty,
      // Two in the afternoon, or a little ago when today has not come to it.
      at: Math.min(day(into) + 14 * 3_600_000, now - 60_000),
      supplierId,
      deliveredAt: delivered === null ? null : day(delivered) + 9 * 3_600_000,
      ticket,
      note,
    });
    claims.seed(
      [
        lot(0, 1, 'sup-1', 6, 1, { id: 't-1', label: 'K7Q-0012' }, 'Layar bergaris sejak dipasang'),
        lot(2, 2, 'sup-1', 3, 0, null, 'Tidak menyala saat dites'),
        lot(1, 1, 'sup-2', 16, 2, null, 'Sentuhan tidak berfungsi'),
        lot(5, 1, null, null, 1, null, 'Konektor longgar'),
      ],
      waiting === null
        ? { returnId: '', courier: null, resi: null, photo: null, paid: null }
        : {
            returnId: waiting,
            courier: 'JNE',
            resi: 'JP4471029385',
            photo: null,
            paid: { entryId: seededShipping, amount: 38_000 },
          },
    );
    // Running low for "Buat pesanan dari Perlu dipesan": two last bought from Mitra Ponsel Jayapura, and one never
    // ordered. A minimum above the shelf makes each low.
    for (const [i, above] of [
      [4, 6],
      [3, 3],
      [8, 5],
    ] as const) {
      await inventory.run('setMinimum', { itemId: pick(i).id, minimum: pick(i).onHand + above });
    }
    options.notify();
  })();

  const runtime = {
    get userId() {
      return actor().userId;
    },
    query: async (name: string, input: Input) => {
      await seeded;
      return queries[name]!(input);
    },
    run: async (name: string, input: Input, from?: CommandFrom) => {
      await seeded;
      const result = await commands[name]!(input, from);
      options.notify();
      return result;
    },
    hasPermission: (id: string) => actor().permissions.includes(id),
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => newId('new'),
    subscribe: options.subscribe,
    storeName: () => Promise.resolve(options.storeName),
    gudangs: () => Promise.resolve([gudang]),
    capturePhoto: options.capturePhoto,
    oftenFaulty: (): Promise<OftenFaultyOutcome> =>
      Promise.resolve({
        kind: 'listed',
        res: {
          days: 90,
          items: options.inventory.demoOftenFaulty.map((id) => ({ id, faulty: 5, used: 18 })),
          suppliers: [{ id: 'sup-3', faulty: 7, used: 31 }],
        },
      }),
    readNota: async (mediaId: string): Promise<NotaReadOutcome> => {
      // Without a connection the photo waits on the device, as in the app.
      if ((globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false) {
        return { kind: 'notYet' };
      }
      // A photo on no order yet is a nota for goods bought on the spot.
      const result = notaPageOf(mediaId) ?? (await readLooseNota(mediaId));
      // Written the day before the goods came.
      const date = result.reading.number === null ? null : storeDayOf(now - 86_400_000);
      return { kind: 'read', result: { ...result, reading: { ...result.reading, date } } };
    },
    get checkSpend() {
      return opensAhead({ hasPermission: (id) => actor().permissions.includes(id) })
        ? demoSpendCheck
        : undefined;
    },
    loadPhoto: async (ref: ThumbnailRef) => {
      const page = notaPageOf(ref.mediaId);
      return page === null
        ? { kind: 'unavailable' as const }
        : { kind: 'ready' as const, uri: notaPicture(page, storeDayOf(now - 86_400_000)) };
    },
  };
  return runtime as unknown as PurchasingRuntime;
}

/** A photo that is no page of the nota: the model finds no lines on it. */
const EMPTY_PAGE: ReadNotaRes = {
  reading: { supplier: null, number: null, date: null, lines: [], totalRp: null },
  lineChecks: [],
  totalCheck: null,
};

/** Lines a demo nota page holds before the next one starts. */
const DEMO_PAGE_LINES = 12;
/** Where `notaPicture` writes a page's first line, and how far apart the lines are. */
const DEMO_LINE_Y = 190;
const DEMO_LINE_STEP = 46;

const DEMO_NOTA_DISCOUNT_RP = 50_000;

/**
 * What the demo's AI reads off a nota for an order, page by page: each part still to come in a
 * supplier's shorthand, the second one by the supplier's own code and smudged, a part of Barang nobody
 * ordered, and the total on the last page. The second matches no part until a receipt keeps the code
 * as that part.
 */
function demoNota(lines: readonly OrderLineRow[]): ReadNotaRes[] {
  const short = demoShorthand;
  const read = lines
    .filter((line) => stillToCome(line) > 0)
    .map((line, index) => {
      const qty = stillToCome(line);
      const unitRp = 85_000 * ((index % 6) + 1);
      const text = index === 1 ? 'kd-7781 ori' : short(line.name);
      return { text, qty, unitRp, lineRp: qty * unitRp, sure: index !== 1 };
    });
  const all = [
    ...read,
    { text: 'softcase iphone 13 hitam', qty: 5, unitRp: 10_000, lineRp: 50_000, sure: true },
  ];
  // The supplier took a little off the whole nota, as they do for a regular.
  const totalRp = all.reduce((sum, line) => sum + line.lineRp, 0) - DEMO_NOTA_DISCOUNT_RP;
  const pages: ReadNotaRes[] = [];
  for (let at = 0; at < all.length; at += DEMO_PAGE_LINES) {
    const last = at + DEMO_PAGE_LINES >= all.length;
    // Where `notaPicture` draws each line, as the model says it: the middle of its text, in
    // thousandths of the page's height (the page is 1000 tall).
    const pageLines = all
      .slice(at, at + DEMO_PAGE_LINES)
      .map((line, index) => ({ ...line, top: DEMO_LINE_Y + index * DEMO_LINE_STEP - 5 }));
    pages.push({
      reading: {
        supplier: at === 0 ? 'Sinar Jaya Part' : null,
        number: at === 0 ? 'SJ-0192' : null,
        date: null,
        lines: pageLines,
        totalRp: last ? totalRp : null,
        discountRp: last ? DEMO_NOTA_DISCOUNT_RP : null,
        shippingRp: null,
      },
      lineChecks: pageLines.map(() => true),
      totalCheck: last && pages.length === 0 ? true : null,
    });
  }
  return pages;
}

/** A part's name as a supplier jots it on a nota. */
const demoShorthand = (name: string): string =>
  name
    .toLowerCase()
    .replace('baterai', 'batre')
    .replace('iphone', 'ip')
    .replace('incell', 'inc')
    .replace('kamera', 'kam')
    .replace('original', 'ori');

/** Parts a page of a nota for goods bought on the spot lists. */
const DEMO_LOOSE_PARTS = 3;

/**
 * Page `at` of a nota no order was typed for: the next few parts of Barang in the supplier's
 * shorthand, and on the first page a line smudged and one that is no part of Barang yet.
 */
function demoLooseNota(names: readonly string[], at: number): ReadNotaRes {
  const parts = names.slice(at * DEMO_LOOSE_PARTS, (at + 1) * DEMO_LOOSE_PARTS);
  const lines = [
    ...parts.map((name, index) => {
      const qty = index + 2;
      const unitRp = 85_000 * (index + 1);
      return {
        text: demoShorthand(name),
        qty,
        unitRp,
        lineRp: qty * unitRp,
        sure: !(at === 0 && index === 1),
      };
    }),
    ...(at === 0
      ? [{ text: 'kabel data type c 1m', qty: 10, unitRp: 8_000, lineRp: 80_000, sure: true }]
      : []),
  ].map((line, index) => ({ ...line, top: DEMO_LINE_Y + index * DEMO_LINE_STEP - 5 }));
  return {
    reading: {
      supplier: at === 0 ? 'Sumber Jaya Sparepart' : null,
      number: at === 0 ? 'SJ-0207' : null,
      date: null,
      lines,
      totalRp: lines.reduce((sum, line) => sum + line.lineRp, 0),
      discountRp: null,
      shippingRp: null,
    },
    lineChecks: lines.map(() => true),
    totalCheck: true,
  };
}

/** A demo nota page drawn as the paper would look, so the screens have a page to show. */
function notaPicture(page: ReadNotaRes, date: string): string {
  const { reading } = page;
  const money = (rp: number | null): string =>
    rp === null ? '' : rp.toLocaleString('id-ID').replace(/,/g, '.');
  const escape = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = reading.lines
    .map((line, index) => {
      const y = DEMO_LINE_Y + index * DEMO_LINE_STEP;
      return [
        `<text x="40" y="${y}">${line.qty ?? ''}</text>`,
        `<text x="90" y="${y}"${line.sure ? '' : ' opacity="0.45" filter="url(#smudge)"'}>${escape(line.text)}</text>`,
        `<text x="610" y="${y}" text-anchor="end">${money(line.unitRp)}</text>`,
        `<text x="720" y="${y}" text-anchor="end">${money(line.lineRp)}</text>`,
      ].join('');
    })
    .join('');
  const bottom = DEMO_LINE_Y + reading.lines.length * DEMO_LINE_STEP;
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="760" height="1000" viewBox="0 0 760 1000">',
    '<defs><filter id="smudge"><feGaussianBlur stdDeviation="1.6"/></filter></defs>',
    '<rect width="760" height="1000" fill="#fbf8f1"/>',
    '<g font-family="Courier New, monospace" font-size="16" fill="#1d2a6b">',
    reading.supplier === null
      ? '<text x="40" y="70" font-size="20">(lanjutan)</text>'
      : `<text x="40" y="70" font-size="32" font-weight="bold">${escape(reading.supplier)}</text><text x="40" y="104" font-size="18">Jl. Ahmad Yani 12, Sorong</text><text x="520" y="70" font-size="20">No. ${escape(reading.number ?? '')}</text><text x="520" y="104" font-size="18">${date.split('-').reverse().join('/')}</text>`,
    '<line x1="30" y1="130" x2="730" y2="130" stroke="#1d2a6b" stroke-width="2"/>',
    '<text x="40" y="160" font-size="16">QTY</text><text x="90" y="160" font-size="16">NAMA BARANG</text><text x="610" y="160" font-size="16" text-anchor="end">HARGA</text><text x="720" y="160" font-size="16" text-anchor="end">JUMLAH</text>',
    rows,
    reading.totalRp === null
      ? ''
      : `<line x1="30" y1="${bottom - 20}" x2="730" y2="${bottom - 20}" stroke="#1d2a6b"/>${
          reading.discountRp == null
            ? ''
            : `<text x="560" y="${bottom + 12}" text-anchor="end">DISKON</text><text x="720" y="${bottom + 12}" text-anchor="end">${money(reading.discountRp)}</text>`
        }<text x="560" y="${bottom + 40}" text-anchor="end" font-weight="bold">TOTAL</text><text x="720" y="${bottom + 40}" text-anchor="end" font-weight="bold">${money(reading.totalRp)}</text>`,
    '</g></svg>',
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
