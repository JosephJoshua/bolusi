/**
 * An `InventoryRuntime` over in-memory demo items for the browser preview, built by the repair demo
 * so a part taken on a demo servisan comes off the same shelf the list shows. Mirrors the real
 * rules (rules.ts, commands.ts and repair/part-use.ts) closely enough that a reviewer sees the same
 * names, filters and refusals.
 */
import type { RoomOf } from '../approvals/copy.js';
import { RETURN_STOCK_SOURCE, type StockOutcome } from '../purchasing/constants.js';
import type { z } from 'zod';

import { DEMO_SERVICE_CATEGORY } from './demo-services.js';
import { DomainError, FuzzyIndex, type SearchDocument } from '@bolusi/core';
import { StoreKindSchema, type MediaRef, type StoreKind } from '@bolusi/schemas';

import {
  categoryProblem,
  cleanTags,
  cleanValues,
  formatItemName,
  optionName,
  productJoiner,
  losesStockedField,
  stockedField,
  valueKey,
  type CategoryField,
  type FieldValues,
} from './categories.js';
import {
  INTO_RUSAK_KINDS,
  INVENTORY_PERMISSION,
  placeQty,
  shippingPrice,
  TAG_FACET,
  type MovementKind,
  type RusakCause,
  type StockPlace,
  SHOP_WORK_LABEL,
  SHOP_WORK_USE_KIND,
} from './constants.js';
import { mayPutBackWork, shopWorkUse } from './shop-work.js';
import { fitsPhone } from '../shared/model-key.js';
import { fitsLine } from './applier.js';
import { costFar, type OddCostRow } from './odd-cost.js';
import {
  byTime,
  costOnUse,
  foldCost,
  openingCount,
  openingPriced,
  OWN_ITEM,
  type ConsignmentTerm,
} from './cost.js';
import type { ConsignorRow } from './consignment.js';
import {
  causeOf as queryCauseOf,
  COST_RECEIPTS_SHOWN,
  type CategoryRow,
  type FacetValueRow,
  type ItemCostRow,
  type UseCostRow,
  type ItemDetailRow,
  type ItemFitRow,
  type ItemRow,
  type MovementRow,
  type ReorderRow,
  type SlowItem,
  type SupplierFaultStock,
  type TakenFieldValueRow,
  type UsedPartRow,
} from './queries.js';
import {
  DAY_MS,
  DEFAULT_ORDER_EVERY_DAYS,
  REORDER_USE_DAYS,
  arrivalDays,
  reorder,
  partSpeed,
} from './reorder.js';
import { gudangsOf, latest, pastSupplies } from './reorder-plan.js';
import {
  sourceKey,
  usualSupply,
  type ReorderPlace,
  type ReorderSource,
  type ReorderSupply,
} from './reorder-supplies.js';
import { SLOW_DAYS } from './slow-items.js';
import type { InventoryRuntime, LabelPrinter, PickedFile } from './runtime.js';
import type { WaitingBooking } from '../repair/booking-part.js';
import { shopBarcode } from './barcode-label.js';
import { pricesOfAdded, sameValues, type ChargedPrice, type importItemsInput } from './commands.js';
import { MAX_PART_NAME } from './operations.js';
import { changesHands, ownershipRefusal } from './ownership-machine.js';
import { checkOption, INVENTORY_REFUSALS, requireRusakProof } from './rules.js';
import { itemDocument } from './search.js';
import { demoOpnames, demoSheetPicture } from './opname/demo.js';
import type { StockElsewhereOutcome } from './elsewhere.js';
import type { CountSheetReadOutcome } from './opname/sheet-scan.js';
import { DEMO_OTHER_STORES, DEMO_STORE_ID, demoTransfers } from './transfers/demo.js';
import type { DemoImportedPrice } from '../sales/demo.js';
import { demoClock, type DemoClock } from '../shared/demo-clock.js';
import { demoSynonyms } from '../shared/demo-search-words.js';
import { DEMO_OLSERA_FILE, demoOlseraWorkbook } from './demo-olsera.js';
import type { ItemPack } from './item-pack.js';
import type { PartUseCheck } from './part-use.js';

const I = INVENTORY_PERMISSION;

export interface DemoInventoryActor {
  readonly userId: string;
  readonly name: string;
  readonly permissions: readonly string[];
}

export interface DemoInventoryOptions {
  readonly now: number;
  /** The made-up store's clock, when other modules' demos share it. */
  readonly clock?: DemoClock | undefined;
  /** Where labels print; the counter PC's label roll when left out. */
  readonly labelPrinter?: LabelPrinter | undefined;
  /** Up to what the acting person may; null for no limit, 0 for not at all. */
  readonly limitOf: (permission: string) => number | null;
  readonly roomOf: RoomOf;
  /** The file the preview "picks" for the sheet of debts from before Bolusi. */
  readonly openingSheet?: (() => PickedFile) | undefined;
  /** The bank statement the preview's picker reads for Cek catatan bank. */
  readonly statementFile?: (() => Promise<PickedFile>) | undefined;
  /** Who is acting now (the preview can switch user). */
  readonly actor: () => DemoInventoryActor;
  /** The demo's say over a use, as repair's rule: throws when parts may not move; else its label. */
  readonly checkUse: (
    useId: string,
    actor: DemoInventoryActor,
    action: PartUseCheck['action'],
  ) => string;
  /** The demo's say over a dead phone, as repair's rule: throws unless the shop may keep it. */
  readonly donorPhone: (ticketId: string) => {
    readonly label: string;
    readonly brand: string;
    readonly model: string;
  };
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
  /** Takes the sell prices an import names, as the sales module keeps them. */
  readonly takePrices?: ((prices: readonly DemoImportedPrice[]) => void) | undefined;
  /** Jual's side of a price: what a product charges, and whether Umum has one. */
  readonly productPrices?:
    ((productId: string, own: boolean) => readonly ChargedPrice[]) | undefined;
  readonly priced?: ((itemId: string) => boolean) | undefined;
  /** The demo phone catalog, as the intake searches it. */
  readonly searchModels?: InventoryRuntime['searchModels'];
  /** The preview's camera: a photo taken is read as the open opname's filled sheet. */
  readonly capturePhoto?: InventoryRuntime['capturePhoto'];
  /** The stand-in picture for any photo but an opname's filled sheet. */
  readonly photoUri?: (mediaId: string) => string;
  /** The demo's servisan waiting for a part, and its bookings that need one (`waitedItems`). */
  readonly waited?: () => {
    readonly tickets: readonly {
      readonly ticketId: string;
      readonly ticketNumber: string;
      readonly itemId: string;
    }[];
    readonly bookings: readonly WaitingBooking[];
  };
}

const DEMO_SCANNED_CODE = '6941059648208';

/** The preview's printers: a label printer and the slip printer; a print always goes out. */
function demoLabelPrinter(): LabelPrinter {
  let chosen: string | null = null;
  return {
    kind: 'roll',
    list: () =>
      Promise.resolve([
        { name: 'Xprinter XP-365B', label: 'Xprinter XP-365B' },
        { name: 'EPSON LX-310', label: 'EPSON LX-310' },
      ]),
    chosen: () => Promise.resolve(chosen),
    choose: (name) => {
      chosen = name;
      return Promise.resolve();
    },
    print: () => Promise.resolve({ ok: true }),
  };
}

/** Parts nobody has given a sell price yet: Barang lists them under Belum ada harga. */
const DEMO_UNPRICED: ReadonlySet<string> = new Set([
  'Kaca kamera belakang iPhone XR',
  'Speaker buzzer Samsung A-series',
]);

/** The preview's store: a Gudang when the page is opened with `?store=warehouse`. */
export function demoStoreKind(): StoreKind {
  const asked = StoreKindSchema.safeParse(
    new URLSearchParams(
      (globalThis as { location?: { search?: string } }).location?.search ?? '',
    ).get('store'),
  );
  return asked.success ? asked.data : 'store';
}

interface DemoItem {
  id: string;
  name: string;
  nameAuto: boolean;
  code: string | null;
  barcode: string | null;
  categoryId: string | null;
  values: FieldValues;
  tags: string[];
  models: ItemFitRow[];
  archived: boolean;
  /** Absent for one the shop has had from the start. */
  createdAt?: number;
  /** The product it is an option of, or null. */
  productId: string | null;
  /** How the supplier sells it; absent or null when bought by the piece. */
  pack?: ItemPack | null;
  /** The supplier whose Titip jual it is; absent or null for the store's own. */
  consignedBy?: string | null;
}

/** "Samsung Galaxy A14; Samsung Galaxy A14 5G": brand, then model, models apart by ";". */
function phones(spec: string): ItemFitRow[] {
  if (spec === '') return [];
  return spec.split(';').map((one) => {
    const [brand = '', ...model] = one.trim().split(' ');
    return { brand, model: model.join(' ') };
  });
}

const field = (
  id: string,
  label: string,
  kind: CategoryField['kind'],
  options: string[] = [],
  stocked?: boolean,
): CategoryField => ({ id, label, kind, options, ...(stocked === true ? { stocked } : {}) });

/** A franchise's categories: spareparts with the fields their names are built from, goods, and Jasa. */
const CATEGORIES: readonly Omit<CategoryRow, 'archived'>[] = [
  {
    id: 'cat-lcd',
    name: 'LCD',
    isPart: true,
    service: false,
    fields: [
      field('hp', 'HP', 'phones'),
      field('q', 'Kualitas', 'one', ['Original', 'OEM', 'KW']),
      field('x', 'Tambahan', 'many', ['+ frame', '+ touchscreen', '+ backdoor']),
    ],
    nameFormat: 'LCD {HP} {Kualitas} {Tambahan}',
  },
  {
    id: 'cat-bat',
    name: 'Baterai',
    isPart: true,
    service: false,
    fields: [
      field('hp', 'HP', 'phones'),
      field('q', 'Kualitas', 'one', ['Original', 'Double power']),
    ],
    nameFormat: 'Baterai {HP} {Kualitas}',
  },
  {
    id: 'cat-con',
    name: 'Konektor cas',
    isPart: true,
    service: false,
    fields: [
      field('hp', 'HP', 'phones'),
      field('t', 'Jenis', 'one', ['Type-C', 'Micro USB', 'Lightning']),
    ],
    nameFormat: 'Konektor cas {Jenis} {HP}',
  },
  {
    id: 'cat-tg',
    name: 'Tempered glass',
    isPart: false,
    service: false,
    fields: [
      field('hp', 'HP', 'phones'),
      field('t', 'Jenis', 'one', ['9D', 'Privacy', 'Anti-glare']),
    ],
    nameFormat: 'Tempered glass {Jenis} {HP}',
  },
  {
    id: 'cat-chg',
    name: 'Charger',
    isPart: false,
    service: false,
    fields: [
      field('m', 'Merek', 'one', ['Samsung', 'Xiaomi', 'Oppo', 'Robot']),
      field('w', 'Watt', 'one', ['10W', '18W', '33W', '65W']),
      field('k', 'Kabel', 'one', ['Type-C', 'Micro USB', 'Lightning']),
    ],
    nameFormat: 'Charger {Merek} {Watt} {Kabel}',
  },
  {
    id: 'cat-case',
    name: 'Softcase',
    isPart: false,
    service: false,
    fields: [
      field('hp', 'HP', 'phones'),
      field('w', 'Warna', 'one', ['Hitam', 'Biru', 'Merah', 'Bening'], true),
    ],
    nameFormat: 'Softcase {HP} {Warna}',
  },
  {
    id: DEMO_SERVICE_CATEGORY,
    name: 'Jasa',
    isPart: false,
    service: true,
    fields: [],
    nameFormat: 'Jasa',
  },
];

interface Seed {
  /** A fixed id, for a part other demo records name. */
  readonly id?: string;
  readonly category: string | null;
  readonly values?: Record<string, string[]>;
  readonly phones?: string;
  /** A typed name; without it the category's format names the item. */
  readonly name?: string;
  readonly code?: string;
  readonly barcode?: string;
  readonly tags?: string[];
  readonly stock: number;
  /** The product it is an option of. */
  readonly productId?: string;
  readonly pack?: ItemPack;
  /** It keeps coming back faulty: flagged in Perlu dicek, and said when it is ordered. */
  readonly oftenFaulty?: true;
  /** A supplier's Titip jual: left `days` ago, `sold` of them gone since. */
  readonly consigned?: {
    readonly supplierId: string;
    readonly payout: number;
    readonly sold: number;
    readonly rusak?: number;
  };
}

/** The supplier whose goods the demo keeps as Titip jual (purchasing's demo names it). */
export const DEMO_CONSIGNOR = 'sup-4';

/** What a counted piece cost when the demo shelf was first counted, by category. */
const OPENING_COST: Readonly<Record<string, number>> = {
  'cat-lcd': 120_000,
  'cat-bat': 65_000,
  'cat-con': 8_000,
  'cat-chg': 85_000,
};

