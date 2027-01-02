// Identifiers for the `inventory` module: the business's parts list and each store's stock
// (product-scope.md, "Parts and stock").
//
// Stock is never stored as a number to overwrite. Every change is a movement (a count, a part taken
// for a servisan, a part put back), and what a store has is the sum of its movements. Each movement
// is its own entity, so two phones moving the same part offline never collide and a re-fold touches
// one row.
import { SALES_PERMISSION } from '../sales/constants.js';
import type { OwnershipStep } from './ownership-machine.js';

export const INVENTORY_MODULE_ID = 'inventory' as const;

/** One part on the business's list. Tenant-wide: every store sees the same list. */
export const INVENTORY_ITEM_ENTITY = 'inventory_item' as const;
/** One category of the list (LCD, Baterai, Charger), with the fields its items fill in. */
export const INVENTORY_CATEGORY_ENTITY = 'inventory_category' as const;
/** One stock movement in one store. */
export const INVENTORY_MOVEMENT_ENTITY = 'inventory_movement' as const;
/** One transfer of parts from one store to another (transfers/). */
export const INVENTORY_TRANSFER_ENTITY = 'inventory_transfer' as const;
/** One arrival of a transfer's parts at the store it was sent to. */
export const INVENTORY_TRANSFER_ARRIVAL_ENTITY = 'inventory_transfer_arrival' as const;
/** One owner's settlement of a transfer's parts that never arrived (or arrived after all). */
export const INVENTORY_TRANSFER_SETTLEMENT_ENTITY = 'inventory_transfer_settlement' as const;
/** Pieces of a Kiriman the receiving store found broken, reported to its sender (transfers/damage.ts). */
export const INVENTORY_TRANSFER_DAMAGE_ENTITY = 'inventory_transfer_damage' as const;
/**
 * What one received movement cost to buy, keyed by that movement's id. Its own entity and table,
 * read only with `inventory.read_cost`, so a store device holds stock moves without their cost.
 */
export const INVENTORY_COST_ENTITY = 'inventory_cost' as const;
/**
 * One part's minimum stock, set by the owner per store. The entity id is the item's id; each store
 * has its own row, so a re-fold of the item's minimums replays every store's.
 */
export const INVENTORY_MINIMUM_ENTITY = 'inventory_minimum' as const;
/**
 * The owner's arrival days for one supply source (a supplier, or the store that sends), per store
 * (reorder.ts). The entity id is the source's id; each store has its own row.
 */
export const INVENTORY_ARRIVAL_DAYS_ENTITY = 'inventory_arrival_days' as const;
/** A store's "Pesan tiap" (reorder.ts). The entity id is the store's id. */
export const INVENTORY_ORDER_EVERY_ENTITY = 'inventory_order_every' as const;
/**
 * Where a part is restocked from in a store, pinned by the owner (reorder.ts). The entity id is the
 * item's id; each store has its own row.
 */
export const INVENTORY_REORDER_SOURCE_ENTITY = 'inventory_reorder_source' as const;
/**
 * A Gudang's harga kirim markup for one category (owner decision 2026-12-09). The entity id is the
 * category's id; each Gudang has its own row.
 */
export const INVENTORY_MARKUP_ENTITY = 'inventory_markup' as const;
/**
 * An owner's harga kirim for parts on one Kiriman from a Gudang, in place of the markup. The entity
 * id is the transfer's id; each part has its own row.
 */
export const INVENTORY_TRANSFER_PRICE_ENTITY = 'inventory_transfer_price' as const;
/** How a Kiriman travels: carrier, resi, boxes and the day it should arrive (one per Kiriman). */
export const INVENTORY_TRANSFER_TRACKING_ENTITY = 'inventory_transfer_tracking' as const;
/**
 * Permintaan barang (owner decision 2026-12-09): a store asks a Gudang or another store for parts.
 * Nothing moves until the asked store answers it with a Kiriman.
 */
export const INVENTORY_STOCK_REQUEST_ENTITY = 'inventory_stock_request' as const;
/** One stock opname: a store (or some of its categories) counted in one go (opname/). */
export const INVENTORY_OPNAME_ENTITY = 'inventory_opname' as const;
/** One count sheet printed for an opname, to count on paper and type in later. */
export const INVENTORY_OPNAME_SHEET_ENTITY = 'inventory_opname_sheet' as const;
/** One part counted in an opname; a later count of the same part replaces it. */
export const INVENTORY_OPNAME_COUNT_ENTITY = 'inventory_opname_count' as const;
/**
 * Titip jual (consignment.ts): whose goods an item is and what a piece pays that supplier ("harga
 * setor"), each change kept with when it took effect. The entity id is the item's id. Its own
 * entity and table, read only with `inventory.read_cost`: the payout is a cost.
 */
