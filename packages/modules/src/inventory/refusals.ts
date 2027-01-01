import { defineRefusals } from '@bolusi/core';

/** Every reason a stock change is refused, each with copy at `inventory.refusal.<reason>`. */
export const INVENTORY_REFUSALS = defineRefusals('inventory', [
  'alreadyRecorded',
  'storeClosed',
  'categoryInvalid',
  'categoryNotFound',
  // Products with options (rules.ts requireSoundOption).
  'optionInvalid',
  'optionTaken',
  // Moving a product to a category that could not tell its options apart (item-bulk.tsx).
  'optionsNeedField',
  // Its stocked field told options apart (rules.ts categoryEditedRule).
  'categoryHasOptions',
  'itemNotFound',
  'itemArchived',
  // Jasa (rules.ts requireStocked, requireSoundService): sold with no stock, fixed once made.
  'serviceNoStock',
  'serviceKindFixed',
  'servicePart',
  // The shop's barcode (barcode-assign.ts): only the one worked out from the part's id, on a part with none.
  'barcodeNotShops',
  'hasBarcode',
  'moreThanTaken',
  'wrongUse',
  // Taken for work by someone else (shop-work.ts).
  'takenByOther',
  'wrongSource',
  // Out of a dead phone, only a sparepart listed for that phone (rules.ts stockReceivedRule).
  'partNotForPhone',
  // Buy prices (rules.ts stockCostedRule).
  'notReceived',
  'costNotYours',
  'costNotPieces',
  'costAtAverage',
  'costFromSender',
  // Modal awal (rules.ts openingCostSetRule).
  'notCounted',
  'openingCostTaken',
  // Voiding a delivery or arrival (rules.ts requireReversible, receiptReversedRule, requireReversed).
  'stockMovedOn',
  'notReversed',
  'alreadyVoided',
  // A delivery, Kiriman arrival or cancel standing without its stock (rules.ts requireInStock).
  'notInStock',
  // Rusak (rules.ts requireHeld, itemPutBackRule).
  'rusakNeedsProof',
  'moreThanInRusak',
  'moreThanInStock',
  // Changing why a move into Rusak broke (rules.ts rusakCauseChangedRule).
  'notIntoRusak',
  // Correcting Modal awal (rules.ts openingCostSetRule).
  'openingCostSentOn',
  // Transfers between stores (transfers/rules.ts).
  'transferNotFound',
  'transferMismatch',
  'transferCancelled',
  'sameStore',
  'replacedStands',
  // Smart reordering (reorder-settings.ts): a store's own "Pesan tiap".
  'wrongStore',
  'notOnTransfer',
  'moreThanSent',
  // Broken pieces of a Kiriman (transfers/damage.ts), and broken parts sent back (transfers/rules.ts).
  'damageDecided',
  'damageByOwner',
  'rusakToGudang',
  'nothingToCancel',
  'nothingToSettle',
  // Kiriman tracking (transfers/tracking.ts).
  'arrivalBeforeSent',
  // Permintaan barang (transfers/requests.ts).
  'requestNotFound',
  'requestClosed',
  'requestClosedSent',
  'requestMismatch',
  // Harga kirim (transfers/shipping-price.ts).
  'priceAfterArrival',
  'reasonRequired',
  'numberNotThisDevice',
  'numberUsed',
  // Stock opname (opname/rules.ts).
  'opnameNotFound',
  'opnameAlreadyOpen',
  'opnameClosed',
  'opnameNotCounting',
  'opnameNotSubmitted',
  'notInOpname',
  'sheetNotFound',
  'countedAtWrong',
  'recountPending',
  'sheetChanged',
  'recountMismatch',
  'adjustmentMismatch',
  // Titip jual (consignment.ts, rules.ts requireOwnership).
  'consignmentHeld',
  'consignmentMismatch',
  'consignedItem',
  'notConsigned',
  'notConsignedHere',
  'consignmentBackdated',
  'ownerNotYours',
] as const);