/** A store's shelf: screens, batteries, small parts and goods, a couple below zero to sort out. */
/** The part a demo servisan waits for: out of stock, on no order yet. */
export const DEMO_WAITED_PART = 'item-demo-ic-power';
/** The part a demo booking needs, which this store does not have; Toko Jayapura restocks it. */
export const DEMO_BOOKED_PART = 'item-demo-battery';

/** The battery the lesson "Tunggu sparepart" waits for: none here, and never delivered or ordered. */
export const DEMO_LESSON_PART = 'item-demo-baterai-a57';

const SEED: readonly Seed[] = [
  {
    category: 'cat-lcd',
    phones: 'Samsung Galaxy A14; Samsung Galaxy A14 5G',
    values: { q: ['Original'], x: ['+ frame'] },
    code: 'LCD-A14',
    tags: ['Laris'],
    stock: 3,
  },
  {
    category: 'cat-lcd',
    phones: 'Samsung Galaxy A14',
    values: { q: ['KW'] },
    stock: 4,
    oftenFaulty: true,
  },
  {
    category: 'cat-lcd',
    phones: 'Xiaomi Redmi Note 10; Xiaomi Redmi Note 10S',
    values: { q: ['OEM'], x: ['+ frame'] },
    code: 'LCD-RN10',
    stock: 3,
  },
  { category: 'cat-lcd', phones: 'Apple iPhone 11', values: { q: ['OEM'] }, stock: 1 },
  { category: 'cat-lcd', phones: 'Oppo A16; Oppo A16s', values: { q: ['KW'] }, stock: 0 },
  {
    category: 'cat-lcd',
    phones: 'Oppo A57; Oppo A57s',
    values: { q: ['Original'], x: ['+ frame'] },
    tags: ['Laris'],
    stock: 2,
  },
  {
    category: 'cat-lcd',
    phones: 'vivo Y20; vivo Y20s; vivo Y12s',
    values: { q: ['OEM'], x: ['+ touchscreen'] },
    stock: 4,
  },
  {
    category: 'cat-bat',
    phones: 'Samsung Galaxy A10s; Samsung Galaxy A20s',
    values: { q: ['Original'] },
    code: 'BAT-A10S',
    stock: 6,
  },
  { category: 'cat-bat', phones: 'Apple iPhone 11', values: { q: ['Double power'] }, stock: -1 },
  {
    category: 'cat-bat',
    phones: 'Xiaomi Redmi 9; Xiaomi Redmi Note 9',
    values: { q: ['Original'] },
    code: 'BN54',
    barcode: '6941059648208',
    stock: 5,
  },
  { category: 'cat-con', phones: 'Oppo A57; Oppo A77', values: { t: ['Type-C'] }, stock: 5 },
  {
    category: 'cat-con',
    name: 'Konektor cas Type-C universal',
    values: { t: ['Type-C'] },
    tags: ['Laris'],
    stock: 24,
  },
  {
    category: 'cat-con',
    name: 'Konektor cas micro USB universal',
    values: { t: ['Micro USB'] },
    stock: 15,
  },
  {
    category: null,
    name: 'Flexible on/off Oppo A5s',
    phones: 'Oppo A5s; Oppo A7; Oppo A12',
    stock: 2,
  },
  {
    category: null,
    name: 'Speaker buzzer Samsung A-series',
    phones: 'Samsung Galaxy A10; Samsung Galaxy A20',
    stock: 7,
  },
  { category: null, name: 'Kaca kamera belakang iPhone XR', phones: 'Apple iPhone XR', stock: 3 },
  { category: null, name: 'Lem B7000 15 ml', stock: -2 },
  { category: null, name: 'Backdoor Redmi Note 8', phones: 'Xiaomi Redmi Note 8', stock: 1 },
  {
    category: 'cat-tg',
    phones: 'Samsung Galaxy A14',
    values: { t: ['9D'] },
    barcode: '8992222053242',
    tags: ['Laris'],
    stock: 12,
    pack: { name: 'Pak', size: 10 },
  },
  { category: 'cat-tg', phones: 'Apple iPhone 11', values: { t: ['Privacy'] }, stock: 5 },
  {
    category: 'cat-chg',
    values: { m: ['Xiaomi'], w: ['33W'], k: ['Type-C'] },
    barcode: '6934177757420',
    stock: 3,
  },
  { category: 'cat-chg', values: { m: ['Robot'], w: ['10W'], k: ['Micro USB'] }, stock: 8 },
  ...['Hitam', 'Biru', 'Bening'].map((w, i) => ({
    category: 'cat-case',
    phones: 'Apple iPhone 13',
    values: { w: [w] },
    productId: 'prod-case-ip13',
    stock: [6, 2, 0][i]!,
  })),
  ...['Hitam', 'Merah'].map((w, i) => ({
    category: 'cat-case',
    phones: 'Samsung Galaxy A14',
    values: { w: [w] },
    productId: 'prod-case-a14',
    stock: [4, 3][i]!,
  })),
  {
    id: 'item-jasa-pasang-tg',
    category: DEMO_SERVICE_CATEGORY,
    name: 'Pasang tempered glass',
    stock: 0,
  },
  { id: 'item-jasa-ongkir', category: DEMO_SERVICE_CATEGORY, name: 'Ongkir', stock: 0 },
  {
    id: 'item-demo-titip-kabel',
    category: null,
    name: 'Kabel data Vivan Type-C 1 m',
    stock: 20,
    consigned: { supplierId: DEMO_CONSIGNOR, payout: 15_000, sold: 6 },
  },
  {
    id: 'item-demo-titip-earphone',
    category: null,
    name: 'Earphone Robot RE10',
    stock: 10,
    consigned: { supplierId: DEMO_CONSIGNOR, payout: 22_000, sold: 3, rusak: 1 },
  },
  {
    id: 'item-demo-titip-powerbank',
    category: null,
    name: 'Powerbank Robot 10.000 mAh',
    stock: 6,
    consigned: { supplierId: DEMO_CONSIGNOR, payout: 85_000, sold: 0 },
  },
  // A servisan waits for it (repair demo t-3), and none is on the shelf.
  {
    id: DEMO_WAITED_PART,
    category: null,
    name: 'IC power Redmi Note 12',
    phones: 'Xiaomi Redmi Note 12',
    stock: 0,
  },
  {
    id: DEMO_BOOKED_PART,
    category: 'cat-bat',
    phones: 'Xiaomi Redmi Note 12',
    values: { q: ['Original'] },
    code: 'BN5J',
    stock: 0,
  },
  // What the lesson "Tunggu sparepart" waits for.
  {
    id: DEMO_LESSON_PART,
    category: 'cat-bat',
    phones: 'Oppo A57',
    values: { q: ['Original'] },
    stock: 0,
  },
];

/** The demo shelf, and the way a demo receipt from a supplier puts parts on it. */
export type DemoInventoryRuntime = InventoryRuntime & {
  /** Puts parts on the shelf and, with a price, what a piece cost. Returns the movement's id. */
  readonly receiveDemoStock: (
    itemId: string,
    qty: number,
    source: { id: string; label: string },
    unitCost?: number | null,
    more?: { readonly at?: number; readonly id?: string },
  ) => string;
  /** The price a bill gives a delivery: a piece, and all its pieces when no piece price fits. */
  readonly priceDemoStock: (
    movementId: string,
    cost: { readonly unitCost: number; readonly totalCost: number | null },
  ) => void;
  /** A voided delivery's parts back out; refused when the store no longer has them all. */
  readonly reverseDemoStock: (
    itemId: string,
    qty: number,
    source: { id: string; label: string },
  ) => string;
  /** Parts sent to a supplier for a return, or come back from it (a replacement, or refused). */
  /** Takes back what a supplier's answer brought in, refused once some of it moved on. */
  readonly reverseDemoReturn: (
    outcome: StockOutcome,
    lines: readonly {
      readonly itemId: string;
      readonly qty: number;
      readonly place?: 'rusak';
    }[],
    of: { readonly id: string; readonly label: string },
  ) => void;
  /** Whether what a delivery or a supplier's answer brought in can still leave stock again. */
  readonly demoReversible: (
    sourceId: string,
    lines: readonly {
      readonly itemId: string;
      readonly qty: number;
      readonly place?: StockPlace | undefined;
    }[],
  ) => boolean;
  readonly returnDemoStock: (
    direction: 'out' | StockOutcome,
    line: { readonly itemId: string; readonly qty: number; readonly place: StockPlace },
    of: { readonly id: string; readonly label: string },
  ) => void;
  /** Faulty parts already in Rusak when the preview opens, waiting to be claimed. */
  readonly seedDemoRusak: (lot: {
    readonly itemId: string;
    readonly qty: number;
    readonly at: number;
    readonly note: string | null;
    readonly ticket: { readonly id: string; readonly label: string } | null;
  }) => string;
  /** What the parts or goods still out on a servisan or a sale cost, as `costsOfUses` reads it. */
  readonly demoCostOfUse: (useId: string) => number | null;
  /** The parts that went into Rusak as a supplier's fault, as claims are worked out from them. */
  readonly demoSupplierFaults: () => readonly SupplierFaultStock[];
  /** The sale each warranty swap was made on, by its claim. */
  readonly demoSalesOfClaims: ReadonlyMap<string, string>;
  /** What a received movement cost, or null while unpriced. */
  readonly demoCostOf: (movementId: string) => DemoCost | null;
  /** The counts that lowered stock, which the server would flag for the owner. */
  readonly demoLoweredCounts: readonly string[];
  /** Parts put into Rusak by hand, which the server would flag for the owner (Masuk Rusak). */
  readonly demoIntoRusak: readonly string[];
  /** The parts that keep coming back faulty. */
  readonly demoOftenFaulty: readonly string[];
  /** The product an item is an option of, or null: its sell prices follow the product's. */
  readonly demoProductOf: (itemId: string) => string | null;
  /** Pieces sold over the counter out of stock, as the sale's `item_sold` does. */
  readonly sellDemoStock: (
    itemId: string,
    qty: number,
    sale: { id: string; label: string },
  ) => void;
  /** An item's name, for a sale's line. */
  readonly demoItemName: (itemId: string) => string;
  /** The first item whose name starts with `prefix`, with its stock here; null when none does. */
  readonly demoItemNamed: (
    prefix: string,
  ) => { readonly id: string; readonly name: string; readonly onHand: number } | null;
  /** Whether an item is Jasa, sold with no stock. */
  readonly demoIsService: (itemId: string) => boolean;
  /** Titip jual on the demo shelf, for the suppliers' demo (purchasing/demo.tsx). */
  readonly demoConsignment: DemoConsignment;
  /** Whether an item starts with no made-up prices: added during the preview, or never priced. */
  readonly demoIsNew: (itemId: string) => boolean;
  /** Whether this servisan put a part into Rusak. */
  readonly demoIntoRusakFor: (useId: string) => boolean;
  /** Whether a part was ever taken for this servisan. */
  readonly demoTakenFor: (itemId: string, useId: string) => boolean;
  /** The parts added during the preview, still on the list. */
  readonly demoAddedParts: () => readonly (ItemRow & { readonly cost: number | null })[];
  /** An item's category, or a product's, for its warranty; null when it has none. */
  readonly demoCategoryOf: (itemId: string) => string | null;
  /** The categories in use, for Garansi and the price rules. */
  readonly demoCategories: () => readonly {
    readonly id: string;
    readonly name: string;
    readonly service: boolean;
  }[];
  /** A warranty swap: new pieces out of stock, the faulty ones into Rusak, under the claim. */
  readonly swapDemoStock: (
    itemId: string,
    qty: number,
    claim: {
      readonly id: string;
      readonly label: string;
      readonly saleId: string;
      readonly cause: RusakCause | null;
      readonly reason: string;
    },
  ) => void;
  /** Pieces a returned or cancelled sale brings back: to stock, or to Rusak when damaged. */
  readonly takeBackDemoStock: (
    line: {
      readonly itemId: string;
      readonly qty: number;
      readonly damaged: boolean;
      readonly cause: RusakCause | null;
    },
    sale: { readonly id: string; readonly label: string },
    reason: string,
  ) => void;
  /** An item as a sale reads it; null for one the store does not have. */
  readonly demoItem: (itemId: string) => {
    readonly name: string;
    readonly archived: boolean;
    readonly cost: number | null;
    readonly onHand: number;
    readonly pack: ItemPack | null;
  } | null;
  /** The items still on the list, by name. */
  readonly demoListed: () => readonly {
    readonly id: string;
    readonly name: string;
    readonly categoryId: string | null;
  }[];
  /** Every item as the search sees it. */
  readonly demoItemDocuments: () => readonly SearchDocument[];
  /** An item, or a product by its options: archived once none is sold; null when there is none. */
  readonly demoPriced: (id: string) => { readonly archived: boolean } | null;
  readonly demoIsCategory: (categoryId: string) => boolean;
  /** Where Perlu dipesan reads the demo's supplier orders from (purchasing's demo sets it). */
  readonly setDemoReorderSupplies: (
    supplies: () => readonly ReorderSupply[],
    places: () => readonly ReorderPlace[],
  ) => void;
};