export const INVENTORY_CONSIGNMENT_ENTITY = 'inventory_consignment' as const;
/** Whose goods one stock movement was when the server judged it. The entity id is the movement's. */
export const INVENTORY_OWNER_ENTITY = 'inventory_movement_owner' as const;

export const INVENTORY_TABLE = {
  items: 'inventory_items',
  movements: 'inventory_movements',
  fits: 'inventory_item_fits',
  itemCategories: 'inventory_item_categories',
  facets: 'inventory_item_facets',
  categories: 'inventory_categories',
  transfers: 'inventory_transfers',
  transferLines: 'inventory_transfer_lines',
  transferArrivals: 'inventory_transfer_arrivals',
  transferArrivalLines: 'inventory_transfer_arrival_lines',
  transferSettlements: 'inventory_transfer_settlements',
  transferSettlementLines: 'inventory_transfer_settlement_lines',
  transferDamages: 'inventory_transfer_damages',
  transferDamageLines: 'inventory_transfer_damage_lines',
  costs: 'inventory_costs',
  opnames: 'inventory_opnames',
  opnameRecounts: 'inventory_opname_recounts',
  opnameSheets: 'inventory_opname_sheets',
  opnameCounts: 'inventory_opname_counts',
  opnameSheetPhotos: 'inventory_opname_sheet_photos',
  minimums: 'inventory_minimums',
  arrivalDays: 'inventory_arrival_days',
  orderEvery: 'inventory_order_every',
  reorderSources: 'inventory_reorder_sources',
  markups: 'inventory_markups',
  markupHistory: 'inventory_markup_history',
  transferPrices: 'inventory_transfer_prices',
  transferTracking: 'inventory_transfer_tracking',
  stockRequests: 'inventory_stock_requests',
  consignmentTerms: 'inventory_consignment_terms',
  movementOwners: 'inventory_movement_owners',
} as const;

/**
 * Harga kirim (owner decision 2026-12-09): what a store pays a Gudang for a part, the Gudang's
 * average cost when it sent the part plus the markup of the part's category, whole percent.
 */
export const MAX_MARKUP_PERCENT = 500;

/** A piece's harga kirim at `percent` markup over `averageCost`, to the rupiah. */
export function shippingPrice(averageCost: number, percent: number): number {
  return Math.round((averageCost * (100 + percent)) / 100);
}

/** The most an owner's "Pesan saat sisa" may be. */
export const MAX_MINIMUM = 9999;

