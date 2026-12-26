// The dialect-neutral shape the `purchasing` appliers and queries are typed against, as inventory's
// schema.ts: no boolean columns (0/1 integers), times are ms epoch integers, quantities integers.
// Column order is the DDL order in both migrations and the manifest.

export interface PurchasingSuppliersTable {
  id: string;
  tenantId: string;
  name: string;
  /** Where its orders are sent on WhatsApp, as typed. */
  phone: string | null;
  note: string | null;
  /** 1 once taken off the list. Its orders stay. */
  archived: number;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  /** "Garansi supplier": days it answers for what it delivers; null when it gives none. */
  warrantyDays: number | null;
}

export interface PurchasingOrdersTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `PO-K7Q-0001`: minted by the device that drafted it, as servisan numbers are. */
  orderNumber: string;
  supplierId: string;
  /** `OrderStatus`. */
  status: string;
  note: string | null;
  createdBy: string;
  createdAt: number;
  orderedBy: string | null;
  orderedAt: number | null;
  cancelledBy: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  updatedAt: number;
}

/** One part on an order: child rows of the order, rewritten while it is a draft. */
export interface PurchasingOrderLinesTable {
  orderId: string;
  position: number;
  tenantId: string;
  itemId: string;
  /** The part's name when it was ordered, as the supplier was told. */
  itemName: string;
  /** Always pieces. */
  qty: number;
  /** The pack it was ordered in, a whole number of them; null when ordered by the piece. */
  packName: string | null;
  packSize: number | null;
}

