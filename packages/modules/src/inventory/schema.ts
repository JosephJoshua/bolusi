// The dialect-neutral shape the `inventory` appliers and queries are typed against, as repair's
// schema.ts: no boolean columns (0/1 integers), times are ms epoch integers, quantities integers.
// Column order is the DDL order in both migrations and the manifest.

export interface InventoryItemsTable {
  id: string;
  tenantId: string;
  /** What the shop calls it: `LCD Redmi Note 10 + frame`. */
  name: string;
  /** 1 when `name` is built from the category's name format; 0 when someone typed it. */
  nameAuto: number;
  /** The supplier's or shop's code, if it has one. */
  code: string | null;
  /** What its barcode or QR code reads, to find it by scanning. */
  barcode: string | null;
  /** `inventory_categories.id`, or null for an item filed under no category. */
  categoryId: string | null;
  /**
   * What it has in each of its category's fields, as JSON `{ [fieldId]: string[] }`. The same values
   * are rows of `inventory_item_facets` for filtering.
   */
  fieldValues: string;
  /**
   * The phones it fits, as one line for lists and search: `Xiaomi Redmi Note 10, Xiaomi Poco M5s`.
   * The models themselves are rows of `inventory_item_fits`.
   */
  fits: string | null;
  /** 1 once taken off the list. Its history stays; it can no longer be taken. */
  archived: number;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  /** The product this item is one option of (a softcase's colour); null for a product alone. */
  productId: string | null;
  /** "Satuan beli": what the supplier's pack is called ("Dus"); null when bought by the piece. */
  packName: string | null;
  /** How many pieces one pack holds (2 or more); null with no pack. */
  packSize: number | null;
  /**
   * Titip jual: the supplier (`purchasing_suppliers.id`) whose goods this item is, paid only as
   * pieces are gone; null for the business's own. What a piece pays them is a cost, kept apart in
   * `inventory_consignment_terms`.
   */
  consignmentSupplierId: string | null;
}

/**
 * One change of an item's Titip jual terms, in force from `setAt` (consignment.ts): the supplier
 * and what a piece pays them, or both null once the item is the business's own again. Read only
 * with `inventory.read_cost`.
 */
export interface InventoryConsignmentTermsTable {
  /** The op's id. */
  id: string;
  tenantId: string;
  itemId: string;
  supplierId: string | null;
  /** Whole rupiah per piece. */
  payout: number | null;
  setBy: string;
  setAt: number;
}

/**
 * Whose goods one movement was when the server judged it (consignment.ts `stockOwnedFollowUp`): a
 * Titip jual supplier, or null for the business's own. A movement with no row is the business's
 * own, or one the server has not judged yet.
 */
export interface InventoryMovementOwnersTable {
  movementId: string;
  tenantId: string;
  storeId: string;
  itemId: string;
  supplierId: string | null;
}

export interface InventoryMovementsTable {
  id: string;
  tenantId: string;
  storeId: string;
  itemId: string;
  /** `MovementKind`. */
  kind: string;
  /** Signed change to the store's stock: a take is negative, a put-back positive. */
  qty: number;
  /** The place in the store it changed (constants.ts `STOCK_PLACES`): 'stock' or 'rusak'. */
  place: string;
  /** For a move between places: the place the parts left (`qty` came off it). Null otherwise. */
  fromPlace: string | null;
  /** For a count: how many were counted. Null otherwise. */
  counted: number | null;
  /** What the part was taken for (`PartUseKind`), or null. */
  useKind: string | null;
  useId: string | null;
  /** How the use read when the part was taken (a servisan number), for lists that show it. */
  useLabel: string | null;
  note: string | null;
  /** A damaged part's photo, as a `MediaRef` in JSON (a put-back into Rusak); null otherwise. */
  photoJson: string | null;
  /** Why the parts went into Rusak (`RusakCause`); null for any other movement, or one never asked. */
  rusakCause: string | null;
  userId: string;
  at: number;
}

/**
 * What one received movement cost a piece to buy. Its own table, read only by those who may see
 * costs, so a store device can hold every stock move without what it cost.
 */