/** What a received movement cost, and the last other price it replaced. */
export interface DemoCost {
  readonly unitCost: number;
  /** All its pieces together, when that is no whole price a piece. */
  readonly totalCost: number | null;
  readonly by: string;
  readonly at: number;
  readonly replaced: { readonly unitCost: number; readonly by: string } | null;
}

export interface DemoConsignment {
  /** The supplier whose Titip jual an item is, or null for the business's own goods. */
  readonly ownerOf: (itemId: string) => string | null;
  /** A supplier's Titip jual items with what is on the shelf and the payout a piece now. */
  readonly itemsOf: (supplierId: string) => readonly {
    readonly itemId: string;
    readonly name: string;
    readonly onHand: number;
    readonly rusak: number;
    readonly payout: number;
  }[];
  /** Every piece owed for or no longer owed, as consignment-owed.ts reads them. */
  readonly entries: (supplierId: string) => readonly {
    readonly itemId: string;
    readonly at: number;
    /** Missing at a count, or found by one, rather than sold or used. */
    readonly missing: boolean;
    readonly pieces: number;
    readonly amount: number;
  }[];
  /** Who the suppliers are, said by the suppliers' demo once it is set up. */
  readonly nameSuppliers: (list: () => readonly ConsignorRow[]) => void;
  /** A visit's pieces onto the shelf, or back to the supplier from a place. */
  readonly move: (
    direction: 'in' | 'out',
    line: { readonly itemId: string; readonly qty: number; readonly place: StockPlace },
    visit: { readonly id: string; readonly label: string },
  ) => void;
}