export interface PurchasingReceiptsTable {
  id: string;
  tenantId: string;
  storeId: string;
  orderId: string;
  note: string | null;
  userId: string;
  at: number;
  /** Set when an owner voided it: its parts left stock again (`inventory.receipt_reversed`). */
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** One part a receipt brought in: child rows of the receipt. */
export interface PurchasingReceiptLinesTable {
  receiptId: string;
  position: number;
  tenantId: string;
  orderId: string;
  itemId: string;
  qty: number;
}

/**
 * A supplier's bill for one nota, in one store: its own record, entered before the parts come
 * (paid ahead, or the nota came first) or after. It is compared with its order's deliveries when
 * read, never blocked by them. Its total is its lines plus its `charges`.
 */
export interface PurchasingBillsTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `TG-K7Q-0001`: minted by the device that recorded it, as order numbers are. */
  billNumber: string;
  supplierId: string;
  /** The order it bills, when there is one. */
  orderId: string | null;
  /** The supplier's own number for the nota, as printed. */
  supplierRef: string | null;
  /** The nota's date, as ms epoch at the start of that day on the device. */
  billedOn: number;
  /** When it must be paid by ("tempo"), or null for no set date. */
  dueOn: number | null;
  /**
   * Everything the nota adds to its parts, whole rupiah: its ongkir and other charges less its
   * discount, so below 0 when the discount is the larger (bills/applier.ts `billAdds`).
   */
  charges: number;
  /** The discount taken off the whole nota, already inside `charges`; kept to show it apart. */
  discount: number;
  note: string | null;
  /** `BillStatus`. */
  status: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** One part on a bill: child rows of the bill, rewritten when it is edited. */
export interface PurchasingBillLinesTable {
  billId: string;
  position: number;
  tenantId: string;
  itemId: string;
  /** The part's name as the bill was entered. */
  itemName: string;
  /** In packs of `packSize` pieces; 1 = pieces. */
  qty: number;
  /** Whole rupiah for one of `qty`: a piece, or a pack. */
  unitPrice: number;
  /** The pack the line was written in, as it was named then; null for pieces. */
  packName: string | null;
  /** Pieces in each of `qty`: 1 for pieces. */
  packSize: number;
}

/**
 * A payment to a supplier, in one store. It names the bill it pays, or none when paid ahead; what
 * each bill still owes is read from these (bills/balances.ts), so nothing on a bill is rewritten.
 */
export interface PurchasingPaymentsTable {
  id: string;
  tenantId: string;
  storeId: string;
  supplierId: string;
  /** The bill it pays, or null for money paid ahead (the supplier's credit). */
  billId: string | null;
  /** Whole rupiah. */
  amount: number;
  /** `cash`, `account:<id>` or `owner` (constants.ts `OWNER_FUNDS`). */
  source: string;
  /** A bank transfer's reference, as typed. */
  reference: string | null;
  note: string | null;
  /** 1 when paid through "Bayar titip jual": it pays Titip jual and no bill. */
  consignment: number;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** Parts sent back to a supplier from one store. They left stock when it was recorded. */
export interface PurchasingReturnsTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `RT-K7Q-0001`: the recording device's code and its own counter. */
  returnNumber: string;
  supplierId: string;
  /** The order the parts came on, when the owner names it. */
  orderId: string | null;
  reason: string;
  sentBy: string;
  sentAt: number;
}

/** One part on a return, each part once, with the place it left from. */
export interface PurchasingReturnLinesTable {
  returnId: string;
  tenantId: string;
  itemId: string;
  /** The part's name as the return was recorded. */
  itemName: string;
  qty: number;
  /** `stock` or `rusak` (inventory's `StockPlace`). */
  place: string;
}

/** What came of some of a return's parts. Its parts came in, or not, with it. */
export interface PurchasingReturnSettlementsTable {
  id: string;
  tenantId: string;
  storeId: string;
  returnId: string;
  /** `replaced`, `refused` or `credited` (constants.ts `RETURN_OUTCOMES`). */
  outcome: string;
  note: string | null;
  userId: string;
  at: number;
}

export interface PurchasingReturnSettlementLinesTable {
  settlementId: string;
  tenantId: string;
  itemId: string;
  qty: number;
}

/**
 * An answer (Diganti, Ditolak) an owner undid (`purchasing.return_answer_voided`). Its row leaves
 * `purchasing_return_settlements`, so whatever reads the standing answers never counts it, and its
 * parts stay in `purchasing_return_settlement_lines` under the same id.
 */
export interface PurchasingReturnUndoneTable {
  id: string;
  tenantId: string;
  storeId: string;
  returnId: string;
  outcome: string;
  note: string | null;
  settledBy: string;
  settledAt: number;
  undoneBy: string;
  undoneAt: number;
  reason: string;
}

/**
 * A supplier's credit note, in one store: money off what the store owes that supplier, against a
 * bill or as credit. For returned parts it shares its id with the return's settlement.
 */
export interface PurchasingCreditsTable {
  id: string;
  tenantId: string;
  storeId: string;
  supplierId: string;
  /** The bill it lowers, or null to hold as the supplier's credit. */
  billId: string | null;
  /** The return it is for, or null for a credit note on its own. */
  returnId: string | null;
  /** Whole rupiah. */
  amount: number;
  /** The supplier's credit note number, as typed. */
  reference: string | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
  /** When an owner voided it (`purchasing.supplier_credit_voided`); null while it stands. */
  voidedAt: number | null;
  voidedBy: string | null;
  voidReason: string | null;
}

/** Money a supplier gave back out of the store's credit with them. */
export interface PurchasingRefundsTable {
  id: string;
  tenantId: string;
  storeId: string;
  supplierId: string;
  /** Whole rupiah. */
  amount: number;
  /** Where it came in: `cash`, a drawer or a bank account (`account:<uuid>`). */
  account: string;
  reference: string | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
}

/**
 * A photo of the supplier's nota for an order, taken while receiving it: kept as evidence of what
 * arrived and what it cost, and what AI reads the order's lines from (docs/ai.md).
 */
export interface PurchasingNotaPhotosTable {
  mediaId: string;
  tenantId: string;
  storeId: string;
  orderId: string;
  mediaSha256: string;
  mediaMime: string;
  capturedAt: number;
  addedBy: string;
  addedAt: number;
}

/** A supplier's own words for a part, as its notas write it, kept when a person received by them. */
export interface PurchasingSupplierWordsTable {
  supplierId: string;
  /** The nota's line, folded by `notaWord`. */
  word: string;
  tenantId: string;
  itemId: string;
  keptBy: string;
  keptAt: number;
}

/** Money one store paid a Gudang for parts it sent at harga kirim. Synced to the Gudang too. */
export interface PurchasingGudangPaymentsTable {
  id: string;
  tenantId: string;
  /** The store that paid. */
  storeId: string;
  gudangId: string;
  /** Whole rupiah. */
  amount: number;
  /** `cash`, `account:<id>` or `owner`, as a supplier payment's. */
  source: string;
  reference: string | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** A part's own supplier warranty days, tenant-wide; they win over its supplier's. */
export interface PurchasingItemWarrantiesTable {
  itemId: string;
  tenantId: string;
  /** Null once put back to the supplier's days. */
  days: number | null;
  updatedBy: string;
  updatedAt: number;
}

/** How a return travels to its supplier, as last noted. */
export interface PurchasingReturnTrackingTable {
  returnId: string;
  tenantId: string;
  storeId: string;
  courier: string | null;
  resi: string | null;
  /** The resi's photo, as a `MediaRef` in JSON; null when none was taken. */
  photoJson: string | null;
  updatedBy: string;
  updatedAt: number;
}

/** A return's shipping cost paid from a drawer. Its id is the Kas record's (a store cost). */
export interface PurchasingReturnShippingTable {
  id: string;
  tenantId: string;
  storeId: string;
  returnId: string;
  /** Whole rupiah. */
  amount: number;
  /** The drawer it was paid from (`cash` or `account:<id>`). */
  drawer: string;
  paidBy: string;
  paidAt: number;
}

/** One Titip jual visit: a supplier leaving pieces at the store, or taking unsold ones back. */
export interface PurchasingConsignmentMovesTable {
  id: string;
  tenantId: string;
  storeId: string;
  supplierId: string;
  /** `in`: left at the store. `out`: taken back by the supplier. */
  direction: string;
  /** How it reads in an item's stock history: the supplier's name then. */
  label: string;
  note: string | null;
  userId: string;
  at: number;
}

export interface PurchasingConsignmentMoveLinesTable {
  moveId: string;
  position: number;
  tenantId: string;
  itemId: string;
  qty: number;
  /** Where the pieces went to or left from: `stock`, or `rusak` for damaged ones taken back. */
  place: string;
}

export interface PurchasingDatabase {
  purchasingConsignmentMoves: PurchasingConsignmentMovesTable;
  purchasingConsignmentMoveLines: PurchasingConsignmentMoveLinesTable;
  purchasingSuppliers: PurchasingSuppliersTable;
  purchasingOrders: PurchasingOrdersTable;
  purchasingOrderLines: PurchasingOrderLinesTable;
  purchasingReceipts: PurchasingReceiptsTable;
  purchasingReceiptLines: PurchasingReceiptLinesTable;
  purchasingBills: PurchasingBillsTable;
  purchasingBillLines: PurchasingBillLinesTable;
  purchasingPayments: PurchasingPaymentsTable;
  purchasingReturns: PurchasingReturnsTable;
  purchasingReturnLines: PurchasingReturnLinesTable;
  purchasingReturnSettlements: PurchasingReturnSettlementsTable;
  purchasingReturnSettlementLines: PurchasingReturnSettlementLinesTable;
  purchasingReturnUndone: PurchasingReturnUndoneTable;
  purchasingCredits: PurchasingCreditsTable;
  purchasingRefunds: PurchasingRefundsTable;
  purchasingNotaPhotos: PurchasingNotaPhotosTable;
  purchasingSupplierWords: PurchasingSupplierWordsTable;
  purchasingGudangPayments: PurchasingGudangPaymentsTable;
  purchasingItemWarranties: PurchasingItemWarrantiesTable;
  purchasingReturnTracking: PurchasingReturnTrackingTable;
  purchasingReturnShipping: PurchasingReturnShippingTable;
}