export interface InventoryCostsTable {
  /** The `received` movement it prices. */
  movementId: string;
  tenantId: string;
  storeId: string;
  itemId: string;
  /** Whole rupiah per piece. */
  unitCost: number;
  /**
   * What all its pieces cost, exactly, when that is not a whole rupiah a piece (a bill's ongkir
   * spread over them); null reads as `unitCost` times the pieces.
   */
  totalCost: number | null;
  /** Who typed this price, and when. */
  userId: string;
  at: number;
  /**
   * The price this one replaced, and who had given it: a price typed at receiving that the bill
   * replaced (Joseph 2026-12-10). Null when it replaced none, or one the same.
   */
  replacedCost: number | null;
  replacedBy: string | null;
}

/** One phone model a part fits, picked from the phone catalog (or typed when it is not there). */
export interface InventoryItemFitsTable {
  itemId: string;
  /** Order as picked. */
  position: number;
  tenantId: string;
  /** Empty when only the model was typed. */
  brand: string;
  model: string;
  /** `storedModelKey(brand, model)`: narrows the parts that may fit a servisan's phone. */
  modelKey: string;
}

/**
 * One value an item is filed under, to filter by: a tag (`facet` = 'tag') or a value of one of its
 * category's fields (`facet` = the field's id). Child rows of the item, rewritten with each edit.
 */
export interface InventoryItemFacetsTable {
  itemId: string;
  position: number;
  tenantId: string;
  facet: string;
  /** As entered: `+ frame`. */
  value: string;
  /** `normalizeText(value)`: what filters match, so `+ Frame` and `+ frame` are one value. */
  valueKey: string;
}

/**
 * The category an item was filed under by each op that wrote its details, keyed by the op, so a sale
 * is judged at the price rule of the category the item was in when it was made (sales/pricing.ts).
 */
export interface InventoryItemCategoriesTable {
  id: string;
  tenantId: string;
  itemId: string;
  categoryId: string | null;
  setAt: number;
}

/** A category of the list, tenant-wide. */
export interface InventoryCategoriesTable {
  id: string;
  tenantId: string;
  name: string;
  /** 1 when its items are spareparts: only those are offered when taking parts for a servisan. */
  isPart: number;
  /** 1 for Jasa ("Pasang tempered glass", "Ongkir"): sold with no stock. Fixed once made. */
  service: number;
  /** JSON `CategoryField[]` (categories.ts): its fields, in form order. */
  fields: string;
  /** How its items are named, with a field's label in braces: `LCD {HP} {Kualitas} {Tambahan}`. */
  nameFormat: string;
  archived: number;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
}

/**
 * One transfer: parts sent from one store (`storeId`, which mints its number) to another. What has
 * arrived or been settled is never stored here: arrivals and settlements are their own entities, so
 * the two stores recording offline never overwrite each other.
 */
export interface InventoryTransfersTable {
  id: string;
  tenantId: string;
  /** The sending store. */
  storeId: string;
  toStoreId: string;
  /** `TR-K7Q-0001`: minted by the sending device, as order numbers are. */
  transferNumber: string;
  note: string | null;
  /** `StockPlace`: 'rusak' when broken parts were sent back to a Gudang, from Rusak into its Rusak. */
  place: string;
  sentBy: string;
  sentAt: number;
  cancelledBy: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
}

/** One part sent: child rows of the transfer. */
export interface InventoryTransferLinesTable {
  transferId: string;
  position: number;
  tenantId: string;
  itemId: string;
  /** The part's name when it was sent. */
  itemName: string;
  qty: number;
}