/** Typed digits as a minimum; null when empty or too large. */
export function parseMinimum(text: string): number | null {
  if (text === '' || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value <= MAX_MINIMUM ? value : null;
}

/** The most phone models one part can list as fitting. */
export const MAX_PART_FITS = 50;

/** What a category field holds: one pick, several picks, free text, or the phones the item fits. */
export const FIELD_KINDS = ['one', 'many', 'text', 'phones'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** Category limits: enough for any real list, small enough that a mistake cannot balloon a sync. */
export const MAX_CATEGORY_FIELDS = 12;
export const MAX_FIELD_OPTIONS = 100;
export const MAX_ITEM_TAGS = 20;
/** The most items one save of the PC's table sends; a long sheet saves in runs of these. */
export const MAX_ITEMS_PER_ADD = 100;
/** The facet a tag is filed under in `inventory_item_facets`; field values use the field's id. */
export const TAG_FACET = 'tag' as const;

export const INVENTORY_OP = {
  categoryAdded: 'inventory.category_added',
  categoryEdited: 'inventory.category_edited',
  itemAdded: 'inventory.item_added',
  itemEdited: 'inventory.item_edited',
  /** "Satuan beli": the pack a part is bought in (a Dus of 12), or none. */
  itemPackSet: 'inventory.item_pack_set',
  stockCounted: 'inventory.stock_counted',
  itemTaken: 'inventory.item_taken',
  itemPutBack: 'inventory.item_put_back',
  stockReceived: 'inventory.stock_received',
  stockSent: 'inventory.stock_sent',
  transferSent: 'inventory.transfer_sent',
  transferReceived: 'inventory.transfer_received',
  transferCancelled: 'inventory.transfer_cancelled',
  transferSettled: 'inventory.transfer_settled',
  /** The receiving store reported pieces of a Kiriman that came in broken, with a photo. */
  transferDamageReported: 'inventory.transfer_damage_reported',
  /** Its report taken back before the sending store's owner decided. */
  transferDamageWithdrawn: 'inventory.transfer_damage_withdrawn',
  stockCosted: 'inventory.stock_costed',
  /** Modal awal: what counted stock with no cost yet cost a piece (owners). */
  openingCostSet: 'inventory.opening_cost_set',
  /** Parts set aside from the store's stock as damaged ("Rusak"). */
  movedToRusak: 'inventory.stock_damaged',
  /** Parts taken out of Rusak back into the store's stock (owners). */
  movedFromRusak: 'inventory.rusak_restored',
  /** Parts sent back to a supplier on a return (purchasing records the return). */
  stockReturned: 'inventory.stock_returned',
  opnameStarted: 'inventory.opname_started',
  opnameSheetPrinted: 'inventory.opname_sheet_printed',
  opnameCounted: 'inventory.opname_counted',
  /** The filled paper sheet its counts were read from, kept with the opname. */
  opnameSheetPhotographed: 'inventory.opname_sheet_photographed',
  opnameSubmitted: 'inventory.opname_submitted',
  opnameRecountAsked: 'inventory.opname_recount_asked',
  opnameApproved: 'inventory.opname_approved',
  opnameRejected: 'inventory.opname_rejected',
  /** One part's stock set by an approved opname, as of when it was counted. */
  opnameStockAdjusted: 'inventory.opname_stock_adjusted',
  /**
   * The owner set this store's "Pesan saat sisa" for a part (0: not ordered again), or put it back
   * to the worked-out one.
   */
  minimumSet: 'inventory.minimum_set',
  /** The owner set how many days a supply source takes to reach this store, or put it back. */
  arrivalDaysSet: 'inventory.arrival_days_set',
  /** The owner set this store's "Pesan tiap", or put it back to the default. */
  orderEverySet: 'inventory.order_every_set',
  /** The owner pinned where this store restocks a part from, or put it back to the last source. */
  reorderSourceSet: 'inventory.reorder_source_set',
  /** The Gudang's harga kirim markup for a category, or none (owners). */
  markupSet: 'inventory.markup_set',
  /** An owner's harga kirim for a part on a Kiriman from a Gudang, or none for the markup's. */
  transferPriced: 'inventory.transfer_priced',
  /** The sender noted how a Kiriman travels: carrier, resi, boxes, expected arrival. */
  transferTracked: 'inventory.transfer_tracked',
  /** A store asked another for parts (Permintaan barang); nothing moves yet. */
  stockRequested: 'inventory.stock_requested',
  /** The asked store sent a Kiriman for it, partly if need be: the request is closed. */
  stockRequestAnswered: 'inventory.stock_request_answered',
  /** The asked store said no, with why. */
  stockRequestDeclined: 'inventory.stock_request_declined',
  /** The store that asked took it back. */
  stockRequestWithdrawn: 'inventory.stock_request_withdrawn',
  /** A part with no barcode gets the shop's own, as its first label is printed at a Gudang. */
  barcodeAssigned: 'inventory.barcode_assigned',
  /** An owner voided a Kiriman arrival recorded by mistake (owners). */
  transferArrivalVoided: 'inventory.transfer_arrival_voided',
  /** A voided delivery's or arrival's parts taken back out of stock, one part per op. */
  receiptReversed: 'inventory.receipt_reversed',
  /** Pieces sold at the counter, one item per op; the sale (sales) says what and how many. */
  itemSold: 'inventory.item_sold',
  /** Pieces of a cancelled sale back into stock, one item per op; the sale says how many. */
  itemSaleReversed: 'inventory.item_sale_reversed',
  /**
   * Pieces swapped for other goods ("Tukar barang") back into stock or Rusak, one item per op: as
   * `itemSaleReversed`, but a seller's own to record.
   */
  itemExchanged: 'inventory.item_exchanged',
  /**
   * A warranty swap (sales' "Klaim garansi"), one item per op: the same number of pieces out of
   * stock to the customer and their faulty ones into Rusak, which is one move from stock to Rusak.
   */
  itemWarrantySwapped: 'inventory.item_warranty_swapped',
  /** An owner changed why a move into Rusak says its parts broke (`RUSAK_CAUSES`). */
  rusakCauseChanged: 'inventory.rusak_cause_changed',
  /** An item became one supplier's Titip jual, or the business's own again (consignment.ts). */
  itemConsigned: 'inventory.item_consigned',
  /** What a Titip jual piece pays its supplier from now on ("harga setor"), with whose it is. */
  consignmentPriced: 'inventory.consignment_priced',
  /** Whose goods a movement was when the server judged it, written by the server alone. */
  stockOwned: 'inventory.stock_owned',
  /** Titip jual pieces their supplier took back, one item per op (purchasing records the visit). */
  stockTakenBack: 'inventory.stock_taken_back',
} as const;

/**
 * What the server flags for the business owner in Perlu dicek (server sync/inventory-conflicts.ts).
 * `stockLowered`: a count that lowered a store's stock, parts written off.
 */
export const INVENTORY_CONFLICT_KEY = {
  stockLowered: 'inventory.stock_lowered',
  /**
   * "Masuk Rusak": parts set aside as damaged, by a Manajer or put back damaged by a technician. The
   * server flags each for the owner to look at in Perlu dicek until marked checked (owner decision
   * 2026-12-09).
   */
  intoRusak: 'inventory.into_rusak',
  /**
   * "Kiriman hilang": parts of a Kiriman its sender wrote off as lost on the way. Stock leaves the
   * business on an owner's word, so the server flags each for the business owner (review choice 3).
   */
  transferLost: 'inventory.transfer_lost',
  /**
   * "Penerimaan Kiriman dibatalkan": an arrival voided at the receiving store, so its parts leave
   * stock and count as still on the way again. Flagged the same way (review choice 5).
   */
  transferArrivalVoided: 'inventory.transfer_arrival_voided',
  /**
   * "Rusak dari toko": broken parts a store sent back to a Gudang, counted into its Rusak. What the
   * store owes the Gudang falls with them, so the server flags each for the Gudang's owner.
   */
  rusakSentBack: 'inventory.rusak_sent_back',
  /** A part, or a supplier, whose pieces come back faulty far more often than usual. */
  oftenFaulty: 'inventory.often_faulty',
  /** A buy price far from the item's last one in the store (odd-cost.ts `costFar`). */
  oddCost: 'inventory.odd_cost',
  /** A single count far above what the store held (`countFarAbove`). */
  oddCount: 'inventory.odd_count',
} as const;

export const INVENTORY_PERMISSION = {
  read: 'inventory.read',
  /** Set up the categories, their fields and how their items are named (the business owner). */
  manageCategories: 'inventory.manage_categories',
  /** Add parts to the business's list and edit them. */
  manageItems: 'inventory.manage_items',
  /** Set how many of a part the store has, from a count. */
  count: 'inventory.count',
  /** Take parts for a servisan and put them back, while it is being worked on. */
  useParts: 'inventory.use_parts',
  /** Take or put back parts on a servisan that is no longer being worked on (owners). */
  correctUse: 'inventory.correct_use',
  /** Add parts that arrived (from a supplier, or sent by another store) to the store's stock. */
  receive: 'inventory.receive',
  /** "Kirim barang antar toko": send parts to another store, and cancel a send not yet received. */
  transfer: 'inventory.transfer',
  /** Settle what a sent transfer is missing: back into stock, or written off (owners). */
  settleTransfer: 'inventory.settle_transfer',
  /**
   * "Lihat harga beli": what parts cost to buy and each store's average cost. Devices hold costs
   * only where everyone they sync for may read them (least-privilege sync).
   */
  readCost: 'inventory.read_cost',
  /**
   * "Kembalikan sparepart rusak ke stok": take parts out of Rusak and back into stock (owners).
   * Moving parts to Rusak is a count's power: whoever counts the stock may set damaged parts aside.
   */
  restoreRusak: 'inventory.restore_rusak',
  /**
   * "Retur ke supplier": send parts back to a supplier, from stock or Rusak, and settle the return
   * (replacement in, parts refused back, or credit). Purchasing keeps the return; the parts leave
   * here, so the permission is stock's (owners).
   */
  returnParts: 'inventory.return_parts',
  /** "Atur stock opname": start an opname, end its counting, ask for a recount, or cancel it. */
  manageOpname: 'inventory.manage_opname',
  /**
   * "Setujui stock opname": apply an opname's differences to stock. Limited by the role's stock
   * loss limit, counted at average cost.
   */
  approveOpname: 'inventory.approve_opname',
  /**
   * "Atur harga kirim": a Gudang's markup per category and a Kiriman's price per part, what the
   * stores it sends to pay for them (owners).
   */
  setShippingPrice: 'inventory.set_shipping_price',
  /**
   * "Batalkan penerimaan barang": void a supplier delivery or Kiriman arrival recorded by mistake,
   * taking its parts back out of stock (owners).
   */
  voidReceipt: 'inventory.void_receipt',
  /**
   * "Atur titip jual": say an item is one supplier's Titip jual and what a piece pays them, which is
   * what the business will owe (owners).
   */
  setConsignment: 'inventory.set_consignment',
} as const;

/** What a movement was. */
export const MOVEMENT_KINDS = [
  'counted',
  'taken',
  'put_back',
  'received',
  'sent',
  'moved',
  'reversed',
  /** Sold at the counter (sales); its use is the sale. */
  'sold',
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/**
 * Where in a store a movement's parts are: its usable stock, or "Rusak" (damaged parts kept apart,
 * to return to a supplier or write off). Each place has its own count and its own on hand. A move
 * between places is one movement: `qty` into `place`, the same out of `fromPlace`. The store's
 * average cost spans both: a damaged part cost what it cost.
 */
export const STOCK_PLACES = ['stock', 'rusak'] as const;
export type StockPlace = (typeof STOCK_PLACES)[number];

/**
 * Why parts went into Rusak: they came faulty from the supplier ("Cacat dari supplier"), which the
 * store may claim back, or they broke at the store ("Rusak di toko"), which stays the store's loss.
 * Null on a movement made before the cause was asked: never claimable until an owner names it.
 */
export const RUSAK_CAUSES = ['supplier', 'store'] as const;
export type RusakCause = (typeof RUSAK_CAUSES)[number];

/**
 * The movement kinds that put parts into Rusak with a cause: set aside (`moved`), put back damaged
 * (`put_back`), or come back faulty from a sale or a warranty swap (`sold`).
 */
export const INTO_RUSAK_KINDS = [
  'moved',
  'put_back',
  'sold',
] as const satisfies readonly MovementKind[];

/** What one movement changed `place` by: every reader of a place's stock sums this. */
export function placeQty(
  movement: { readonly qty: number; readonly place: string; readonly fromPlace: string | null },
  place: StockPlace,
): number {
  return (
    (movement.place === place ? movement.qty : 0) -
    (movement.fromPlace === place ? movement.qty : 0)
  );
}

/**
 * What parts can be taken for. Each kind is checked by the module that owns it (part-use.ts), so
 * the stock rules never read another module's records themselves.
 */
export const PART_USE_KINDS = ['repair_ticket', 'shop_work'] as const;
/**
 * Glue, a screwdriver, anything from stock a technician used for work but for no one servisan: it
 * leaves for good under their name and counts as Lem dan alat servis (docs/product-scope.md,
 * "Supplies for repair work"). Each take is its own use, named by its own movement.
 */
export const SHOP_WORK_USE_KIND = 'shop_work' satisfies PartUseKind;
/** What a take for work carries as its use's name, the same on every device. */
export const SHOP_WORK_LABEL = 'Lem dan alat servis';
export type PartUseKind = (typeof PART_USE_KINDS)[number];

/**
 * Where received parts came from. Each kind is checked by the module that owns it
 * (stock-source.ts), as part uses are: a purchase receipt by purchasing.
 */
export const OUTSIDE_STOCK_SOURCE_KINDS = [
  'purchase_receipt',
  'return_replacement',
  'return_refused',
  /** Every piece of a return recorded by mistake, which never went to the supplier. */
  'return_cancelled',
  /** Titip jual pieces a supplier left at the store (purchasing consignment/). */
  'consignment_receipt',
  /** Taken out of a dead phone the shop may keep (repair donor-phone.ts). */
  'donor_phone',
] as const;
export type OutsideStockSourceKind = (typeof OUTSIDE_STOCK_SOURCE_KINDS)[number];

/**
 * Parts coming in from a transfer, which inventory checks itself: an arrival at the store it was
 * sent to, or parts back at the sender (a cancel, or an owner settling what never arrived).
 */
export const TRANSFER_STOCK_SOURCE_KINDS = [
  'transfer_arrival',
  'transfer_cancel',
  'transfer_settlement',
] as const;

export const STOCK_SOURCE_KINDS = [
  ...OUTSIDE_STOCK_SOURCE_KINDS,
  ...TRANSFER_STOCK_SOURCE_KINDS,
] as const;
export type StockSourceKind = (typeof STOCK_SOURCE_KINDS)[number];

/**
 * Sources whose record is written in the same save as its parts coming into stock: a delivery, a
 * Kiriman arrival, a Kiriman cancelled, a supplier's answer to a return or its cancel. Record and movements stand only together (core
 * op-units.ts), and the record only with every one of its lines in stock (rules.ts inStockUnit).
 */
export const RECORDED_WITH_STOCK_SOURCE_KINDS = [
  'purchase_receipt',
  'transfer_arrival',
  'transfer_cancel',
  'consignment_receipt',
  'return_replacement',
  'return_refused',
  'return_cancelled',
] as const satisfies readonly StockSourceKind[];
export type RecordedWithStockSourceKind = (typeof RECORDED_WITH_STOCK_SOURCE_KINDS)[number];

/**
 * What an owner can take back when it was recorded by mistake (a delivery, a Kiriman arrival, a
 * supplier's answer to a return): the parts it brought leave again, from the place they came into,
 * in an `inventory.receipt_reversed` movement filed under the same source.
 */
export const VOIDABLE_SOURCE_KINDS = [
  'purchase_receipt',
  'transfer_arrival',
  'return_replacement',
  'return_refused',
] as const;
export type VoidableSourceKind = (typeof VOIDABLE_SOURCE_KINDS)[number];

/**
 * Sources that bring the store's own parts back, or a supplier's like-for-like replacement for
 * them: they come in at the store's average, not as a new purchase waiting for its price.
 */
export const RESTOCK_SOURCE_KINDS: readonly StockSourceKind[] = [
  'transfer_cancel',
  'transfer_settlement',
  'return_replacement',
  'return_refused',
  'return_cancelled',
];

/** Sources that can bring broken parts into Rusak: a supplier's refusal, a return cancelled, and Kiriman. */
export const RUSAK_SOURCE_KINDS: readonly StockSourceKind[] = [
  'return_refused',
  'return_cancelled',
  'transfer_arrival',
  'transfer_cancel',
  'transfer_settlement',
];

/**
 * Where parts leave to outside the business, checked by the module that owns it: a return to a
 * supplier (purchasing), a sale and a warranty swap (sales).
 */
export const OUTSIDE_STOCK_SINK_KINDS = [
  'supplier_return',
  'sale',
  'warranty',
  /** Titip jual pieces their supplier took back (purchasing consignment/). */
  'consignment_return',
] as const;
export type OutsideStockSinkKind = (typeof OUTSIDE_STOCK_SINK_KINDS)[number];
/** The outside sinks `inventory.stock_returned` names: a return to a supplier. A sale is sold. */
export const RETURN_SINK_KINDS = ['supplier_return'] as const;
/** The outside sinks `inventory.stock_taken_back` names: a supplier collecting its Titip jual. */
export const TAKE_BACK_SINK_KINDS = ['consignment_return'] as const;

/**
 * The ownership step (ownership-machine.ts) each source brings goods in by and each outside sink
 * takes them out by, or null for moves inside the business and sales, which take either kind. The
 * stock rules refuse an item the step does not allow (rules.ts `requireOwnership`), so Titip jual
 * never comes in on a bill and bought goods never leave as a supplier's.
 */
export const STOCK_OWNERSHIP = {
  purchase_receipt: 'buy',
  return_replacement: 'returnToSupplier',
  return_refused: 'returnToSupplier',
  return_cancelled: 'returnToSupplier',
  consignment_receipt: 'consignIn',
  donor_phone: 'buy',
  transfer_arrival: null,
  transfer_cancel: null,
  transfer_settlement: null,
  supplier_return: 'returnToSupplier',
  consignment_return: 'takeBack',
  sale: null,
  warranty: null,
} as const satisfies Readonly<Record<StockSourceKind | OutsideStockSinkKind, OwnershipStep | null>>;

/**
 * Sends whose cost the server freezes as they leave (system-cost.ts): a Kiriman, which the
 * receiving store takes in at that cost, and a return to a supplier, whose refused or replaced
 * parts come back at it. A price learned later for parts that came before moves the shelf, never
 * what is already away.
 */
export const FROZEN_SEND_KINDS: readonly string[] = ['transfer', 'supplier_return'];

/**
 * Where sent parts go. A transfer on its way to another store, or an owner's settlement saying
 * parts the sender took back did arrive after all. A return to a supplier is
 * `OUTSIDE_STOCK_SINK_KINDS`, recorded by `inventory.stock_returned`.
 */
export const STOCK_SINK_KINDS = ['transfer', 'transfer_settlement'] as const;
export type StockSinkKind = (typeof STOCK_SINK_KINDS)[number];

/**
 * What an owner decides for a transfer's parts. Missing ones are `back` on the sender's shelf or
 * `lost` (written off). When more turns out accounted for than was sent (parts the receiver
 * counted in after all), a write-off is undone as `found` (no stock moves: the parts never came
 * back) and a take-back as `arrived` (they leave the sender's stock again).
 *
 * Pieces the receiver reported broken are `damaged` when the sending store bears them (into its
 * Rusak) or `charged` when the receiving store does (counted in there, into its Rusak, at what it
 * pays for them). The server writes the stock either way (transfers/damage.ts).
 */
export const SETTLEMENT_OUTCOMES = [
  'back',
  'lost',
  'found',
  'arrived',
  'damaged',
  'charged',
] as const;
export type SettlementOutcome = (typeof SETTLEMENT_OUTCOMES)[number];

/**
 * How a transfer reads: on its way with nothing in yet; part of it in and the rest not; done
 * (everything arrived or settled); cancelled; or more accounted for than was sent (an arrival
 * recorded offline after the sender took the parts back), for the sending owner to check.
 */
export const TRANSFER_STAGES = ['sent', 'partial', 'done', 'cancelled', 'over'] as const;
export type TransferStage = (typeof TRANSFER_STAGES)[number];

/** The stages a transfer list can hold, to offer as a filter: still open, or any. */
export const transferStagesOf = (filter: 'open' | 'all'): readonly TransferStage[] =>
  filter === 'open'
    ? ['sent', 'partial', 'over']
    : ['sent', 'partial', 'over', 'done', 'cancelled'];

/** What an opname's movements are filed under, as a use is. */
export const OPNAME_USE_KIND = 'opname' as const;

/**
 * Where an opname is: being counted; counting ended, waiting for approval; approved (its
 * differences are stock); or cancelled (nothing moved).
 */
export const OPNAME_STAGES = ['counting', 'submitted', 'approved', 'rejected'] as const;
export type OpnameStage = (typeof OPNAME_STAGES)[number];

/** The most categories one opname names; more is the whole store. */
export const MAX_OPNAME_CATEGORIES = 100;

/** How many times the last buy price, or how small a part of it, is asked about (odd-cost.ts). */
export const FAR_TIMES = 2;

/** How many parts one form may price at once: as many as an order holds. */
export const MAX_PRICED_LINES = 500;

/** Limits: as an order's, enough for any real transfer. */
export const MAX_TRANSFER_LINES = 200;

/** The most of one part a single movement may carry, either way. Catches a mistyped extra zero. */
export const MAX_MOVEMENT_QTY = 10_000;
/** The most a store can count of one part. */
export const MAX_COUNTED_QTY = 1_000_000;
/**
 * The most a count box takes, below the shortest barcode (8 digits): a code scanned into a count box
 * is refused, never saved as a number of pieces.
 */
export const MAX_TYPED_COUNT = 99_999;
/** The most one piece can cost to buy, in whole rupiah. Catches a mistyped run of zeros. */
export const MAX_UNIT_COST = 1_000_000_000;

/** Who sees the parts list. */
export function opensParts(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return reader.hasPermission(INVENTORY_PERMISSION.read);
}

/**
 * Who sees "Kiriman": whoever reads the stock and sends parts to another store, receives them, or
 * settles what never arrived.
 */
export function opensTransfers(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return (
    reader.hasPermission(INVENTORY_PERMISSION.read) &&
    (reader.hasPermission(INVENTORY_PERMISSION.transfer) ||
      reader.hasPermission(INVENTORY_PERMISSION.receive) ||
      reader.hasPermission(INVENTORY_PERMISSION.settleTransfer))
  );
}

/**
 * Whether a count needs a reason: one that lowers the stock writes parts off, so it says why (the
 * server rule refuses it otherwise). A count that matches or finds more needs none.
 */
export function countNeedsReason(counted: number, expected: number): boolean {
  return counted < expected;
}

/**
 * Whether a corrected count is so far above the record that it reads as a slip (a digit twice, a
 * number typed in the wrong box): asked about once before it is saved.
 */
export function countFarAbove(counted: number, recorded: number): boolean {
  return counted >= 100 && counted >= 10 * Math.max(1, recorded);
}

/** Whether Stock opname opens for this reader: someone who counts, or who runs or approves one. */
export function opensOpname(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return (
    reader.hasPermission(INVENTORY_PERMISSION.read) &&
    (reader.hasPermission(INVENTORY_PERMISSION.count) ||
      reader.hasPermission(INVENTORY_PERMISSION.manageOpname) ||
      reader.hasPermission(INVENTORY_PERMISSION.approveOpname))
  );
}

/**
 * Whether "Cek harga" shows in Barang: it reads the stock and the sell prices, so it needs both.
 * `sales` is null where the app sells nothing.
 */
export function opensPriceCheck(
  reader: { hasPermission(permissionId: string): boolean },
  sales: { hasPermission(permissionId: string): boolean } | null,
): boolean {
  return (
    reader.hasPermission(INVENTORY_PERMISSION.read) &&
    sales !== null &&
    sales.hasPermission(SALES_PERMISSION.read)
  );
}

/**
 * The records a stock movement can open from an item's history, by the movement's use kind: the
 * servisan a part went into, the sale it left with, the count that corrected it. What opens each is
 * in one place (repair/record-kinds.tsx).
 */
export const MOVEMENT_RECORD = {
  ticket: 'repair_ticket',
  sale: 'sale',
  transfer: 'transfer',
  receipt: 'purchase_receipt',
  supplierReturn: 'supplier_return',
  /** What a supplier answered to a return, by the answer's own id. */
  returnReplaced: 'return_replacement',
  returnRefused: 'return_refused',
  returnCancelled: 'return_cancelled',
  /** A sold piece swapped under warranty, by the claim's own id. */
  warranty: 'warranty',
  opname: OPNAME_USE_KIND,
} as const satisfies {
  readonly ticket: PartUseKind;
  readonly sale: OutsideStockSinkKind;
  readonly transfer: StockSinkKind;
  readonly receipt: OutsideStockSourceKind;
  readonly supplierReturn: OutsideStockSinkKind;
  readonly returnReplaced: OutsideStockSourceKind;
  readonly returnRefused: OutsideStockSourceKind;
  readonly returnCancelled: OutsideStockSourceKind;
  readonly warranty: OutsideStockSinkKind;
  readonly opname: typeof OPNAME_USE_KIND;
};

/**
 * The record a movement opens: its servisan, sale, warranty claim, delivery, supplier return or the
 * answer to one, stock opname, or the Kiriman it was sent, cancelled, received or settled on. Null
 * for a count outside an opname, a correction or anything else.
 */
export function movementRecord(movement: {
  readonly useKind: string | null;
  readonly useId: string | null;
  readonly transferId?: string | null | undefined;
}): { readonly kind: string; readonly id: string } | null {
  const { useKind, useId } = movement;
  if (useKind === null || useId === null) return null;
  switch (useKind) {
    case MOVEMENT_RECORD.ticket:
    case MOVEMENT_RECORD.sale:
    case MOVEMENT_RECORD.receipt:
    case MOVEMENT_RECORD.supplierReturn:
    case MOVEMENT_RECORD.returnReplaced:
    case MOVEMENT_RECORD.returnRefused:
    case MOVEMENT_RECORD.returnCancelled:
    case MOVEMENT_RECORD.warranty:
    case MOVEMENT_RECORD.opname:
      return { kind: useKind, id: useId };
    case 'transfer':
    case 'transfer_cancel':
      return { kind: MOVEMENT_RECORD.transfer, id: useId };
    case 'transfer_arrival':
    case 'transfer_settlement':
      return movement.transferId == null
        ? null
        : { kind: MOVEMENT_RECORD.transfer, id: movement.transferId };
    default:
      return null;
  }
}

/** An item hit: opened on its page in Barang › Stok. */
export const ITEM_RECORD_KIND = 'inventory.item' as const;

/** A Kiriman between stores: opened on its page in Barang › Kiriman. */
export const TRANSFER_RECORD_KIND = 'inventory.transfer' as const;