export function demoInventoryRuntime(options: DemoInventoryOptions): DemoInventoryRuntime {
  const { now, actor, checkUse, donorPhone, clock = demoClock(now) } = options;
  let ids = 0;
  const newId = (prefix: string): string => `${prefix}-${String((ids += 1))}`;
  /** The cause a move into Rusak names; the forms always send one. */
  const causeOf = (input: Readonly<Record<string, unknown>>): RusakCause | null =>
    queryCauseOf(typeof input['cause'] === 'string' ? input['cause'] : null);
  const addedItems = new Set<string>();
  /** The Umum prices the running import read, for Jual to keep. */
  const importedPrices: DemoImportedPrice[] = [];
  const categories: CategoryRow[] = CATEGORIES.map((category) => ({
    ...category,
    archived: false,
  }));
  const items: DemoItem[] = [];
  const movements: (MovementRow & { at: number })[] = [];
  /** What each received movement cost, by movement id. */
  const costs = new Map<string, DemoCost>();
  /** As the applier: the latest price stands, and keeps the other one it replaced. */
  const setCost = (movementId: string, unitCost: number, totalCost: number | null = null): void => {
    const before = costs.get(movementId);
    costs.set(movementId, {
      unitCost,
      totalCost,
      by: actor().name,
      at: clock.tick(),
      replaced:
        before === undefined || before.unitCost === unitCost
          ? null
          : { unitCost: before.unitCost, by: before.by },
    });
  };
  const salesOfClaims = new Map<string, string>();
  /** Each item's Titip jual terms, oldest first; none for the store's own. */
  const consignment = new Map<string, ConsignmentTerm[]>();
  let consignors: () => readonly ConsignorRow[] = () => [];
  const termsOf = (itemId: string): readonly ConsignmentTerm[] =>
    consignment.get(itemId) ?? OWN_ITEM;
  /** As `lastCostsOf`: a piece's price at the last priced delivery, before `before` when given. */
  const lastCostOf = (
    itemId: string,
    before?: { readonly at: number; readonly id: string },
  ): number | null => {
    const last = movements
      .filter((m) => m.itemId === itemId && costs.has(m.id) && m.useKind !== 'donor_phone')
      .filter((m) => before === undefined || byTime(m, before) < 0)
      .filter(
        (m) =>
          !movements.some(
            (r) => r.kind === 'reversed' && r.itemId === itemId && r.useId === m.useId,
          ),
      )
      .sort(byTime)
      .at(-1);
    return last === undefined ? null : costs.get(last.id)!.unitCost;
  };
  const costed = (itemId: string) => {
    const own = movements
      .filter((m) => m.itemId === itemId)
      .map((m) => ({
        ...m,
        unitCost: costs.get(m.id)?.unitCost ?? null,
        totalCost: costs.get(m.id)?.totalCost ?? null,
      }));
    return { own, fold: foldCost(own, termsOf(itemId)) };
  };

  const record = (
    itemId: string,
    kind: MovementKind,
    qty: number,
    extra: Partial<MovementRow> = {},
  ): string => {
    const who = actor();
    const id = extra.id ?? newId('mv');
    movements.push({
      id,
      itemId,
      kind,
      qty,
      place: 'stock',
      fromPlace: null,
      counted: null,
      useKind: null,
      useId: null,
      useLabel: null,
      note: null,
      photo: null,
      rusakCause: null,
      userId: who.userId,
      userName: who.name,
      ...extra,
      at: extra.at ?? clock.tick(),
    });
    return id;
  };

  const categoryOf = (categoryId: string | null): CategoryRow | null =>
    categories.find((c) => c.id === categoryId) ?? null;
  const isPart = (item: DemoItem): boolean =>
    item.categoryId === null || categoryOf(item.categoryId)?.isPart === true;

  const oftenFaulty: string[] = [];
  for (const seed of SEED) {
    const id = seed.id ?? newId('item');
    if (seed.oftenFaulty === true) oftenFaulty.push(id);
    const category = categoryOf(seed.category);
    const values = category === null ? {} : cleanValues(category.fields, seed.values ?? {});
    const models = phones(seed.phones ?? '');
    items.push({
      id,
      name: seed.name ?? formatItemName(category!, values, models),
      nameAuto: seed.name === undefined,
      code: seed.code ?? null,
      barcode: seed.barcode ?? null,
      categoryId: seed.category,
      values,
      tags: seed.tags ?? [],
      models,
      archived: false,
      productId: seed.productId ?? null,
      pack: seed.pack ?? null,
      consignedBy: seed.consigned?.supplierId ?? null,
    });
    if (seed.consigned !== undefined) {
      const { supplierId, payout, sold, rusak = 0 } = seed.consigned;
      const left = now - 12 * 86_400_000;
      consignment.set(id, [{ id: newId('term'), at: left - 3_600_000, supplierId, payout }]);
      record(id, 'received', seed.stock, {
        useKind: 'consignment_receipt',
        useId: 'demo-titip-1',
        useLabel: 'Titip jual',
        at: left,
      });
      for (let i = 0; i < sold; i += 1) {
        record(id, 'sold', -1, {
          useKind: 'sale',
          useId: `demo-titip-sale-${String(i)}`,
          useLabel: `PJ-${String(2041 + i)}`,
          at: left + (i + 1) * 86_400_000,
        });
      }
      if (rusak > 0) {
        record(id, 'moved', rusak, { place: 'rusak', fromPlace: 'stock', at: now - 86_400_000 });
      }
    } else if (seed.stock !== 0) {
      const counted = record(id, 'counted', seed.stock, {
        counted: seed.stock,
        at: now - 86_400_000,
      });
      const opening = seed.category === null ? undefined : OPENING_COST[seed.category];
      if (seed.stock > 0 && opening !== undefined) setCost(counted, opening);
    }
  }
  // Before the day's count, some parts came in lately and some long ago, and the rest were
  // only ever counted: the long-ago ones and those sit on the slow view (slow-items.ts). Priced, so
  // no cost is left to fill.
  items.forEach((item, at) => {
    const seed = SEED[at];
    // Titip jual came in on its own visit above.
    if (seed === undefined || seed.stock <= 0 || at === 3 || seed.consigned !== undefined) return;
    if (at % 3 === 2) {
      record(item.id, 'counted', seed.stock, { counted: seed.stock, at: now - 200 * DAY_MS });
      return;
    }
    const received = record(item.id, 'received', seed.stock, {
      at: now - (at % 3 === 0 ? 20 + at : 120 + at * 3) * DAY_MS,
    });
    const opening = seed.category === null ? undefined : OPENING_COST[seed.category];
    if (opening !== undefined) setCost(received, opening);
  });
  // iPhone 11 screens went fast this month, before the day's count: that part now runs low, even with
  // what is ordered and asked for.
  for (let i = 0; i < 13; i += 1) {
    record(items[3]!.id, 'taken', -2, { at: now - (2 + i * 2) * 86_400_000 });
  }
  // The owner's own "Pesan saat sisa", by part, arrival days and sources; the rest use Bolusi's
  // (reorder.ts) over the demo's supplier orders (purchasing's demo) and Kiriman on their way.
  const minimums = new Map<string, number>();
  const arrivalSet = new Map<string, number>();
  const pinnedSources = new Map<string, ReorderSource>();
  // The universal charging port comes from Toko Jayapura: Perlu dipesan asks that store for it.
  const port = items.find((item) => item.name === 'Konektor cas micro USB universal');
  if (port !== undefined) pinnedSources.set(port.id, { kind: 'store', id: 'store-jayapura' });
  pinnedSources.set(DEMO_BOOKED_PART, { kind: 'store', id: 'store-jayapura' });
  let orderEvery = DEFAULT_ORDER_EVERY_DAYS;
  let orderEverySet = false;
  let supplies: () => readonly ReorderSupply[] = () => [];
  let supplierPlaces: () => readonly ReorderPlace[] = () => [];
  const placeOf = (source: ReorderSource): ReorderPlace | undefined =>
    supplierPlaces().find((one) => sourceKey(one) === sourceKey(source));
  const gudangs = gudangsOf([
    { id: DEMO_STORE_ID, kind: demoStoreKind() },
    ...DEMO_OTHER_STORES.map((store) => ({
      id: store.id,
      kind: 'kind' in store ? store.kind : 'store',
    })),
  ]);
  const sourceName = (source: ReorderSource): string | null =>
    source.kind === 'store'
      ? (DEMO_OTHER_STORES.find((store) => store.id === source.id)?.name ?? null)
      : (placeOf(source)?.name ?? null);
  /** Every supply asked for before `at`: Kiriman to this store, then the supplier orders. */
  const suppliesUntil = (at: number): readonly ReorderSupply[] =>
    [...transfers.supplies(), ...supplies()].filter((one) => one.askedAt < at);
  const waitedNow = () => options.waited?.() ?? { tickets: [], bookings: [] };
  /** Null for a supplier's Titip jual, which is never ordered. */
  const reorderOf = (itemId: string, at: number): ReorderRow | null => {
    if ((find(itemId).consignedBy ?? null) !== null) return null;
    const since = at - REORDER_USE_DAYS * DAY_MS;
    const own = movements
      .filter((m) => m.itemId === itemId && (m.place === 'stock' || m.fromPlace === 'stock'))
      .sort((x, y) => x.at - y.at);
    let opening = 0;
    for (const m of own.filter((one) => one.at < since)) {
      opening =
        m.kind === 'counted' && m.place === 'stock'
          ? (m.counted ?? 0)
          : opening + placeQty(m, 'stock');
    }
    const speed = partSpeed(
      opening,
      own
        .filter((m) => m.at >= since)
        .map((m) => ({
          at: m.at,
          qty: placeQty(m, 'stock'),
          counted: m.kind === 'counted' && m.place === 'stock' ? m.counted : null,
          use: m.kind === 'taken' || m.kind === 'put_back' || m.kind === 'sold',
        })),
      since,
      at,
    );
    const set = minimums.get(itemId) ?? null;
    const all = suppliesUntil(at);
    const mine = all.filter((one) => one.lines.some((line) => line.itemId === itemId));
    const lineOf = (one: ReorderSupply) => one.lines.find((line) => line.itemId === itemId)!;
    const last = usualSupply(mine, DEMO_STORE_ID, gudangs);
    const pin = pinnedSources.get(itemId);
    const pinPlace = pin === undefined ? undefined : placeOf(pin);
    const pinned = pinPlace?.retired === true ? undefined : pin;
    const from = pinned ?? last?.source;
    const source =
      from === undefined
        ? null
        : { kind: from.kind, id: from.id, name: sourceName(from), pinned: pinned !== undefined };
    const arrival = arrivalDays(
      from === undefined
        ? []
        : // As on a device: every supply from the source, whatever parts it brought.
          latest(pastSupplies(all, at).get(sourceKey(from))),
      from === undefined ? null : (arrivalSet.get(sourceKey(from)) ?? null),
    );
    const packSize = find(itemId).pack?.size ?? null;
    const coming = mine.reduce((sum, one) => sum + lineOf(one).coming, 0);
    const drafted = mine.reduce((sum, one) => sum + lineOf(one).drafted, 0);
    return {
      itemId,
      onHand: speed.stock,
      coming,
      drafted,
      used: speed.used,
      shelfDays: speed.shelfDays,
      perDay: speed.perDay,
      set,
      source,
      archivedPin: pinPlace?.retired === true ? pinPlace.name : null,
      lastSource: last === undefined ? null : { ...last.source, name: sourceName(last.source) },
      arrival,
      orderEveryDays: orderEvery,
      packSize,
      ...reorder({
        perDay: speed.perDay,
        onHand: speed.stock,
        waiting: [...waitedNow().tickets, ...waitedNow().bookings].filter(
          (one) => one.itemId === itemId,
        ).length,
        coming,
        drafted,
        set,
        arrival,
        orderEveryDays: orderEvery,
        packSize,
      }),
    };
  };

  // The day's first count found one Redmi Note 10 screen fewer than recorded: the server flags it.
  const lowered = record(items[2]!.id, 'counted', -1, {
    counted: 2,
    note: 'Pecah 1 saat dipasang',
    userId: 'u-siti',
    userName: 'Siti Rahayu',
    at: now - 86_400_000 + 1,
  });
  // One part with a damaged piece set aside, so Rusak shows on the first LCD: the server flags it
  // for the owner (Masuk Rusak).
  const intoRusak = [
    record(items[1]!.id, 'moved', 1, {
      place: 'rusak',
      fromPlace: 'stock',
      note: 'Layar bergaris',
      userId: 'u-siti',
      userName: 'Siti Rahayu',
      at: now - 3_600_000,
    }),
  ];
  items.push({
    id: newId('item'),
    name: 'LCD Nokia 2.3',
    nameAuto: false,
    code: null,
    barcode: null,
    categoryId: 'cat-lcd',
    values: {},
    tags: [],
    models: phones('Nokia 2.3'),
    archived: true,
    productId: null,
  });

  // As queries.ts: the latest count of the place, plus what moved in or out of it after.
  const inPlace = (itemId: string, place: StockPlace): number => {
    const own = movements.filter((m) => m.itemId === itemId);
    const counts = own
      .filter((m) => m.kind === 'counted' && m.place === place)
      .sort((a, b) => b.at - a.at);
    const last = counts[0];
    const after = own.filter((m) => m.kind !== 'counted' && (last === undefined || m.at > last.at));
    return (last?.counted ?? 0) + after.reduce((sum, m) => sum + placeQty(m, place), 0);
  };
  const onHand = (itemId: string): number => inPlace(itemId, 'stock');
  /** As `requireReversible`: all still there, and no count since found fewer. */
  const reversible: DemoInventoryRuntime['demoReversible'] = (sourceId, lines) =>
    lines.every(({ itemId, qty, place = 'stock' }) => {
      if (inPlace(itemId, place) < qty) return false;
      const came = movements.findIndex(
        (m) => m.useId === sourceId && m.itemId === itemId && m.kind !== 'reversed',
      );
      const since = movements.filter(
        (m, index) =>
          m.kind === 'counted' &&
          m.itemId === itemId &&
          m.place === place &&
          came >= 0 &&
          (m.at > movements[came]!.at || (m.at === movements[came]!.at && index > came)),
      );
      return since.reduce((sum, m) => sum + m.qty, 0) >= 0;
    });
  const row = (item: DemoItem): ItemRow => ({
    id: item.id,
    name: item.name,
    code: item.code,
    categoryId: item.categoryId,
    fits: fitsLine(item.models),
    archived: item.archived,
    productId: item.productId,
    onHand: onHand(item.id),
    rusak: inPlace(item.id, 'rusak'),
    service: categoryOf(item.categoryId)?.service === true,
    pack: item.pack ?? null,
    consignedBy: item.consignedBy ?? null,
  });
  /** As slow-items.ts: on the shelf, and nothing but counts for `SLOW_DAYS` before `at`. */
  const slowOf = (item: DemoItem, at: number): SlowItem | null => {
    const shown = row(item);
    if (item.archived || shown.service || shown.onHand <= 0) return null;
    const own = movements.filter(
      (m) => m.itemId === item.id && m.at < at && (m.place === 'stock' || m.fromPlace === 'stock'),
    );
    const moved = own
      .filter((m) => m.kind !== 'counted')
      .reduce<number | null>((last, m) => Math.max(last ?? m.at, m.at), null);
    // Only ever counted: still since its first count.
    const since = moved ?? Math.min(...own.map((m) => m.at));
    if (since >= at - SLOW_DAYS * DAY_MS) return null;
    return { itemId: item.id, onHand: shown.onHand, lastMovedAt: moved };
  };
  const find = (itemId: string): DemoItem => {
    const item = items.find((p) => p.id === itemId);
    if (item === undefined) {
      throw INVENTORY_REFUSALS.refuse('itemNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    return item;
  };
  const require = (permission: string): DemoInventoryActor => {
    const who = actor();
    if (!who.permissions.includes(permission)) {
      throw new DomainError('PERMISSION_DENIED', { permissionId: permission });
    }
    return who;
  };
  /** As the rules: Jasa is sold with no stock, so none of it is counted, taken, moved or sent. */
  const findStocked = (itemId: string): DemoItem => {
    const item = find(itemId);
    if (categoryOf(item.categoryId)?.service === true) {
      throw INVENTORY_REFUSALS.refuse('serviceNoStock', { code: 'VALIDATION_FAILED' });
    }
    return item;
  };
  /** As the rule on an item saved: an option is sound among its product's others. */
  const requireSoundOption = (item: DemoItem): void => {
    if (item.productId === null || item.archived) return;
    checkOption(item, {
      fields: categoryOf(item.categoryId)?.fields ?? null,
      idIsAnItem: items.some((one) => one.id === item.productId),
      others: items
        .filter((one) => one.productId === item.productId && one.id !== item.id && !one.archived)
        .map((one) => ({
          fields: categoryOf(one.categoryId)?.fields ?? null,
          values: one.values,
        })),
    });
  };
  /** Every item a person adds, one at a time as the rules take them. */
  const add = (item: Omit<DemoItem, 'id' | 'archived'>): string => {
    const added: DemoItem = {
      ...item,
      id: newId('item'),
      archived: false,
      createdAt: clock.tick(),
    };
    if (added.categoryId !== null && categoryOf(added.categoryId) === null) {
      throw INVENTORY_REFUSALS.refuse('categoryNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    requireSoundOption(added);
    addedItems.add(added.id);
    if (added.productId !== null && !items.some((one) => one.productId === added.productId)) {
      addedItems.add(added.productId);
    }
    items.push(added);
    return added.id;
  };
  /** An item saved over the one here. */
  const save = (item: DemoItem, change: Partial<DemoItem>): void => {
    Object.assign(item, change);
    requireSoundOption(item);
  };
  /** A first count of an item just added or imported: nothing was here. */
  const countIn = (itemId: string, counted: number): string =>
    record(findStocked(itemId).id, 'counted', counted, { counted, note: null });
  /** A sparepart listed for one phone model (fitting-parts.ts). */
  const fitsDevice = (
    item: DemoItem,
    phone: { readonly brand: string; readonly model: string },
  ): boolean => isPart(item) && item.models.some((listed) => fitsPhone(listed, phone));
  /**
   * Whether a part has a cost here other than this count's, its arrival not voided. One out of a dead
   * phone never said what the others did.
   */
  const costedElsewhere = (itemId: string, movementId: string): boolean =>
    movements.some(
      (m) =>
        m.itemId === itemId &&
        m.id !== movementId &&
        costs.has(m.id) &&
        m.useKind !== 'donor_phone' &&
        !movements.some(
          (one) => one.kind === 'reversed' && one.itemId === itemId && one.useId === m.useId,
        ),
    );
  /** Parts moved for a servisan or a sale, not the parts taken out of a phone (`donor_phone`). */
  const ofUse = <M extends { readonly useKind: string | null }>(rows: readonly M[]) =>
    rows.filter((m) => m.useKind !== 'donor_phone');
  const usedOn = (useId: string) => ofUse(movements).filter((m) => m.useId === useId);
  const outOn = (itemId: string, useId: string): number =>
    -usedOn(useId)
      .filter((m) => m.itemId === itemId)
      .reduce((sum, m) => sum + m.qty, 0);
  /** As the queries' `lower(name)`: letter by letter, not as a dictionary. */
  const byName = (a: { readonly name: string }, b: { readonly name: string }): number => {
    const [one, other] = [a.name.toLowerCase(), b.name.toLowerCase()];
    return one < other ? -1 : one > other ? 1 : 0;
  };
  const newestFirst = (list: readonly MovementRow[]): MovementRow[] =>
    [...list].sort((a, b) => b.at - a.at);
  const has = (item: DemoItem, facet: string, wanted: readonly string[]): boolean => {
    const keys = new Set(wanted.map(valueKey));
    const values = facet === TAG_FACET ? item.tags : (item.values[facet] ?? []);
    return values.some((value) => keys.has(valueKey(value)));
  };

  type Input = Record<string, unknown>;
  const page = <T,>(rows: readonly T[], nextCursor: string | null = null) => ({ rows, nextCursor });

  /** What `listItems` and `countItems` list for the same search and filters, in order. */
  const matchingItems = (input: Input): ItemRow[] => {
    const text = String(input['text'] ?? '').trim();
    const filter = (input['filter'] as string | undefined) ?? 'active';
    const categoryId = (input['categoryId'] as string | null | undefined) ?? null;
    const tags = (input['tags'] as string[] | undefined) ?? [];
    const values = (input['values'] as Record<string, string[]> | undefined) ?? {};
    const inCategory = (item: DemoItem): boolean =>
      categoryId === null ||
      (categoryId === 'none' ? item.categoryId === null : item.categoryId === categoryId);
    const shown = items
      // As the query: below zero is wrong whether or not the part is still on the list.
      .filter((p) => filter === 'belowZero' || p.archived === (filter === 'archived'))
      .filter((p) => {
        const owner = (input['owner'] as string | null | undefined) ?? null;
        if (owner === null) return true;
        if (owner === 'consigned') return (p.consignedBy ?? null) !== null;
        return owner === 'own' ? (p.consignedBy ?? null) === null : p.consignedBy === owner;
      })
      .filter(inCategory)
      .filter((p) => input['partsOnly'] !== true || isPart(p))
      .filter((p) => tags.every((tag) => has(p, TAG_FACET, [tag])))
      .filter((p) =>
        Object.entries(values).every(
          ([facet, wanted]) => wanted.length === 0 || has(p, facet, wanted),
        ),
      )
      .map((p) => ({ item: p, row: row(p) }))
      // As the query: Jasa keeps no stock, so no stock filter lists it.
      .filter(
        ({ row: r }) =>
          !r.service ||
          (input['stockOnly'] !== true && (filter === 'active' || filter === 'archived')),
      )
      .filter(({ row: r }) => input['inRusak'] !== true || r.rusak > 0)
      .filter(({ row: r }) => filter !== 'belowZero' || r.onHand < 0)
      .filter(({ row: r }) => {
        if (filter !== 'low') return true;
        return reorderOf(r.id, Number(input['now'] ?? now))?.needed === true;
      })
      .filter(({ row: r }) => filter !== 'outOfStock' || r.onHand <= 0)
      .filter(({ item }) => filter !== 'slow' || slowOf(item, Number(input['now'] ?? now)) !== null)
      .filter(({ item }) => filter !== 'notOrdered' || minimums.get(item.id) === 0)
      .filter(({ item }) => filter !== 'unpriced' || options.priced?.(item.id) === false);
    // The same typo-tolerant search the app runs, best match first.
    const matching =
      text === ''
        ? shown.map(({ row: r }) => r).sort(byName)
        : new FuzzyIndex(
            shown.map(({ item, row: r }) =>
              itemDocument({ ...r, barcode: item.barcode, values: item.values, tags: item.tags }),
            ),
          )
            .search(text, shown.length, demoSynonyms())
            .map((hit) => shown.find(({ row: r }) => r.id === hit.id)!.row);
    const sort = (input['sort'] as string | null | undefined) ?? null;
    if (sort === null && text === '' && filter === 'slow') {
      // As the query: never moved first, then the longest still.
      const at = Number(input['now'] ?? now);
      const still = (r: ItemRow) => slowOf(find(r.id), at)?.lastMovedAt ?? 0;
      return [...matching].sort((a, b) => still(a) - still(b));
    }
    if (sort === null && text === '' && filter === 'low') {
      // As the query: what runs out first at the top.
      const at = Number(input['now'] ?? now);
      const left = (r: ItemRow) => reorderOf(r.id, at)?.daysLeft ?? Number.MAX_SAFE_INTEGER;
      return [...matching].sort((a, b) => left(a) - left(b));
    }
    if (sort === null) return matching;
    const [column, direction] = sort.split('.');
    const sign = direction === 'desc' ? -1 : 1;
    // As the query: alike ones stand as they were added.
    const alike = text === '' ? shown.map(({ row: r }) => r) : matching;
    return [...alike].sort(
      (a, b) =>
        sign * (column === 'stock' ? a.onHand - b.onHand : a.name.localeCompare(b.name, 'id')),
    );
  };

  const queries: Record<string, (input: Input) => unknown> = {
    sameItems: (input) => {
      const lower = (values: unknown) =>
        new Set((values as readonly string[]).map((value) => value.trim().toLowerCase()));
      const names = lower(input['names']);
      const barcodes = lower(input['barcodes']);
      return page(
        items
          .filter(
            (item) =>
              !item.archived &&
              (names.has(item.name.toLowerCase()) ||
                (item.barcode !== null && barcodes.has(item.barcode.toLowerCase()))),
          )
          .map(({ id, name, barcode }) => ({ id, name, barcode })),
      );
    },
    importMatches: () => {
      require(I.manageItems);
      const moved = new Set(movements.map((m) => m.itemId));
      return {
        rows: items.map((item) => ({
          id: item.id,
          name: item.name,
          barcode: item.barcode,
          productId: item.productId,
          categoryId: item.categoryId,
          values: item.values,
          stockedHere: moved.has(item.id),
          archived: item.archived,
        })),
        nextCursor: null,
      };
    },
    listItems: (input) => {
      const limit = Number(input['limit'] ?? 50);
      const offset = Number(input['offset'] ?? 0);
      const matching = matchingItems(input);
      const more = matching.length > offset + limit;
      return page(matching.slice(offset, offset + limit), more ? String(offset + limit) : null);
    },
    countItems: (input) => page([{ count: matchingItems(input).length }]),
    consignors: () => page(actor().permissions.includes(I.receive) ? consignors() : []),
    averageCosts: (input) => {
      require(I.readCost);
      const itemIds = [...new Set(input['itemIds'] as readonly string[])];
      return page(itemIds.map((itemId) => ({ itemId, average: costed(itemId).fold.average })));
    },
    lastCosts: (input) => {
      require(I.readCost);
      const before = movements.find((m) => m.id === input['beforeMovementId']);
      return page(
        (input['itemIds'] as readonly string[]).flatMap((itemId) => {
          const unitCost = lastCostOf(itemId, before);
          return unitCost === null ? [] : [{ itemId, unitCost }];
        }),
      );
    },
    oddCosts: (input) => {
      require(I.readCost);
      return page(
        (input['movementIds'] as readonly string[]).flatMap((id): OddCostRow[] => {
          const movement = movements.find((m) => m.id === id);
          const cost = costs.get(id);
          if (movement === undefined || cost === undefined) return [];
          const lastCost = lastCostOf(movement.itemId, movement);
          if (lastCost === null || !costFar(cost.unitCost, lastCost)) return [];
          return [
            {
              movementId: id,
              itemName: items.find((item) => item.id === movement.itemId)?.name ?? '',
              qty: movement.qty,
              unitCost: cost.unitCost,
              lastCost,
              corrected: false,
              receiptId: movement.useKind === 'purchase_receipt' ? movement.useId : null,
              typedBy: movement.userName,
              typedAt: movement.at,
            },
          ];
        }),
      );
    },
    itemCost: (input) => {
      require(I.readCost);
      const itemId = String(input['itemId']);
      const { own, fold } = costed(itemId);
      const term = termsOf(itemId).at(-1);
      const consigned =
        term === undefined || term.supplierId === null || term.payout === null
          ? null
          : { supplierId: term.supplierId, payout: term.payout, since: term.at };
      const opened = openingPriced(own);
      const cost: ItemCostRow = {
        average: fold.average,
        unpriced: consigned === null ? fold.unpriced : 0,
        consignment: consigned,
        receipts: (consigned === null ? own : [])
          .filter(
            (m) =>
              m.kind === 'received' &&
              !own.some((r) => r.kind === 'reversed' && r.useId === m.useId),
          )
          .sort((a, b) => b.at - a.at)
          .slice(0, COST_RECEIPTS_SHOWN)
          .map((m) => ({
            movementId: m.id,
            at: m.at,
            qty: m.qty,
            unitCost: m.unitCost,
            label: m.useLabel,
          })),
        openingFrom: consigned === null ? (openingCount(own, fold)?.id ?? null) : null,
        opening:
          consigned !== null || opened === undefined || opened.unitCost === null
            ? null
            : { movementId: opened.id, unitCost: opened.unitCost },
      };
      return page([cost]);
    },
    useCost: (input) => {
      require(I.readCost);
      const useId = String(input['useId']);
      const rows: UseCostRow[] = [...new Set(usedOn(useId).map((m) => m.itemId))]
        .map((itemId) => {
          const { own, fold } = costed(itemId);
          return { itemId, name: find(itemId).name, ...costOnUse(ofUse(own), fold, useId) };
        })
        .filter((row) => row.out > 0)
        .sort((a, b) => a.name.localeCompare(b.name));
      return page(rows);
    },
    countBelowZero: () => page([{ count: items.filter((p) => onHand(p.id) < 0).length }]),
    movementsById: (input) => {
      const ids = new Set(input['ids'] as string[]);
      return page(
        newestFirst(movements.filter((m) => ids.has(m.id))).map((m) => ({
          ...m,
          itemName: items.find((p) => p.id === m.itemId)?.name ?? '',
        })),
      );
    },
    itemsInCategory: (input) =>
      page(
        items
          .filter((p) => p.categoryId === input['categoryId'])
          .map(
            ({ id, name, nameAuto, code, barcode, values, tags, models, archived, productId }) => ({
              id,
              name,
              nameAuto,
              code,
              barcode,
              values,
              tags,
              models,
              archived,
              productId,
            }),
          ),
      ),
    receivedStock: (input) =>
      page(
        movements
          .filter((m) => m.id === input['movementId'] && m.kind === 'received')
          .map((m) => ({ movementId: m.id, itemId: m.itemId })),
      ),
    productOptions: (input) =>
      page(
        items
          .filter(
            (p) =>
              p.productId !== null &&
              (input['productIds'] as readonly string[]).includes(p.productId),
          )
          .map((p) => ({ ...row(p), values: p.values }))
          .sort(byName),
      ),
    slowParts: (input) =>
      page(
        (input['itemIds'] as readonly string[]).flatMap((id) => {
          const item = items.find((p) => p.id === id);
          const slow = item === undefined ? null : slowOf(item, Number(input['now']));
          return slow === null ? [] : [slow];
        }),
      ),
    itemReorders: (input) =>
      page(
        (input['itemIds'] as readonly string[]).flatMap(
          (id) => reorderOf(id, Number(input['now'])) ?? [],
        ),
      ),
    reorderSources: (input) => {
      const at = Number(input['now']);
      const all = suppliesUntil(at);
      const past = pastSupplies(all, at);
      const keys = new Map<string, ReorderSource>();
      for (const one of all) keys.set(sourceKey(one.source), one.source);
      for (const key of arrivalSet.keys()) {
        const [kind, id] = key.split(':') as [ReorderSource['kind'], string];
        keys.set(key, { kind, id });
      }
      return page([
        {
          orderEveryDays: orderEvery,
          orderEverySet,
          sources: [...keys].map(([key, source]) => {
            const learnedFrom = latest(past.get(key));
            return {
              ...source,
              name: sourceName(source),
              learned: arrivalDays(learnedFrom, null),
              arrival: arrivalDays(learnedFrom, arrivalSet.get(key) ?? null),
            };
          }),
        },
      ]);
    },
    waitedItems: () => {
      const waited = waitedNow();
      const itemIds = new Set([...waited.tickets, ...waited.bookings].map((one) => one.itemId));
      return page(
        [...itemIds].flatMap((itemId) => {
          const item = items.find((p) => p.id === itemId);
          const mine = (one: { readonly itemId: string }): boolean => one.itemId === itemId;
          return item === undefined || item.archived
            ? []
            : [
                {
                  ...row(item),
                  tickets: waited.tickets
                    .filter(mine)
                    .map(({ ticketId, ticketNumber }) => ({ ticketId, ticketNumber })),
                  bookings: waited.bookings
                    .filter(mine)
                    .map(({ bookingId, at }) => ({ bookingId, at })),
                  onTheWay: transfers.onTheWay(itemId),
                },
              ];
        }),
      );
    },
    getItem: (input) => {
      const item = items.find((p) => p.id === input['itemId']);
      if (item === undefined) return page([]);
      const detail: ItemDetailRow = {
        ...row(item),
        nameAuto: item.nameAuto,
        barcode: item.barcode,
        category: categoryOf(item.categoryId),
        values: item.values,
        tags: item.tags,
        models: item.models,
        movements: newestFirst(movements.filter((m) => m.itemId === item.id)).slice(0, 100),
      };
      return page([detail]);
    },
    itemsFitting: (input) => {
      const phone = { brand: String(input['brand'] ?? ''), model: String(input['model']) };
      const fitting = items
        .filter((p) => !p.archived && fitsDevice(p, phone))
        .map(row)
        .sort(byName);
      return page(fitting);
    },
    partsFromPhone: (input) =>
      page(
        fromPhone(String(input['phoneId']))
          .sort((a, b) => a.at - b.at)
          .map((m) => ({ itemId: m.itemId, name: find(m.itemId).name, at: m.at })),
      ),
    partsForUse: (input) => {
      const useId = String(input['useId']);
      const onUse = newestFirst(usedOn(useId));
      const used: UsedPartRow[] = [...new Set(onUse.map((m) => m.itemId))]
        .map((itemId) => {
          const item = find(itemId);
          return {
            itemId,
            name: item.name,
            code: item.code,
            out: outOn(itemId, useId),
            onHand: onHand(itemId),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      return page([{ parts: used, movements: onUse }]);
    },
    takenFieldValues: (input) => {
      const since = Number(input['since']);
      const wanted = valueKey(String(input['fieldLabel']));
      const useIds = new Set(
        movements
          .filter((m) => m.useKind === input['useKind'] && m.kind === 'taken' && m.at >= since)
          .filter((m) => input['useId'] === undefined || m.useId === input['useId'])
          .map((m) => m.useId),
      );
      const rows: TakenFieldValueRow[] = [];
      for (const useId of useIds) {
        if (useId === null) continue;
        const taken = movements.filter((m) => m.useId === useId && m.kind === 'taken');
        for (const itemId of new Set(taken.map((m) => m.itemId))) {
          const out = outOn(itemId, useId);
          if (out <= 0) continue;
          const item = find(itemId);
          const field = categoryOf(item.categoryId)?.fields.find(
            (f) => valueKey(f.label) === wanted,
          );
          const own = taken.filter((m) => m.itemId === itemId);
          rows.push({
            useId,
            useLabel: own.at(-1)?.useLabel ?? null,
            itemId,
            name: item.name,
            values: field === undefined ? [] : (item.values[field.id] ?? []),
            out,
            lastTakenAt: Math.max(...own.map((m) => m.at)),
          });
        }
      }
      return page(rows);
    },
    listCategories: (input) =>
      page(categories.filter((c) => input['includeArchived'] === true || !c.archived).sort(byName)),
    facetValues: (input) => {
      const categoryId = (input['categoryId'] as string | null | undefined) ?? null;
      const counts = new Map<string, FacetValueRow>();
      for (const item of items) {
        if (item.archived || (categoryId !== null && item.categoryId !== categoryId)) continue;
        const facets = [
          ...item.tags.map((value) => [TAG_FACET, value] as const),
          ...Object.entries(item.values).flatMap(([facet, values]) =>
            values.map((value) => [facet, value] as const),
          ),
        ];
        for (const [facet, value] of facets) {
          const key = `${facet}\u0000${valueKey(value)}`;
          const seen = counts.get(key);
          counts.set(key, { facet, value: seen?.value ?? value, count: (seen?.count ?? 0) + 1 });
        }
      }
      return page(
        [...counts.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
      );
    },
    findByCode: (input) => {
      const code = String(input['code']).replace(/\s+/g, '').toLowerCase();
      const same = (value: string | null): boolean =>
        value !== null && value.replace(/\s+/g, '').toLowerCase() === code;
      return page(items.filter((p) => same(p.barcode) || same(p.code)).map(row));
    },
  };

  const details = (input: Input) => {
    const categoryId = (input['categoryId'] as string | null | undefined) ?? null;
    const category = categoryOf(categoryId);
    const models = [...((input['fits'] as ItemFitRow[] | undefined) ?? [])];
    const values =
      category === null
        ? {}
        : cleanValues(category.fields, (input['values'] as FieldValues | undefined) ?? {});
    const nameAuto = input['nameAuto'] === true && category !== null;
    const name = nameAuto
      ? formatItemName(category, values, models)
      : String(input['name'] ?? '').trim();
    if (name === '') throw new DomainError('VALIDATION_FAILED', { field: 'name', issue: 'empty' });
    return {
      name,
      nameAuto,
      code: ((input['code'] as string | null | undefined) ?? '').trim() || null,
      barcode: ((input['barcode'] as string | null | undefined) ?? '').trim() || null,
      categoryId,
      values,
      tags: cleanTags((input['tags'] as string[] | undefined) ?? []),
      models,
    };
  };
  const categoryDetails = (input: Input) => {
    const shape = {
      name: String(input['name']).trim(),
      isPart: input['isPart'] === true,
      fields: input['fields'] as CategoryField[],
      nameFormat: String(input['nameFormat']).trim(),
    };
    const problem = categoryProblem(shape);
    if (problem !== null) {
      throw INVENTORY_REFUSALS.refuse('categoryInvalid', {
        code: 'VALIDATION_FAILED',
        details: { field: 'fields', issue: problem },
      });
    }
    return shape;
  };
  /** What a part is taken for, once repair says it may be: its number is the servisan's own. */
  const use = (input: Input, who: DemoInventoryActor, action: PartUseCheck['action']) => {
    const target = input['use'] as { kind: string; id: string; label: string };
    if (checkUse(target.id, who, action) !== target.label) {
      throw INVENTORY_REFUSALS.refuse('wrongUse', { code: 'VALIDATION_FAILED' });
    }
    return target;
  };
  const fromPhone = (phoneId: string) =>
    movements.filter(
      (m) => m.kind === 'received' && m.useKind === 'donor_phone' && m.useId === phoneId,
    );
  const productOf = (input: Input): string | null =>
    (input['productId'] as string | null | undefined) ?? null;
  /** A store sends to others, never to itself. */
  const requireOtherStore = (source: ReorderSource): void => {
    if (source.kind === 'store' && source.id === DEMO_STORE_ID) {
      throw INVENTORY_REFUSALS.refuse('sameStore', { code: 'VALIDATION_FAILED' });
    }
  };

  const commands: Record<string, (input: Input) => unknown> = {
    addCategory: (input) => {
      require(I.manageCategories);
      const id = newId('cat');
      const service = input['service'] === true;
      if (service && input['isPart'] === true) {
        throw INVENTORY_REFUSALS.refuse('servicePart', { code: 'VALIDATION_FAILED' });
      }
      categories.push({ id, ...categoryDetails(input), service, archived: false });
      return { categoryId: id };
    },
    editCategory: (input) => {
      require(I.manageCategories);
      const category = categories.find((c) => c.id === input['categoryId']);
      if (category === undefined) {
        throw INVENTORY_REFUSALS.refuse('categoryNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      const shape = categoryDetails(input);
      if (category.service && shape.isPart) {
        throw INVENTORY_REFUSALS.refuse('servicePart', { code: 'VALIDATION_FAILED' });
      }
      if (
        losesStockedField(category.fields, shape.fields) &&
        items.some((i) => i.categoryId === category.id && i.productId !== null && !i.archived)
      ) {
        throw INVENTORY_REFUSALS.refuse('categoryHasOptions', { code: 'VALIDATION_FAILED' });
      }
      Object.assign(category, shape, { archived: input['archived'] === true });
      // As the command: its items named by the format follow the new one.
      let renamed = 0;
      for (const item of items.filter((p) => p.categoryId === category.id && p.nameAuto)) {
        const values = cleanValues(category.fields, item.values);
        const name = formatItemName(category, values, item.models);
        if (name === '' || (name === item.name && sameValues(values, item.values))) continue;
        save(item, { values, name: name.slice(0, MAX_PART_NAME) });
        renamed += 1;
      }
      return { categoryId: category.id, renamed };
    },
    addItem: (input) => {
      require(I.manageItems);
      return { itemId: add({ ...details(input), productId: productOf(input) }) };
    },
    addItems: (input) => {
      require(I.manageItems);
      const list = input['items'] as readonly Input[];
      const counted = list.map((item) => Number(item['counted'] ?? 0));
      if (counted.some((n) => n > 0)) require(I.count);
      const added: Parameters<typeof pricesOfAdded>[0][number][] = [];
      const existing = new Set(items.flatMap((one) => one.productId ?? []));
      const itemIds = list.map((item, i) => {
        const adding = details(item);
        const category = categoryOf(adding.categoryId);
        // As the command: items that differ only in the stocked field's value are one product's.
        const joined =
          category === null
            ? null
            : productJoiner(
                category,
                items.filter((one) => one.categoryId === category.id),
                () => newId('prod'),
              )(adding, adding.models);
        const productId = productOf(item) ?? joined;
        const id = add({ ...adding, productId });
        const unitCost = (item['unitCost'] as number | null | undefined) ?? null;
        if (counted[i]! > 0) {
          const movement = countIn(id, counted[i]!);
          if (unitCost !== null) {
            require(I.readCost);
            setCost(movement, unitCost);
          }
        }
        added.push({
          itemId: id,
          productId,
          prices: (item['prices'] as { categoryId: string; price: number }[] | undefined) ?? [],
        });
        return id;
      });
      const own = input['priceList'] === 'store';
      importedPrices.push(
        ...pricesOfAdded(added, (id) =>
          existing.has(id) ? (options.productPrices?.(id, own) ?? []) : null,
        ).map((row) => ({ ...row, own })),
      );
      return { itemIds };
    },
    importItems: (input) => {
      require(I.manageItems);
      require(I.count);
      const lines = input['lines'] as z.output<typeof importItemsInput>['lines'];
      const itemIds: string[] = [];
      const price = (itemId: string, amount: number | null, own = false): void => {
        if (amount !== null) importedPrices.push({ itemId, price: amount, own });
      };
      for (const line of lines) {
        const joined =
          line.joinProductId === null
            ? undefined
            : items.find((item) => item.productId === line.joinProductId);
        const categoryId = joined === undefined ? line.categoryId : joined.categoryId;
        const category = categoryOf(categoryId);
        const option = line.asOptions && category !== null ? stockedField(category) : null;
        const productId = line.asOptions ? (line.joinProductId ?? newId('prod')) : null;
        for (const unit of line.units) {
          const id =
            unit.itemId ??
            add({
              name: unit.name,
              nameAuto: false,
              code: unit.code,
              barcode: unit.barcode,
              categoryId,
              values: option === null || unit.label === null ? {} : { [option.id]: [unit.label] },
              tags: [],
              models: [],
              productId,
            });
          itemIds.push(id);
          if (unit.counted > 0 && category?.service !== true) {
            const counted = countIn(id, unit.counted);
            if (unit.unitCost !== null) {
              require(I.readCost);
              const refusal = ownershipRefusal(find(id).consignedBy ?? null, { step: 'buy' });
              if (refusal !== null) {
                throw INVENTORY_REFUSALS.refuse(refusal, { code: 'VALIDATION_FAILED' });
              }
              if (costedElsewhere(id, counted)) {
                throw INVENTORY_REFUSALS.refuse('openingCostTaken', { code: 'VALIDATION_FAILED' });
              }
              setCost(counted, unit.unitCost);
            }
          }
          price(id, unit.listPrice);
          price(id, unit.storePrice, true);
        }
        if (productId !== null) price(productId, line.productPrice);
      }
      return { itemIds };
    },
    addOptions: (input) => {
      require(I.manageItems);
      const base = details(input);
      const field = stockedField(categoryOf(base.categoryId) ?? { fields: [] });
      if (field === null) throw INVENTORY_REFUSALS.refuse('optionInvalid');
      const options = input['options'] as readonly { value: string; counted?: number }[];
      if (options.some((o) => (o.counted ?? 0) > 0)) require(I.count);
      const joinId = (input['joinItemId'] as string | null | undefined) ?? null;
      const joined = joinId === null ? null : find(joinId);
      const productId = joined?.productId ?? newId('prod');
      if (joined !== null && joined.productId === null) {
        save(joined, { productId });
        addedItems.add(productId);
      }
      const itemIds = options.map((option) => {
        const id = add({
          ...details({
            ...input,
            name: base.nameAuto ? '' : optionName(base.name, option.value),
            values: { ...base.values, [field.id]: [option.value] },
          }),
          productId,
        });
        if ((option.counted ?? 0) > 0) countIn(id, option.counted!);
        return id;
      });
      importedPrices.push(
        ...((input['prices'] as { categoryId: string; price: number }[] | undefined) ?? []).map(
          (price) => ({ itemId: productId, ...price, own: input['priceList'] === 'store' }),
        ),
      );
      return { itemIds, productId };
    },
    assignBarcodes: (input) => {
      require(I.receive);
      let assigned = 0;
      for (const itemId of input['itemIds'] as string[]) {
        const item = items.find((one) => one.id === itemId);
        if (item === undefined || item.barcode !== null) continue;
        item.barcode = shopBarcode(itemId);
        assigned += 1;
      }
      return { assigned };
    },
    setConsignment: (input) => {
      require(I.setConsignment);
      const item = find(String(input['itemId']));
      const terms = input['terms'] as { supplierId: string; payout: number } | null;
      const supplierId = terms?.supplierId ?? null;
      const consignedBy = item.consignedBy ?? null;
      if (changesHands(consignedBy, supplierId) && categoryOf(item.categoryId)?.service === true) {
        throw INVENTORY_REFUSALS.refuse('serviceNoStock', { code: 'VALIDATION_FAILED' });
      }
      const refusal = ownershipRefusal(consignedBy, {
        step: 'switch',
        to: supplierId,
        holdsNone: onHand(item.id) === 0 && inPlace(item.id, 'rusak') === 0,
      });
      if (refusal !== null) {
        throw INVENTORY_REFUSALS.refuse(refusal, { code: 'INVALID_TRANSITION' });
      }
      item.consignedBy = supplierId;
      consignment.set(item.id, [
        ...termsOf(item.id),
        {
          id: newId('term'),
          at: clock.tick(),
          supplierId,
          payout: terms?.payout ?? null,
        },
      ]);
      return null;
    },
    setItemPack: (input) => {
      require(I.manageItems);
      find(String(input['itemId'])).pack = (input['pack'] as ItemPack | null) ?? null;
      return null;
    },
    editItem: (input) => {
      require(I.manageItems);
      const item = find(String(input['itemId']));
      const change = details(input);
      const service = (categoryId: string | null) => categoryOf(categoryId)?.service === true;
      if (service(item.categoryId) !== service(change.categoryId)) {
        throw INVENTORY_REFUSALS.refuse('serviceKindFixed', { code: 'VALIDATION_FAILED' });
      }
      const productId = input['productId'] === undefined ? item.productId : productOf(input);
      save(item, { ...change, productId, archived: input['archived'] === true });
      return { itemId: item.id };
    },
    moveOptions: (input) => {
      require(I.manageItems);
      const options = input['options'] as Input[];
      const moving = options.map((option) => find(String(option['itemId'])));
      const productId = moving[0]!.productId;
      if (productId === null || moving.some((item) => item.productId !== productId)) {
        throw new DomainError('VALIDATION_FAILED', { field: 'options' });
      }
      options.forEach((option, i) =>
        save(moving[i]!, {
          ...details({ ...option, categoryId: input['categoryId'] }),
          productId,
          archived: option['archived'] === true,
        }),
      );
      return { itemIds: moving.map((item) => item.id) };
    },
    setMinimum: (input) => {
      const itemId = findStocked(String(input['itemId'])).id;
      const minimum = input['minimum'] as number | null;
      if (minimum === null) minimums.delete(itemId);
      else minimums.set(itemId, minimum);
      return { itemId, minimum };
    },
    setOrderEvery: (input) => {
      const days = input['days'] as number | null;
      orderEvery = days ?? DEFAULT_ORDER_EVERY_DAYS;
      orderEverySet = days !== null;
      return { days };
    },
    setArrivalDays: (input) => {
      const source = input['source'] as ReorderSource;
      requireOtherStore(source);
      const key = sourceKey(source);
      const days = input['days'] as number | null;
      if (days === null) arrivalSet.delete(key);
      else arrivalSet.set(key, days);
      return { days };
    },
    setReorderSource: (input) => {
      const itemId = findStocked(String(input['itemId'])).id;
      const source = input['source'] as ReorderSource | null;
      if (source !== null) requireOtherStore(source);
      if (source === null) pinnedSources.delete(itemId);
      else pinnedSources.set(itemId, source);
      return { itemId };
    },
    countStock: (input) => {
      require(I.count);
      const counts = input['counts'] as readonly { itemId: string; counted: number }[];
      const movementIds = counts.map(({ itemId, counted }) =>
        record(findStocked(itemId).id, 'counted', counted - onHand(itemId), {
          counted,
          note: (input['note'] as string | null | undefined) ?? null,
        }),
      );
      return { movementIds };
    },
    takePart: (input) => {
      const who = require(I.useParts);
      const item = findStocked(String(input['itemId']));
      if (item.archived) throw INVENTORY_REFUSALS.refuse('itemArchived');
      const target = use(input, who, 'take');
      return {
        movementId: record(item.id, 'taken', -Number(input['qty']), {
          useKind: 'repair_ticket',
          useId: target.id,
          useLabel: target.label,
        }),
      };
    },
    takeForWork: (input) => {
      require(I.useParts);
      const item = findStocked(String(input['itemId']));
      if (item.archived) throw INVENTORY_REFUSALS.refuse('itemArchived');
      const id = newId('mv');
      const { kind, label } = shopWorkUse(id);
      return {
        movementId: record(item.id, 'taken', -Number(input['qty']), {
          id,
          useKind: kind,
          useId: id,
          useLabel: label,
        }),
      };
    },
    putBackFromWork: (input) => {
      const who = require(I.useParts);
      const item = findStocked(String(input['itemId']));
      const takeId = String(input['takeId']);
      const take = movements.find((m) => m.id === takeId && m.useKind === SHOP_WORK_USE_KIND);
      if (
        take !== undefined &&
        !mayPutBackWork(take, who.userId, (id) => who.permissions.includes(id))
      ) {
        throw INVENTORY_REFUSALS.refuse('takenByOther', { code: 'PERMISSION_DENIED' });
      }
      if (Number(input['qty']) > outOn(item.id, takeId)) {
        throw INVENTORY_REFUSALS.refuse('moreThanTaken', { code: 'VALIDATION_FAILED' });
      }
      return {
        movementId: record(item.id, 'put_back', Number(input['qty']), {
          useKind: SHOP_WORK_USE_KIND,
          useId: takeId,
          useLabel: SHOP_WORK_LABEL,
        }),
      };
    },
    takeFromPhone: (input) => {
      require(I.receive);
      const item = findStocked(String(input['itemId']));
      const phone = input['phone'] as { id: string; label: string };
      const refusal = ownershipRefusal(item.consignedBy ?? null, { step: 'buy' });
      if (refusal !== null) throw INVENTORY_REFUSALS.refuse(refusal, { code: 'VALIDATION_FAILED' });
      const donor = donorPhone(phone.id);
      if (donor.label !== phone.label) {
        throw INVENTORY_REFUSALS.refuse('wrongSource', { code: 'VALIDATION_FAILED' });
      }
      if (!fitsDevice(item, donor)) {
        throw INVENTORY_REFUSALS.refuse('partNotForPhone', { code: 'VALIDATION_FAILED' });
      }
      if (fromPhone(phone.id).some((m) => m.itemId === item.id)) {
        throw INVENTORY_REFUSALS.refuse('alreadyRecorded', { code: 'VALIDATION_FAILED' });
      }
      const movementId = record(item.id, 'received', 1, {
        useKind: 'donor_phone',
        useId: phone.id,
        useLabel: phone.label,
      });
      // The server prices it: it cost the shop nothing.
      setCost(movementId, 0);
      return { movementId };
    },
    priceStock: (input) => {
      require(I.receive);
      const movementId = String(input['movementId']);
      if (!movements.some((m) => m.id === movementId && m.kind === 'received')) {
        throw new DomainError('VALIDATION_FAILED', { field: 'movementId' });
      }
      setCost(movementId, Number(input['unitCost']));
      return { movementId };
    },
    setOpeningCost: (input) => {
      require(I.readCost);
      const { own, fold } = costed(String(input['itemId']));
      const from = openingCount(own, fold) ?? openingPriced(own);
      if (from === undefined) throw new DomainError('VALIDATION_FAILED', { field: 'itemId' });
      setCost(from.id, Number(input['unitCost']));
      return { movementId: from.id };
    },
    putBackPart: (input) => {
      const who = require(I.useParts);
      const rusak = input['rusak'] === true;
      const note = typeof input['note'] === 'string' && input['note'] !== '' ? input['note'] : null;
      const photo = (input['photo'] as MediaRef | null | undefined) ?? null;
      requireRusakProof({
        ...(rusak ? { rusak } : {}),
        ...(note === null ? {} : { note }),
        ...(photo === null ? {} : { photo }),
      });
      const item = findStocked(String(input['itemId']));
      const target = use(input, who, 'putBack');
      if (Number(input['qty']) > outOn(item.id, target.id)) {
        throw INVENTORY_REFUSALS.refuse('moreThanTaken', { code: 'VALIDATION_FAILED' });
      }
      const movementId = record(item.id, 'put_back', Number(input['qty']), {
        useKind: 'repair_ticket',
        useId: target.id,
        useLabel: target.label,
        ...(rusak ? { place: 'rusak' as const, note, photo, rusakCause: causeOf(input) } : {}),
      });
      // The server flags it for the owner: Masuk Rusak.
      if (rusak) intoRusak.push(movementId);
      return { movementId };
    },
    moveToRusak: (input) => {
      require(I.count);
      const item = findStocked(String(input['itemId']));
      if (Number(input['qty']) > inPlace(item.id, 'stock')) {
        throw INVENTORY_REFUSALS.refuse('moreThanInStock', { code: 'VALIDATION_FAILED' });
      }
      const movementId = record(item.id, 'moved', Number(input['qty']), {
        place: 'rusak',
        fromPlace: 'stock',
        note: String(input['note']),
        rusakCause: causeOf(input),
      });
      intoRusak.push(movementId);
      return { movementId };
    },
    changeRusakCause: (input) => {
      require(I.restoreRusak);
      const movement = movements.find(
        (m) =>
          m.id === input['movementId'] &&
          m.place === 'rusak' &&
          m.qty > 0 &&
          (INTO_RUSAK_KINDS as readonly string[]).includes(m.kind),
      );
      if (movement === undefined) {
        throw INVENTORY_REFUSALS.refuse('notIntoRusak', { code: 'ENTITY_NOT_FOUND' });
      }
      movements[movements.indexOf(movement)] = { ...movement, rusakCause: causeOf(input) };
      return { movementId: movement.id };
    },
    moveFromRusak: (input) => {
      require(I.restoreRusak);
      const item = findStocked(String(input['itemId']));
      if (Number(input['qty']) > inPlace(item.id, 'rusak')) {
        throw INVENTORY_REFUSALS.refuse('moreThanInRusak', { code: 'VALIDATION_FAILED' });
      }
      return {
        movementId: record(item.id, 'moved', Number(input['qty']), {
          place: 'stock',
          fromPlace: 'rusak',
          note: String(input['note']),
        }),
      };
    },
  };

  // Parts sent between this store and the business's others: the seeded parts by shelf position.
  /** The photos read as the open opname's filled sheet, shown as that sheet. */
  const sheetPhotos = new Set<string>();
  const transfers = demoTransfers({
    now,
    clock: clock.tick,
    actor,
    require,
    permissions: {
      transfer: I.transfer,
      receive: I.receive,
      settle: I.settleTransfer,
      voidReceipt: I.voidReceipt,
    },
    onHand,
    inRusak: (itemId) => inPlace(itemId, 'rusak'),
    record,
    item: find,
    stocked: findStocked,
    seedItems: [0, 11, 7, 18, 20, 13, 3].map((at) => items[at]!.id),
    newId,
  });
  Object.assign(queries, transfers.queries);
  Object.assign(commands, transfers.commands);

  // Harga kirim at a Gudang (opened with `?store=warehouse`): a markup per category, and an
  // owner's price per line of a Kiriman sent from here. Each line at the part's average now.
  const markups = new Map<string, number>([['cat-lcd', 15]]);
  const linePrices = new Map<string, number>();
  const averageOf = (itemId: string): number | null => costed(itemId).fold.average;
  Object.assign(queries, {
    markups: () => {
      require(I.readCost);
      return page(
        categories
          .filter((category) => !category.archived)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((category) => ({
            categoryId: category.id,
            name: category.name,
            percent: markups.get(category.id) ?? null,
          })),
      );
    },
    shippingPrices: (input: Input) => {
      require(I.readCost);
      const transferId = String(input['transferId']);
      const transfer = (
        transfers.queries['getTransfer']!({ transferId }) as {
          rows: {
            direction: string;
            lines: { itemId: string; name: string; sent: number; arrived: number }[];
          }[];
        }
      ).rows[0];
      if (transfer === undefined || transfer.direction !== 'out') return page([]);
      return page(
        transfer.lines.map((line) => {
          // What a piece was worth as it left, whatever the shelf's average is now.
          const sent = movements.find(
            (m) => m.kind === 'sent' && m.useId === transferId && m.itemId === line.itemId,
          );
          const average =
            sent === undefined ? null : (costed(line.itemId).fold.at.get(sent.id) ?? null);
          const categoryId = find(line.itemId).categoryId;
          const percent = categoryId === null ? null : (markups.get(categoryId) ?? null);
          const setPrice = linePrices.get(`${transferId}:${line.itemId}`) ?? null;
          return {
            itemId: line.itemId,
            name: line.name,
            qty: line.sent,
            average,
            percent,
            setPrice,
            price: setPrice ?? (average === null ? null : shippingPrice(average, percent ?? 0)),
            arrived: line.arrived > 0,
          };
        }),
      );
    },
  });
  Object.assign(commands, {
    setMarkup: (input: Input) => {
      require(I.setShippingPrice);
      const categoryId = String(input['categoryId']);
      if (categoryOf(categoryId) === null) {
        throw INVENTORY_REFUSALS.refuse('categoryNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      if (input['percent'] === null) markups.delete(categoryId);
      else markups.set(categoryId, Number(input['percent']));
      return { categoryId, percent: input['percent'] };
    },
    priceTransferLine: (input: Input) => {
      require(I.setShippingPrice);
      const itemId = String(input['itemId']);
      const key = `${String(input['transferId'])}:${itemId}`;
      const line = transfers.sentLine(String(input['transferId']), itemId);
      // As the server prices an arrival: at the price set, or from what the part cost here.
      if (line.arrived > 0 && (linePrices.has(key) || averageOf(itemId) !== null)) {
        throw INVENTORY_REFUSALS.refuse('priceAfterArrival', { code: 'VALIDATION_FAILED' });
      }
      if (input['unitPrice'] === null) linePrices.delete(key);
      else linePrices.set(key, Number(input['unitPrice']));
      return { transferId: input['transferId'], itemId: input['itemId'] };
    },
  });

  // The store's stock opnames: one open, partly counted, and last month's approved one.
  const opnames = demoOpnames({
    now,
    category: categoryOf,
    storeId: DEMO_STORE_ID,
    actor,
    require,
    permissions: {
      count: I.count,
      manage: I.manageOpname,
      approve: I.approveOpname,
      readCost: I.readCost,
    },
    items: () => items,
    movements: () => movements,
    undecided: transfers.undecided,
    costOf: (movementId) => costs.get(movementId) ?? null,
    termsOf,
    record: (itemId, kind, qty, extra) => record(itemId, kind, qty, extra),
    owner: { userId: 'u-andi', name: 'Andi Pratama' },
    colleague: { userId: 'u-maria', name: 'Maria Kogoya' },
    newId,
    clock: clock.tick,
  });
  Object.assign(queries, opnames.queries);
  Object.assign(commands, opnames.commands);

  const runtime = {
    get userId() {
      return actor().userId;
    },
    query: (name: string, input: Input) => {
      try {
        require(I.read);
        return Promise.resolve(queries[name]!(input));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    run: (name: string, input: Input) => {
      // A command is all or none: what it did before a refusal is taken back.
      const before = {
        items: items.map((item) => ({ ...item })),
        categories: categories.map((category) => ({ ...category })),
        moved: movements.length,
      };
      importedPrices.length = 0;
      try {
        const result = commands[name]!(input);
        options.takePrices?.(importedPrices);
        options.notify();
        return Promise.resolve(result);
      } catch (error) {
        items.splice(0, items.length, ...before.items);
        categories.splice(0, categories.length, ...before.categories);
        movements.length = before.moved;
        return Promise.reject(error);
      }
    },
    hasPermission: (id: string) => actor().permissions.includes(id),
    colleagueHasPermission: () => false,
    limitOf: options.limitOf,
    roomOf: options.roomOf,
    newId: () => newId('new'),
    subscribe: options.subscribe,
    searchModels: options.searchModels,
    // The preview has no camera: a scan reads the Redmi 9 battery's barcode, so the flow can be tried.
    scanCode: () => Promise.resolve(DEMO_SCANNED_CODE),
    // No file picker in the preview: picking a file reads a made-up Olsera export.
    pickSpreadsheet: (purpose?: 'olsera' | 'opening' | 'statement') =>
      purpose === 'statement' && options.statementFile !== undefined
        ? options.statementFile()
        : Promise.resolve(
            purpose === 'opening' && options.openingSheet !== undefined
              ? options.openingSheet()
              : { name: DEMO_OLSERA_FILE, bytes: demoOlseraWorkbook() },
          ),
    now: clock.now,
    otherStores: transfers.otherStores,
    stockElsewhere: (itemIds: readonly string[]) => Promise.resolve(demoStockElsewhere(itemIds)),
    storeKind: () => Promise.resolve(demoStoreKind()),
    labelPrinter: options.labelPrinter ?? demoLabelPrinter(),
    capturePhoto: options.capturePhoto,
    readCountSheet: async (mediaId: string): Promise<CountSheetReadOutcome> => {
      sheetPhotos.add(mediaId);
      const read = opnames.readSheet();
      return read === null ? { kind: 'notYet' } : { kind: 'read', result: read };
    },
    loadPhoto: async (ref: { readonly mediaId: string }) => {
      if (!sheetPhotos.has(ref.mediaId) && options.photoUri !== undefined)
        return { kind: 'ready' as const, uri: options.photoUri(ref.mediaId) };
      const read = opnames.readSheet();
      return read === null
        ? { kind: 'unavailable' as const }
        : { kind: 'ready' as const, uri: demoSheetPicture(read) };
    },
    receiveDemoStock: (
      itemId: string,
      qty: number,
      source: { id: string; label: string },
      unitCost: number | null = null,
      more: { at?: number; id?: string } = {},
    ) => {
      const id = record(itemId, 'received', qty, {
        useKind: 'purchase_receipt',
        useId: source.id,
        useLabel: source.label,
        ...more,
      });
      if (unitCost !== null) setCost(id, unitCost);
      return id;
    },
    priceDemoStock: (
      movementId: string,
      cost: { readonly unitCost: number; readonly totalCost: number | null },
    ) => setCost(movementId, cost.unitCost, cost.totalCost),
    reverseDemoStock: (itemId: string, qty: number, source: { id: string; label: string }) => {
      if (!reversible(source.id, [{ itemId, qty }])) {
        throw INVENTORY_REFUSALS.refuse('stockMovedOn', { code: 'VALIDATION_FAILED' });
      }
      return record(itemId, 'reversed', -qty, {
        useKind: 'purchase_receipt',
        useId: source.id,
        useLabel: source.label,
      });
    },
    returnDemoStock: (
      direction: 'out' | StockOutcome,
      line: { itemId: string; qty: number; place: StockPlace },
      of: { id: string; label: string },
    ) => {
      if (direction === 'out') {
        record(line.itemId, 'sent', -line.qty, {
          useKind: 'supplier_return',
          useId: of.id,
          useLabel: of.label,
          place: line.place,
        });
        return;
      }
      record(line.itemId, 'received', line.qty, {
        useKind: RETURN_STOCK_SOURCE[direction],
        useId: of.id,
        useLabel: of.label,
        // A replacement is good stock; other parts go back where they were kept.
        place: direction === 'replaced' ? 'stock' : line.place,
      });
    },
    demoReversible: reversible,
    reverseDemoReturn: (
      outcome: StockOutcome,
      lines: readonly { itemId: string; qty: number; place?: 'rusak' }[],
      of: { id: string; label: string },
    ) => {
      if (!reversible(of.id, lines)) {
        throw INVENTORY_REFUSALS.refuse('stockMovedOn', { code: 'VALIDATION_FAILED' });
      }
      for (const { itemId, qty, place } of lines) {
        record(itemId, 'reversed', -qty, {
          useKind: RETURN_STOCK_SOURCE[outcome],
          useId: of.id,
          useLabel: of.label,
          place: place ?? 'stock',
        });
      }
    },
    seedDemoRusak: ({
      itemId,
      qty,
      at,
      note,
      ticket,
    }: Parameters<DemoInventoryRuntime['seedDemoRusak']>[0]) =>
      record(itemId, 'put_back', qty, {
        at,
        note,
        place: 'rusak',
        rusakCause: 'supplier',
        useKind: ticket === null ? null : 'repair_ticket',
        useId: ticket?.id ?? null,
        useLabel: ticket?.label ?? null,
      }),
    // As `supplierFaultStock`; the made-up store does not hold the other stores' deliveries.
    demoCostOfUse: (useId: string): number | null => {
      const ids = new Set(usedOn(useId).map((m) => m.itemId));
      return [...ids].reduce<number | null>((total, itemId) => {
        const { own, fold } = costed(itemId);
        const { cost } = costOnUse(ofUse(own), fold, useId);
        return total === null || cost === null ? null : total + cost;
      }, 0);
    },
    demoSupplierFaults: (): readonly SupplierFaultStock[] =>
      items
        .filter((item) => (item.consignedBy ?? null) === null)
        .flatMap((item) => {
          const own = movements.filter((m) => m.itemId === item.id);
          const lots = own.filter(
            (m) => m.place === 'rusak' && m.rusakCause === 'supplier' && m.qty > 0,
          );
          if (lots.length === 0) return [];
          return [
            {
              item: row(item),
              lots,
              moves: own.flatMap((m) => {
                const undone =
                  own.some(
                    (r) =>
                      r.useId === m.useId &&
                      (r.kind === 'reversed' ||
                        r.useKind === 'transfer_cancel' ||
                        (m.useKind === 'transfer_cancel' && r.kind === 'sent')),
                  ) ||
                  // A cancelled return's pieces never left: both its moves name its number.
                  ((m.useKind === 'supplier_return' || m.useKind === 'return_cancelled') &&
                    own.some((r) => r.useKind === 'return_cancelled' && r.useLabel === m.useLabel));
                const qty = undone ? 0 : placeQty(m, 'rusak');
                const kind = lots.includes(m)
                  ? ('lot' as const)
                  : m.kind === 'sent' && m.useKind === 'supplier_return'
                    ? ('return' as const)
                    : ('other' as const);
                return qty === 0 ? [] : [{ id: m.id, at: m.at, qty, kind }];
              }),
              deliveries: own.flatMap((m) =>
                m.kind === 'received' && m.useKind === 'purchase_receipt' && m.useId !== null
                  ? [{ receiptId: m.useId, at: m.at }]
                  : [],
              ),
              elsewhere: [],
            },
          ];
        }),
    demoSalesOfClaims: salesOfClaims,
    demoCostOf: (movementId: string) => costs.get(movementId) ?? null,
    demoLoweredCounts: [lowered],
    demoIntoRusak: intoRusak,
    demoOftenFaulty: oftenFaulty,
    demoProductOf: (itemId: string) => items.find((p) => p.id === itemId)?.productId ?? null,
    sellDemoStock: (itemId: string, qty: number, sale: { id: string; label: string }) => {
      // As the sale: Jasa leaves no stock.
      if (categoryOf(find(itemId).categoryId)?.service === true) return;
      record(itemId, 'sold', -qty, { useKind: 'sale', useId: sale.id, useLabel: sale.label });
    },
    takeBackDemoStock: (
      line: { itemId: string; qty: number; damaged: boolean; cause: RusakCause | null },
      sale: { id: string; label: string },
      reason: string,
    ) => {
      // As the return: Jasa brings nothing back.
      const item = items.find((p) => p.id === line.itemId);
      if (item === undefined || categoryOf(item.categoryId)?.service === true) return;
      const id = record(item.id, 'sold', line.qty, {
        useKind: 'sale',
        useId: sale.id,
        useLabel: sale.label,
        place: line.damaged ? 'rusak' : 'stock',
        rusakCause: line.cause,
        note: reason,
      });
      if (line.damaged) intoRusak.push(id);
    },
    demoItem: (itemId: string) => {
      const item = items.find((p) => p.id === itemId);
      return item === undefined
        ? null
        : {
            name: item.name,
            archived: item.archived,
            cost: costed(itemId).fold.average,
            onHand: onHand(itemId),
            pack: item.pack ?? null,
          };
    },
    demoListed: () =>
      items
        .filter((p) => !p.archived)
        .map(({ id, name, categoryId }) => ({ id, name, categoryId }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    demoItemDocuments: () =>
      items.map((item) => itemDocument({ ...item, fits: fitsLine(item.models) })),
    demoPriced: (id: string) => {
      const under = items.filter((p) => p.id === id || p.productId === id);
      return under.length === 0 ? null : { archived: under.every((p) => p.archived) };
    },
    demoIsCategory: (categoryId: string) => categories.some((c) => c.id === categoryId),
    demoItemName: (itemId: string) => find(itemId).name,
    demoItemNamed: (prefix: string) => {
      const item = items.find((p) => p.name.startsWith(prefix));
      return item === undefined ? null : { id: item.id, name: item.name, onHand: onHand(item.id) };
    },
    demoConsignment: {
      ownerOf: (itemId) => items.find((p) => p.id === itemId)?.consignedBy ?? null,
      nameSuppliers: (list) => {
        consignors = list;
      },
      itemsOf: (supplierId) =>
        items
          .filter((p) => p.consignedBy === supplierId)
          .map((p) => ({
            itemId: p.id,
            name: p.name,
            onHand: onHand(p.id),
            rusak: inPlace(p.id, 'rusak'),
            payout: termsOf(p.id).at(-1)?.payout ?? 0,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      entries: (supplierId) =>
        [...consignment.keys()].flatMap((itemId) => {
          const { own, fold } = costed(itemId);
          return own.flatMap(({ id, at, kind }) =>
            (fold.owed.get(id) ?? [])
              .filter((part) => part.supplierId === supplierId)
              .map(({ pieces, amount }) => ({
                itemId,
                at,
                missing: kind === 'counted',
                pieces,
                amount,
              })),
          );
        }),
      move: (direction, line, visit) => {
        if (direction === 'in') {
          record(line.itemId, 'received', line.qty, {
            useKind: 'consignment_receipt',
            useId: visit.id,
            useLabel: visit.label,
          });
          return;
        }
        if (inPlace(line.itemId, line.place) < line.qty) {
          const refusal = line.place === 'rusak' ? 'moreThanInRusak' : 'moreThanInStock';
          throw INVENTORY_REFUSALS.refuse(refusal, { code: 'VALIDATION_FAILED' });
        }
        record(line.itemId, 'sent', -line.qty, {
          useKind: 'consignment_return',
          useId: visit.id,
          useLabel: visit.label,
          place: line.place,
        });
      },
    } satisfies DemoConsignment,
    demoIsService: (itemId: string) =>
      categoryOf(items.find((p) => p.id === itemId)?.categoryId ?? null)?.service === true,
    demoIsNew: (itemId: string) =>
      addedItems.has(itemId) || DEMO_UNPRICED.has(items.find((p) => p.id === itemId)?.name ?? ''),
    demoIntoRusakFor: (useId: string) =>
      movements.some((m) => m.useId === useId && m.kind === 'put_back' && m.place === 'rusak'),
    demoTakenFor: (itemId: string, useId: string) =>
      movements.some((m) => m.itemId === itemId && m.useId === useId && m.kind === 'taken'),
    demoAddedParts: () =>
      items
        .filter((p) => addedItems.has(p.id) && !p.archived)
        .filter((p) => !row(p).service)
        .map((p) => ({ ...row(p), cost: costed(p.id).fold.average })),
    demoCategoryOf: (itemId: string) =>
      items.find((p) => p.id === itemId || p.productId === itemId)?.categoryId ?? null,
    demoCategories: () =>
      categories
        .filter((c) => !c.archived)
        .map((c) => ({ id: c.id, name: c.name, service: c.service })),
    swapDemoStock: (
      itemId: string,
      qty: number,
      claim: {
        id: string;
        label: string;
        saleId: string;
        cause: RusakCause | null;
        reason: string;
      },
    ) => {
      salesOfClaims.set(claim.id, claim.saleId);
      intoRusak.push(
        record(itemId, 'sold', qty, {
          useKind: 'warranty',
          useId: claim.id,
          useLabel: claim.label,
          place: 'rusak',
          fromPlace: 'stock',
          rusakCause: claim.cause,
          note: claim.reason,
        }),
      );
    },
    setDemoReorderSupplies: (
      read: () => readonly ReorderSupply[],
      places: () => readonly ReorderPlace[],
    ) => {
      supplies = read;
      supplierPlaces = places;
    },
  };
  return runtime as unknown as DemoInventoryRuntime;
}

/**
 * Stok di toko lain in the preview: the other demo stores hold a few of each part, made up from
 * the part's id so a part always shows the same, and some parts none at one store.
 */
function demoStockElsewhere(itemIds: readonly string[]): StockElsewhereOutcome {
  const seed = (id: string) => [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return {
    kind: 'listed',
    res: {
      stores: DEMO_OTHER_STORES.map((store, index) => ({
        id: store.id,
        name: store.name,
        kind: 'kind' in store ? store.kind : 'store',
        items: itemIds.map((itemId) => {
          const onHand = (seed(itemId) + index * 3) % 6;
          // About one part in three has lain still where it is.
          return { itemId, onHand, asked: 0, idle: onHand > 0 && (seed(itemId) + index) % 3 === 0 };
        }),
      })),
    },
  };
}