/** One arrival of a transfer's parts at the receiving store (`storeId`). */
export interface InventoryTransferArrivalsTable {
  id: string;
  tenantId: string;
  storeId: string;
  transferId: string;
  note: string | null;
  /**
   * The sending owner's decision that made this store pay for pieces that came in broken: written by
   * the server, into Rusak. Null for what the store counted in itself.
   */
  settlementId: string | null;
  userId: string;
  at: number;
  /** Set when an owner voided it: its parts left stock again (`inventory.receipt_reversed`). */
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

export interface InventoryTransferArrivalLinesTable {
  arrivalId: string;
  position: number;
  tenantId: string;
  transferId: string;
  itemId: string;
  qty: number;
}

/** An owner of the sending store (`storeId`) settling parts that did not arrive, or did after all. */
export interface InventoryTransferSettlementsTable {
  id: string;
  tenantId: string;
  storeId: string;
  transferId: string;
  reason: string | null;
  userId: string;
  at: number;
}

export interface InventoryTransferSettlementLinesTable {
  settlementId: string;
  position: number;
  tenantId: string;
  transferId: string;
  itemId: string;
  /** `SettlementOutcome`. */
  outcome: string;
  qty: number;
}

/** Pieces of a transfer the receiving store (`storeId`) reported broken, not counted into its stock. */
export interface InventoryTransferDamagesTable {
  id: string;
  tenantId: string;
  storeId: string;
  transferId: string;
  note: string | null;
  /** A `MediaRef` as JSON. */
  photo: string;
  userId: string;
  at: number;
  withdrawnBy: string | null;
  withdrawnAt: number | null;
}

export interface InventoryTransferDamageLinesTable {
  damageId: string;
  position: number;
  tenantId: string;
  transferId: string;
  itemId: string;
  qty: number;
}

/** One stock opname of a store (opname/). */
export interface InventoryOpnamesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `SO-K7Q-0001`: the starting device's code and its own counter. */
  opnameNumber: string;
  /** The categories counted, as a JSON array of ids; null for the whole store. */
  categoryIds: string | null;
  note: string | null;
  /** `OpnameStage`. */
  stage: string;
  startedBy: string;
  startedAt: number;
  /** Who ended the counting, and when (the latest time, after a recount). */
  submittedBy: string | null;
  submittedAt: number | null;
  /** Who approved or cancelled it, and when. */
  closedBy: string | null;
  closedAt: number | null;
  closeNote: string | null;
  /** 1 when the approver set parts nobody counted to 0. */
  missingAsZero: number;
  /** How many stock changes its approval makes; null before approval. */
  adjusted: number | null;
}

/** A part an approver sent back to be counted again, by someone other than who counted it. */
export interface InventoryOpnameRecountsTable {
  opnameId: string;
  itemId: string;
  tenantId: string;
  askedBy: string;
  askedAt: number;
  /** Who made the count sent back; they may not count it again. */
  fromUser: string | null;
}

/** A count sheet printed for an opname. */
export interface InventoryOpnameSheetsTable {
  id: string;
  tenantId: string;
  storeId: string;
  opnameId: string;
  printedBy: string;
  printedAt: number;
}

/**
 * One count of one part in an opname. The latest per part (by `at`) is the part's count. A count
 * typed in from a sheet is judged against stock when the sheet was printed (`countedAt`); one
 * counted on a device, when it was saved.
 */
export interface InventoryOpnameCountsTable {
  id: string;
  tenantId: string;
  storeId: string;
  opnameId: string;
  itemId: string;
  /** 'stock' or 'rusak': which of the part's places was counted. */
  place: string;
  counted: number;
  countedAt: number;
  sheetId: string | null;
  userId: string;
  at: number;
}

/** A photo of a filled count sheet that counts were read from: what the paper said. */
export interface InventoryOpnameSheetPhotosTable {
  mediaId: string;
  tenantId: string;
  storeId: string;
  opnameId: string;
  sheetId: string;
  mediaSha256: string;
  mediaMime: string;
  capturedAt: number;
  addedBy: string;
  addedAt: number;
}

/**
 * The owner's "Pesan saat sisa" for one part in one store (reorder.ts): below it the part is
 * ordered; 0 means it is not ordered again. Parts without a row use the worked-out number.
 */
export interface InventoryMinimumsTable {
  storeId: string;
  itemId: string;
  tenantId: string;
  minimum: number;
  updatedBy: string;
  updatedAt: number;
}

/** The owner's arrival days for one supply source to one store, over the learned ones (reorder.ts). */
export interface InventoryArrivalDaysTable {
  storeId: string;
  /** `ReorderSourceKind`. */
  sourceKind: string;
  /** The supplier's or the sending store's id. */
  sourceId: string;
  tenantId: string;
  days: number;
  updatedBy: string;
  updatedAt: number;
}

/** A store's "Pesan tiap": how many days one order should last. Without a row, the default. */
export interface InventoryOrderEveryTable {
  storeId: string;
  tenantId: string;
  days: number;
  updatedBy: string;
  updatedAt: number;
}

/** Where one part is restocked from in one store, pinned by the owner over the last source. */
export interface InventoryReorderSourcesTable {
  storeId: string;
  itemId: string;
  tenantId: string;
  /** `ReorderSourceKind`. */
  sourceKind: string;
  sourceId: string;
  updatedBy: string;
  updatedAt: number;
}

/** A Gudang's harga kirim markup on one category, whole percent (transfers/shipping-price.ts). */
export interface InventoryMarkupsTable {
  storeId: string;
  categoryId: string;
  tenantId: string;
  percent: number;
  updatedBy: string;
  updatedAt: number;
}

/**
 * Every markup a Gudang set or took off a category, keyed by the op, with the time it took effect:
 * a Kiriman is priced at the markup in force when it was sent (`markupsAt`).
 */
export interface InventoryMarkupHistoryTable {
  id: string;
  tenantId: string;
  storeId: string;
  categoryId: string;
  /** Null: the markup was taken off. */
  percent: number | null;
  setBy: string;
  setAt: number;
}

/** An owner's harga kirim for one part on one Kiriman, kept at the sending Gudang (`storeId`). */
export interface InventoryTransferPricesTable {
  transferId: string;
  itemId: string;
  tenantId: string;
  storeId: string;
  unitPrice: number;
  updatedBy: string;
  updatedAt: number;
}

/** How a Kiriman travels, as its sender last noted it: one row per Kiriman. */
export interface InventoryTransferTrackingTable {
  transferId: string;
  tenantId: string;
  carrier: string | null;
  resi: string | null;
  boxes: number | null;
  /** The store day it should arrive by (its first ms, store time). */
  expectedOn: number | null;
  updatedBy: string;
  updatedAt: number;
}

/** A store's ask for parts from a Gudang or another store (transfers/requests.ts). */
export interface InventoryStockRequestsTable {
  id: string;
  tenantId: string;
  /** The store that asked. */
  storeId: string;
  /** The store asked. */
  fromStoreId: string;
  /** JSON `[{ itemId, qty }]`, in the order asked. */
  linesJson: string;
  note: string | null;
  createdBy: string;
  createdAt: number;
  /** `sent`, `declined` or `withdrawn`; null while it waits. */
  closedAs: string | null;
  closedBy: string | null;
  closedAt: number | null;
  /** Why it was declined. */
  closeReason: string | null;
  /** The Kiriman that answered it. */
  transferId: string | null;
}

export interface InventoryDatabase {
  inventoryOpnames: InventoryOpnamesTable;
  inventoryOpnameRecounts: InventoryOpnameRecountsTable;
  inventoryOpnameSheets: InventoryOpnameSheetsTable;
  inventoryOpnameCounts: InventoryOpnameCountsTable;
  inventoryOpnameSheetPhotos: InventoryOpnameSheetPhotosTable;
  inventoryMinimums: InventoryMinimumsTable;
  inventoryArrivalDays: InventoryArrivalDaysTable;
  inventoryOrderEvery: InventoryOrderEveryTable;
  inventoryReorderSources: InventoryReorderSourcesTable;
  inventoryMarkups: InventoryMarkupsTable;
  inventoryMarkupHistory: InventoryMarkupHistoryTable;
  inventoryTransferPrices: InventoryTransferPricesTable;
  inventoryTransferTracking: InventoryTransferTrackingTable;
  inventoryStockRequests: InventoryStockRequestsTable;
  inventoryTransfers: InventoryTransfersTable;
  inventoryTransferLines: InventoryTransferLinesTable;
  inventoryTransferArrivals: InventoryTransferArrivalsTable;
  inventoryTransferArrivalLines: InventoryTransferArrivalLinesTable;
  inventoryTransferSettlements: InventoryTransferSettlementsTable;
  inventoryTransferSettlementLines: InventoryTransferSettlementLinesTable;
  inventoryTransferDamages: InventoryTransferDamagesTable;
  inventoryTransferDamageLines: InventoryTransferDamageLinesTable;
  inventoryItemCategories: InventoryItemCategoriesTable;
  inventoryCategories: InventoryCategoriesTable;
  inventoryCosts: InventoryCostsTable;
  inventoryItemFacets: InventoryItemFacetsTable;
  inventoryItems: InventoryItemsTable;
  inventoryMovements: InventoryMovementsTable;
  inventoryItemFits: InventoryItemFitsTable;
  inventoryConsignmentTerms: InventoryConsignmentTermsTable;
  inventoryMovementOwners: InventoryMovementOwnersTable;
}
