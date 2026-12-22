// The sales module in memory, for the preview and the screen harnesses: the business's price
// categories and item sell prices as a shop might set them. Commands change what the screens read and refuse what the
// real module refuses for what is recorded (demo-rules.ts).
import { DomainError } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';

import type { ApprovalSubject } from '../approvals/kinds.js';
import { DEMO_ACCESSORY_PRICES, DEMO_SERVICES } from '../inventory/demo-services.js';
import type { RusakCause } from '../inventory/constants.js';
import { DEPOSIT_DOCUMENT_KIND } from '../money/constants.js';
import {
  DAY_MS,
  DEFAULT_BON_DAYS,
  DEFAULT_CASH_ROUNDING,
  OPENING_BON_DOCUMENT_KIND,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
} from './constants.js';
import type { CustomerKtpRow } from './customers.js';
import {
  judgeBuyerTerms,
  judgeCheckout,
  judgeClaim,
  judgeItemCategory,
  judgePaket,
  judgePriceRules,
  judgePrices,
  judgeQuote,
  judgeSale,
  judgeSaleCancel,
  judgeSaleReturn,
  type DemoSalesBook,
} from './demo-rules.js';
import { isNik } from './ktp.js';
import { learnedItems, orderWordKey } from './order-words.js';
import { checkoutCartOf } from './applier.js';
import { checkCategoryList, SALES_REFUSALS, staleCategories } from './rules.js';
import { paketSaving, paketsSaving, type PaketItem, type SalePaket } from './paket.js';
import {
  priceCategoriesBasisOf,
  type CategoryPrice,
  type LostCartRow,
  type PaketRow,
  type PriceCategoryRow,
  type DaySaleRow,
  type SaleRef,
  type SaleRow,
} from './queries.js';
import { quoteStatus, quoteStepRefusal } from './machine.js';
import type { QuoteDetail, QuoteRow } from './quotes.js';
import { underUmum } from './pricing.js';
import { normalizePhone, sameCustomer } from '../repair/contact.js';
import { canonicalJson } from '../shared/canonical-json.js';
import { returnAmount, saleSubjectOf } from './returns.js';
import { saleAllows, saleStage } from './machine.js';

type Input = Readonly<Record<string, unknown>>;

/** A return made offline before its days ran out that reached the server after: Perlu dicek lists it. */
export const DEMO_LATE_RETURN_ID = '01920000-0000-7000-8000-00000000a7e1';
const HOUR = 60 * 60 * 1000;

/** A recorded demo sale as Riwayat lists it. */
function dayRow(sale: SaleRow): DaySaleRow {
  return {
    id: sale.id,
    saleNumber: sale.saleNumber,
    soldAt: sale.soldAt,
    customerName: sale.customerName,
    sellerName: sale.sellerName,
    total: sale.total,
    pieces: sale.pieces,
    itemNames: sale.lines.map((line) => line.name),
    cancelled: sale.cancelled !== null,
    returned: sale.returnedAmount,
    exchanged: sale.returns.length > 0 && sale.returns.every((row) => row.exchange !== null),
  };
}

export interface DemoSalesDeps {
  /** The business, whose id Umum carries. */
  readonly tenantId: string;
  readonly hasPermission: (id: string) => boolean;
  /** The product an item is an option of: an option sells at the product's prices. */
  readonly productOf?: ((itemId: string) => string | null) | undefined;
  readonly notify: () => void;
  /** Up to what the acting person may do something; null for no limit, 0 for not at all. */
  readonly limitOf?: ((permission: string) => number | null) | undefined;
  /** An item as a sale reads it; null for one the store does not have. */
  readonly item?:
    ((itemId: string) => { readonly name: string; readonly archived: boolean } | null) | undefined;
  /** An item, or a product by its options, as a price is set on it. */
  readonly priced?: DemoSalesBook['priced'] | undefined;
  readonly isItemCategory?: DemoSalesBook['isItemCategory'] | undefined;
  readonly approvedDiscounts?: DemoSalesBook['approvedDiscounts'] | undefined;
  readonly countedSince?: DemoSalesBook['countedSince'] | undefined;
  /** Refuses, as Kas does, what the sale is paid with. */
  readonly judgePayments?:
    ((payments: DemoSale['payments'], customerId: string | null) => void) | undefined;
  /** Customers added at the till, kept where Servisan reads them too. */
  readonly added?: DemoCustomer[] | undefined;
  /** Pieces a return or cancel brings back: to stock, or to Rusak when damaged. */
  readonly takeBack?:
    | ((
        line: {
          readonly itemId: string;
          readonly qty: number;
          readonly damaged: boolean;
          readonly cause: RusakCause | null;
        },
        sale: { readonly id: string; readonly label: string },
      ) => void)
    | undefined;
  /** The store's customers, for the sale's customer pick. */
  readonly customers?: (() => readonly DemoCustomer[]) | undefined;
  /** The record a customer recorded twice was joined into; null while it stands. */
  readonly joinedInto?: ((customerId: string) => string | null) | undefined;
  /** A sale's pieces out of stock and its money into the drawer. */
  readonly sell?: ((sale: DemoSale) => void) | undefined;
  /** Refuses what a cancel or a return takes off a sale's bill, before the sale changes. */
  readonly judgeReduction?:
    ((sale: { id: string; saleNumber: string; total: number }) => void) | undefined;
  /**
   * A cancelled or returned sale's charge taken off by `total`, so its payments read as money to
   * give back.
   */
  readonly cancel?: ((sale: { id: string; saleNumber: string; total: number }) => void) | undefined;
  /**
   * "Tukar barang": `taken` off the sale the pieces came from, and `moved` of what was paid of it
   * paying the new sale.
   */
  readonly exchange?:
    | ((exchange: {
        readonly from: SaleRef;
        readonly to: SaleRef;
        readonly taken: number;
        readonly moved: number;
      }) => void)
    | undefined;
  /** An item's name, as a sale line and a customer's purchases on Pelanggan keep it. */
  readonly itemName?: ((itemId: string) => string) | undefined;
  /** Who is signed in, as the sale names its seller. */
  readonly sellerName?: (() => string) | undefined;
  /** The demo's clock, as a sale stamps its time and Riwayat finds its day. */
  readonly now?: (() => number) | undefined;
  /** What a sale still owes in Kas, as bon owed counts it. */
  readonly owedOn?: ((saleId: string) => number) | undefined;
  /** What a customer's servisan still owe in Kas, beside bon on Pelanggan. */
  readonly repairOwed?: ((customerId: string) => number) | undefined;
  /** Money a regular left with the store before the preview ("Titipan"), taken in cash. */
  readonly openDeposit?: ((deposit: { customerId: string; amount: number }) => void) | undefined;
  /** What a customer left with the store as a deposit ("Titipan") and has not spent. */
  readonly depositOf?: ((records: readonly string[]) => number) | undefined;
  /** A reseller's bon from before the preview, charged in Kas as the sale would have been. */
  readonly openBon?: ((sale: DemoOpeningBon) => void) | undefined;
  /** Titipan entered on "Mulai menggunakan Bolusi", as Kas keeps them (cancelled ones too). */
  readonly openedDeposits?:
    | (() => readonly {
        readonly id: string;
        readonly customerId: string;
        readonly amount: number;
        readonly note: string | null;
        readonly recordedAt: number;
        readonly voidedAt: number | null;
      }[])
    | undefined;
  /** A bon entered on "Mulai menggunakan Bolusi" charged in Kas, or taken off when cancelled. */
  readonly openingBonCharge?:
    ((bon: { id: string; amount: number; cancelled: boolean }) => void) | undefined;
  /** The first item named with `prefix`, with its stock, for the cart a phone lost. */
  readonly itemNamed?:
    | ((
        prefix: string,
      ) => { readonly id: string; readonly name: string; readonly onHand: number } | null)
    | undefined;
  /** A cart paid by QR whose phone lost it: its payment in Kas, as Xendit's would be. */
  readonly paidCart?: ((cart: LostCartRow) => void) | undefined;
  /** An item's category, for its warranty. */
  readonly categoryOf?: ((itemId: string) => string | null) | undefined;
  /** Whether an item is Jasa, sold with no stock. */
  readonly isService?: ((itemId: string) => boolean) | undefined;
  /** Whether an item was added during the preview: it starts with no prices. */
  readonly isNew?: ((itemId: string) => boolean) | undefined;
  /** The item categories, for Garansi. */
  readonly categories?:
    (() => readonly { readonly id: string; readonly name: string }[]) | undefined;
  /** A warranty swap's stock: new pieces out, the faulty ones into Rusak. */
  readonly swap?:
    ((itemId: string, qty: number, claim: { id: string; label: string }) => void) | undefined;
}

/** An item of each category, to show what a percent under Umum comes to. */
const DEMO_RULE_EXAMPLES: Readonly<Record<string, string>> = {
  'cat-lcd': 'LCD Redmi Note 10 + frame',
  'cat-bat': 'Baterai Oppo A5s',
  'cat-con': 'Konektor cas Samsung A12',
  'cat-tg': 'Tempered glass iPhone 13',
  'cat-chg': 'Charger Samsung 25W',
  'cat-case': 'Softcase iPhone 13 Hitam',
};

/** What the preview's regular left with the store ("Titipan"). */
export const DEMO_DEPOSIT = 150_000;

/** The cart a phone lost after its customer paid by QR. */
export const DEMO_LOST_CART_ID = 's-paid-demo';

export interface DemoOpeningBon {
  readonly id: string;
  readonly saleNumber: string;
  readonly customerId: string;
  readonly total: number;
  readonly soldAt: number;
}

export interface DemoCustomer {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly createdAt: number;
  /** Servisan they brought in, and the last one's day (Pelanggan). */
  readonly repairs?: number | undefined;
  readonly lastRepairAt?: number | undefined;
}

export interface DemoSale {
  readonly id: string;
  readonly saleNumber: string;
  readonly total: number;
  readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
  readonly payments: readonly {
    readonly account: string;
    readonly amount: number;
    readonly tendered?: number | null | undefined;
    readonly depositOf?: string | undefined;
  }[];
}

interface DraftRow {
  readonly id?: string;
  readonly name: string;
  readonly bonLimit: number;
  readonly bonDays?: number;
}

/** An Umum price an imported list names: the business's, or this store's own. */
export interface DemoImportedPrice {
  readonly itemId: string;
  readonly price: number;
  readonly own: boolean;
}

export function demoSalesPort(deps: DemoSalesDeps): {
  query: (name: string, input: Input) => Promise<{ rows: readonly unknown[]; nextCursor: null }>;
  run: (name: string, input: Input) => Promise<unknown>;
  /** A cancel's or return's sale and pieces by name, as the real approval kinds read them. */
  subject: (input: Input) => ApprovalSubject | null;
  /** Whether this cart was rung up, cancelled since or not. */
  rungUp: (saleId: string) => boolean;
  /** Whether a cart was opened under this id for a QR payment, which money may then name. */
  readonly openedCart: (id: string) => boolean;
  readonly openingBonStands: (bonId: string) => boolean;
  /** A customer's records, all of one number: who Titipan is kept for. None without a number. */
  readonly depositorsWith: (customerId: string) => readonly string[];
  /** A standing sale's total and what came back from it; null once cancelled or unknown. */
  standing: (saleId: string) => { readonly total: number; readonly returned: number } | null;
  /** What asked-for pieces are worth now; null when they cannot come back. */
  returnable: (input: Input) => number | null;
  /** The customer a sale or an opening bon is for, as its money document names them. */
  customerOf: (documentId: string) => string | null;
  /** Keeps the Umum prices an imported list names: the business's, and this store's own. */
  takePrices: (prices: readonly DemoImportedPrice[]) => void;
} {
  let categories: PriceCategoryRow[] = [
    {
      id: deps.tenantId,
      name: 'Umum',
      isUmum: true,
      bonLimit: 0,
      bonDays: DEFAULT_BON_DAYS,
      savedAt: 1,
    },
    {
      id: 'c-reseller',
      name: 'Reseller',
      isUmum: false,
      bonLimit: 2_000_000,
      bonDays: DEFAULT_BON_DAYS,
      savedAt: 1,
    },
    {
      id: 'c-grosir',
      name: 'Grosir',
      isUmum: false,
      bonLimit: 5_000_000,
      bonDays: 14,
      savedAt: 1,
    },
  ];
  /** Every price category there ever was: a price left on one taken off can still be cleared. */
  const everListed = new Set(categories.map((row) => row.id));
  let minted = 0;
  let sales = 0;
  // Bon entered on "Mulai menggunakan Bolusi", cancelled ones kept.
  const openingBons: {
    id: string;
    customerId: string;
    amount: number;
    dueOn: number;
    note: string | null;
    recordedAt: number;
    voidedAt: number | null;
  }[] = [];
  // Carts opened for a QR payment, with the number their sale will carry.
  const checkouts = new Map<
    string,
    {
      readonly saleNumber: string;
      readonly total: number;
      readonly customerId: string | null;
      readonly cart: Record<string, unknown> | null;
    }
  >();
  // Sales rung up, as the `sale` query reads them.
  const recorded = new Map<string, SaleRow>();
  // Warranty days by item category: glass a week, chargers a month, cases none.
  let roundingStep: number = DEFAULT_CASH_ROUNDING;
  const warranties = new Map<string, number>([
    ['cat-tg', 7],
    ['cat-chg', 30],
  ]);
  // Under Umum by `item category:price category`: Grosir buys chargers 10% under.
  const priceRules = new Map<string, number>([['cat-chg:c-grosir', 10]]);
  const warrantyOf = (itemId: string): number => {
    const category = deps.categoryOf?.(itemId) ?? null;
    return category === null ? 0 : (warranties.get(category) ?? 0);
  };
  /** Quotes written in this preview ("Penawaran"), as written; what became of them is read. */
  const quotes = new Map<
    string,
    Omit<QuoteDetail, 'status' | 'pieces' | 'lines'> & {
      lines: { itemId: string; name: string; qty: number; unitPrice: number }[];
    }
  >();
  let quoteCount = 0;
  const quoteNow = (now: number, id: string): QuoteDetail | null => {
    const quote = quotes.get(id);
    if (quote === undefined) return null;
    return {
      ...quote,
      pieces: quote.lines.reduce((sum, line) => sum + line.qty, 0),
      status: quoteStatus(quote, now),
      lines: quote.lines.map((line) => ({
        ...line,
        onHand:
          deps.isService?.(line.itemId) === true
            ? null
            : (deps.itemNamed?.(line.name)?.onHand ?? null),
      })),
    };
  };
  /** A quote's price for an item while it holds for this sale, else null. */
  const quotedPrice = (quoteId: unknown, saleId: unknown, itemId: string): number | null => {
    const quote = typeof quoteId === 'string' ? quotes.get(quoteId) : undefined;
    if (quote === undefined || quote.cancelledAt !== null) return null;
    if (quote.saleId !== null && quote.saleId !== saleId) return null;
    if ((deps.now ?? Date.now)() > quote.validUntil) return null;
    return quote.lines.find((line) => line.itemId === itemId)?.unitPrice ?? null;
  };
  /** Buyers' words matched in this preview ("Isi dari pesan"), oldest first. */
  const learnedWords: { said: string; itemId: string; customerId: string | null }[] = [];
  /** Customers added at the till, before the demo's own. */
  const added = deps.added ?? [];
  /** Every customer the store knows, one row a record: a servisan of theirs says it best. */
  const everyone = (): DemoCustomer[] => {
    const known = deps.customers?.() ?? [];
    return [...added.filter((one) => !known.some((row) => row.id === one.id)), ...known];
  };
  const keptOf = (customerId: string): string => deps.joinedInto?.(customerId) ?? customerId;
  const recordsOf = (customerId: string): readonly DemoCustomer[] =>
    everyone().filter((one) => keptOf(one.id) === keptOf(customerId));
  const joinedTo = (customerId: string) =>
    recordsOf(customerId)
      .filter((one) => one.id !== keptOf(customerId))
      .map(({ id, name, phone }) => ({ id, name, phone }));
  /** Categories and own bon limits set in this preview, over the demo's own. */
  const categorySet = new Map<string, string>();
  const bonSet = new Map<string, number | null>();
  /** Sales rung up to a named customer in this preview, newest last. */
  const sold: {
    id: string;
    customerId: string;
    saleNumber: string;
    total: number;
    pieces: number;
    soldAt: number;
    items: string[];
  }[] = [];
  /** Every third customer with a number buys at Reseller, as a shop's regular resellers would. */
  const demoCategoryOf = (customerId: string): string => {
    const known = added.some((one) => one.id === customerId)
      ? undefined
      : deps.customers?.().find((one) => one.id === customerId);
    // One with no number, or added at the till just now, buys at Umum.
    if (known === undefined || known.phone === null) return deps.tenantId;
    let hash = 0;
    for (const char of customerId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    return hash % 3 === 0 ? 'c-reseller' : deps.tenantId;
  };
  /** A customer whose category was taken off the list buys at Umum. */
  const categoryOf = (customerId: string): string => {
    const set = categorySet.get(customerId) ?? demoCategoryOf(customerId);
    return categories.some((row) => row.id === set) ? set : deps.tenantId;
  };
  const bonLimitOf = (customerId: string): number =>
    bonSet.get(customerId) ??
    (categories.find((row) => row.id === categoryOf(customerId)) ?? categories[0]!).bonLimit;
  const book: DemoSalesBook = {
    get now() {
      return (deps.now ?? Date.now)();
    },
    holds: deps.hasPermission,
    limitOf: deps.limitOf ?? (() => null),
    item: (itemId) => (deps.item === undefined ? { archived: false } : deps.item(itemId)),
    priced: (id) => (deps.priced === undefined ? { archived: false } : deps.priced(id)),
    priceCategory: (id) =>
      categories.some((row) => row.id === id) ? 'listed' : everListed.has(id) ? 'off' : null,
    isItemCategory: deps.isItemCategory ?? (() => true),
    buyer: (customerId) => {
      const found = everyone().find((row) => row.id === customerId);
      return found === undefined ? null : { phone: found.phone, bonLimit: bonLimitOf(customerId) };
    },
    approvedDiscounts: deps.approvedDiscounts ?? (() => []),
    countedSince: deps.countedSince ?? (() => false),
  };
  // Sell prices by `item:category`: the business's list, and this store's own.
  const list = new Map<string, number>();
  const store = new Map<string, number>();
  const seeded = new Set<string>();
  const key = (itemId: string, categoryId: string): string => `${itemId}:${categoryId}`;
  /** An item first asked about gets a shop's prices: Umum, Reseller lower, Grosir following Umum. */
  const seed = (itemId: string): void => {
    if (seeded.has(itemId)) return;
    seeded.add(itemId);
    if (deps.isNew?.(itemId) === true) return;
    let hash = 0;
    for (const char of itemId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    const service = DEMO_SERVICES[itemId];
    // A service has one price for everyone.
    if (service !== undefined) {
      list.set(key(itemId, deps.tenantId), service);
      return;
    }
    // Accessories a supplier leaves on Titip jual sell for a little over their harga setor.
    const accessory = DEMO_ACCESSORY_PRICES[itemId];
    if (accessory !== undefined) {
      list.set(key(itemId, deps.tenantId), accessory);
      list.set(key(itemId, 'c-reseller'), Math.round((accessory * 0.9) / 1_000) * 1_000);
      return;
    }
    const umum = 150_000 + (hash % 30) * 10_000;
    list.set(key(itemId, deps.tenantId), umum);
    list.set(key(itemId, 'c-reseller'), umum - 20_000);
    // Some items cost a little more in this store.
    if (hash % 3 === 0) store.set(key(itemId, deps.tenantId), umum + 10_000);
  };
  /** An option's prices are its product's, seeded once for all; one joined later keeps its own. */
  const seedFor = (itemId: string): void => {
    const product = deps.productOf?.(itemId) ?? null;
    seed(product === null || deps.isNew?.(product) === true ? itemId : product);
  };
  const pricesOf = (itemId: string): CategoryPrice[] => {
    const product = deps.productOf?.(itemId) ?? null;
    seedFor(itemId);
    const of = (prices: Map<string, number>, categoryId: string): number | undefined =>
      prices.get(key(itemId, categoryId)) ??
      (product === null ? undefined : prices.get(key(product, categoryId)));
    const own = (categoryId: string): number | null =>
      of(store, categoryId) ?? of(list, categoryId) ?? null;
    const umum = own(deps.tenantId);
    const ofProduct = (categoryId: string): number | null =>
      product === null
        ? null
        : (store.get(key(product, categoryId)) ?? list.get(key(product, categoryId)) ?? null);
    const productUmum = ofProduct(deps.tenantId);
    return categories.map((category) => {
      const price = own(category.id);
      const percent =
        priceRules.get(key(deps.categoryOf?.(itemId) ?? deps.tenantId, category.id)) ?? null;
      const following = (from: number | null): number | null =>
        from === null || percent === null ? from : underUmum(from, percent);
      return {
        categoryId: category.id,
        price: price ?? following(umum),
        listPrice: of(list, category.id) ?? null,
        storePrice: of(store, category.id) ?? null,
        fromUmum: price === null && percent === null && !category.isUmum && umum !== null,
        rulePercent: percent,
        optionList: product === null ? null : (list.get(key(itemId, category.id)) ?? null),
        optionStore: product === null ? null : (store.get(key(itemId, category.id)) ?? null),
        productPrice: ofProduct(category.id) ?? following(productUmum),
      };
    });
  };
  const takePrices = (prices: readonly DemoImportedPrice[]): void => {
    for (const own of [false, true]) {
      const permission = own ? SALES_PERMISSION.setStorePrices : SALES_PERMISSION.setPrices;
      if (prices.some((one) => one.own === own) && !deps.hasPermission(permission)) {
        throw new DomainError('PERMISSION_DENIED');
      }
    }
    for (const { itemId, price, own } of prices) {
      seedFor(itemId);
      (own ? store : list).set(key(itemId, deps.tenantId), price);
    }
  };
  const setPrices = (
    into: Map<string, number>,
    permission: string,
    rows: readonly { itemId: string; categoryId: string; price: number | null }[],
  ): Promise<unknown> => {
    if (!deps.hasPermission(permission)) {
      return Promise.reject(new DomainError('PERMISSION_DENIED'));
    }
    judgePrices(book, rows);
    for (const row of rows) {
      seedFor(row.itemId);
      if (row.price === null) into.delete(key(row.itemId, row.categoryId));
      else into.set(key(row.itemId, row.categoryId), row.price);
    }
    deps.notify();
    return Promise.resolve({});
  };
  // Each demo reseller took Rp 350.000 of goods on bon twelve days ago and has not paid it yet;
  // the longest-standing one took it forty days ago, so it is past its 30 days. The others' are a
  // day after they became a customer when that is later, and never after now.
  const bonNow = (deps.now ?? Date.now)();
  const openedAt = bonNow - 12 * DAY_MS;
  const longAgo = bonNow - 40 * DAY_MS;
  (deps.customers?.() ?? [])
    .filter((row) => demoCategoryOf(row.id) === 'c-reseller')
    .sort((a, b) => a.createdAt - b.createdAt)
    .forEach((row, n) => {
      const bon: DemoOpeningBon = {
        id: `s-bon-${row.id}`,
        saleNumber: `J-DEMO-B${String(n + 1)}`,
        customerId: row.id,
        total: 350_000,
        soldAt:
          n === 0 ? longAgo : Math.min(bonNow - 60_000, Math.max(openedAt, row.createdAt + DAY_MS)),
      };
      sold.push({ ...bon, pieces: 10, items: ['Tempered glass 9H'] });
      recorded.set(bon.id, {
        id: bon.id,
        saleNumber: bon.saleNumber,
        customerId: row.id,
        customerName: row.name,
        customerPhone: row.phone,
        categoryId: 'c-reseller',
        total: bon.total,
        discount: 0,
        discountReason: null,
        rounding: 0,
        pakets: [],
        bon: bon.total,
        pieces: 10,
        soldBy: 'u-siti',
        sellerName: 'Siti',
        soldAt: bon.soldAt,
        settled: true,
        settledAt: bon.soldAt,
        cancelled: null,
        lines: [
          {
            itemId: 'demo-tempered-9h',
            name: 'Tempered glass 9H',
            qty: 10,
            unitPrice: 35_000,
            returned: 0,
            warrantyDays: 0,
            service: false,
          },
        ],
        returns: [],
        returnedAmount: 0,
        claims: [],
        exchangedFrom: null,
      });
      deps.openBon?.(bon);
    });
  // The longest-standing customer at Umum with a number left Rp 150.000 with the store, to buy
  // from as they need.
  const depositor = (deps.customers?.() ?? [])
    .filter((row) => demoCategoryOf(row.id) !== 'c-reseller' && (row.phone ?? '') !== '')
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (depositor !== undefined) {
    deps.openDeposit?.({ customerId: depositor.id, amount: DEMO_DEPOSIT });
  }
  // A cart a phone lost after its customer paid by QR 25 minutes ago: a tempered glass and a
  // charger, at Umum.
  const lostCart = ((): LostCartRow | null => {
    const picked = ['Tempered glass 9D', 'Charger Xiaomi']
      .map((prefix) => deps.itemNamed?.(prefix) ?? null)
      .filter((item) => item !== null);
    if (picked.length < 2) return null;
    const umumOf = (itemId: string): number =>
      pricesOf(itemId).find((price) => price.categoryId === deps.tenantId)?.price ?? 0;
    const total = picked.reduce((sum, item) => sum + umumOf(item.id), 0);
    return {
      id: DEMO_LOST_CART_ID,
      saleNumber: 'J-DEMO-Q1',
      total,
      paid: total,
      customer: null,
      lines: picked.map((item) => ({
        itemId: item.id,
        name: item.name,
        qty: 1,
        onHand: item.onHand,
      })),
      discount: null,
      quoteId: null,
      openedByName: 'Rina',
      paidAt: bonNow - 25 * 60_000,
    };
  })();
  if (lostCart !== null) {
    checkouts.set(lostCart.id, { ...lostCart, customerId: null, cart: null });
    deps.paidCart?.(lostCart);
  }

  // "Link pesanan": the longest-standing reseller with a number has a link, and ordered from it
  // this morning: glass and chargers, to be sent, waiting in Pesanan for the counter. Seeded on the
  // first read, once the preview's customers are all there.
  const orderLinks = new Map<string, string>();
  /** Each customer's kept KTPs, newest first. */
  const ktps = new Map<string, readonly CustomerKtpRow[]>();
  let linkSeeded = false;
  const seedLinkOrder = (): void => {
    if (linkSeeded) return;
    linkSeeded = true;
    const customers = deps.customers?.() ?? [];
    // One whose name no other customer shares, so searching Pelanggan by it finds them.
    const named = (name: string) => customers.filter((row) => row.name === name).length;
    const linkReseller = customers
      .filter(
        (row) =>
          (row.phone ?? '') !== '' && categoryOf(row.id) === 'c-reseller' && named(row.name) === 1,
      )
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (linkReseller !== undefined) {
      orderLinks.set(linkReseller.id, 'K7M2Q9XA4BRS');
      const ordered = ['Tempered glass 9D', 'Charger Xiaomi']
        .map((prefix) => deps.itemNamed?.(prefix) ?? null)
        .filter((item) => item !== null)
        .map((item, n) => ({
          itemId: item.id,
          name: item.name,
          qty: n === 0 ? 10 : 2,
          unitPrice:
            pricesOf(item.id).find((price) => price.categoryId === 'c-reseller')?.price ??
            pricesOf(item.id).find((price) => price.categoryId === deps.tenantId)?.price ??
            0,
        }));
      if (ordered.length > 0) {
        quoteCount += 1;
        quotes.set('q-demo-link', {
          id: 'q-demo-link',
          quoteNumber: `P-DEMO-${String(quoteCount).padStart(4, '0')}`,
          customerId: linkReseller.id,
          customerName: linkReseller.name,
          customerPhone: linkReseller.phone,
          origin: 'link',
          total: ordered.reduce((sum, line) => sum + line.qty * line.unitPrice, 0),
          validUntil: bonNow + 3 * DAY_MS,
          writtenAt: bonNow - 40 * 60_000,
          writtenByName: null,
          agreedAt: null,
          cancelledAt: null,
          saleId: null,
          saleNumber: null,
          categoryId: 'c-reseller',
          discount: 0,
          discountReason: null,
          pakets: [],
          note: 'Tolong dikirim sore ini ya, ke konter depan pasar.',
          delivery: 'delivery',
          cancelReason: null,
          lines: ordered,
        });
      }
    }
  };

  // "Paket": a new phone's glass and case together, Rp 10.000 under the two at Umum.
  const pakets = new Map<string, PaketRow>();
  ((): void => {
    const picked = ['Tempered glass 9D', 'Softcase']
      .map((prefix) => deps.itemNamed?.(prefix) ?? null)
      .filter((item) => item !== null);
    if (picked.length < 2) return;
    const umum = picked.reduce(
      (sum, item) =>
        sum + (pricesOf(item.id).find((price) => price.categoryId === deps.tenantId)?.price ?? 0),
      0,
    );
    pakets.set('paket-hp-baru', {
      id: 'paket-hp-baru',
      name: 'Paket HP baru',
      items: picked.map((item) => ({
        itemId: item.id,
        qty: 1,
        name: item.name,
        onHand: item.onHand,
      })),
      price: umum - 10_000,
      archived: false,
    });
  })();
  /** A paket's items with their stock now. */
  const paketRow = (paket: PaketRow): PaketRow => ({
    ...paket,
    items: paket.items.map((item) => {
      const now = deps.itemNamed?.(item.name) ?? null;
      return {
        ...item,
        onHand: deps.isService?.(item.itemId) === true ? null : (now?.onHand ?? item.onHand),
      };
    }),
  });

  type LineBack = {
    readonly itemId: string;
    readonly qty: number;
    readonly damaged: boolean;
    readonly cause?: RusakCause | null;
  };
  /** The sale pieces come back to and what they are worth, once the rules let them. */
  const judgeBack = (input: Input, forGoods: boolean) => {
    const sale = recorded.get(String(input['saleId']));
    const lines = input['lines'] as readonly LineBack[];
    if (
      sale === undefined ||
      !saleAllows(
        saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }),
        'return',
      )
    ) {
      throw new DomainError('VALIDATION_FAILED');
    }
    const before = new Map(sale.lines.map((line) => [line.itemId, line.returned]));
    const amount = returnAmount(sale, before, lines, roundingStep, sale.returnedAmount);
    judgeSaleReturn(book, sale, amount, forGoods);
    if (!forGoods) deps.judgeReduction?.({ ...sale, total: amount });
    return { sale, lines, amount };
  };
  /** Pieces off a recorded sale, for a return or an exchange. */
  const takeBack = (
    input: Input,
    exchange: SaleRef | null,
  ): { sale: SaleRow; amount: number; returnId: string } => {
    const { sale, lines, amount } = judgeBack(input, exchange !== null);
    for (const line of lines) {
      deps.takeBack?.(
        { ...line, cause: line.cause ?? null },
        { id: sale.id, label: sale.saleNumber },
      );
    }
    const returnId = `return-${sale.id}-${String(sale.returns.length + 1)}`;
    recorded.set(sale.id, {
      ...sale,
      lines: sale.lines.map((line) => ({
        ...line,
        returned: line.returned + (lines.find((one) => one.itemId === line.itemId)?.qty ?? 0),
      })),
      returns: [
        ...sale.returns,
        {
          id: returnId,
          at: (deps.now ?? Date.now)(),
          byName: deps.sellerName?.() ?? null,
          askedByName: null,
          reason: String(input['reason']),
          amount,
          exchange,
          lines: lines.map((line) => ({
            ...line,
            name: sale.lines.find((one) => one.itemId === line.itemId)?.name ?? '',
          })),
        },
      ],
      returnedAmount: sale.returnedAmount + amount,
    });
    return { sale, amount, returnId };
  };

  /**
   * "Tukar barang": the new goods sold, then the old pieces back, their worth paying what the new
   * sale's own payments and bon left.
   */
  const exchange = async (back: Input, sale: Input): Promise<unknown> => {
    judgeBack(back, true);
    const sold = (await port.run('recordSale', sale)) as {
      saleId: string;
      saleNumber: string;
      total: number;
    };
    const ref = { saleId: sold.saleId, saleNumber: sold.saleNumber };
    const taken = takeBack(back, ref);
    const from = { saleId: taken.sale.id, saleNumber: taken.sale.saleNumber };
    recorded.set(sold.saleId, { ...recorded.get(sold.saleId)!, exchangedFrom: from });
    const moved = Math.max(0, (deps.owedOn?.(sold.saleId) ?? 0) - Number(sale['bon'] ?? 0));
    deps.exchange?.({ from, to: ref, taken: taken.amount, moved });
    deps.notify();
    return { ...sold, left: Math.max(0, -(deps.owedOn?.(from.saleId) ?? 0)) };
  };

  const port: ReturnType<typeof demoSalesPort> = {
    takePrices,
    customerOf: (documentId) =>
      recorded.get(documentId)?.customerId ??
      openingBons.find((bon) => bon.id === documentId)?.customerId ??
      null,
    subject: (input) => {
      const sale = recorded.get(String(input['saleId']));
      if (sale === undefined) return null;
      const asked = Array.isArray(input['lines'])
        ? (input['lines'] as { itemId: string; qty: number; damaged?: boolean }[])
        : [];
      return saleSubjectOf(sale.saleNumber, sale.lines, asked, {
        customer: sale.customerName,
        owed: sale.bon,
      });
    },
    rungUp: (saleId) => recorded.has(saleId),
    openedCart: (id) => checkouts.has(id),
    openingBonStands: (bonId) =>
      openingBons.some((bon) => bon.id === bonId && bon.voidedAt === null),
    depositorsWith: (customerId) => {
      const phone = book.buyer(customerId)?.phone ?? '';
      if (phone.trim() === '') return [];
      return everyone()
        .filter((row) => row.phone === phone)
        .map((row) => row.id);
    },
    standing: (saleId) => {
      const sale = recorded.get(saleId);
      return sale === undefined || sale.cancelled !== null
        ? null
        : { total: sale.total, returned: sale.returnedAmount };
    },
    returnable: (input) => {
      const sale = recorded.get(String(input['saleId']));
      const lines = input['lines'] as readonly LineBack[];
      if (sale === undefined || sale.cancelled !== null) return null;
      const fits = lines.every((back) => {
        const sold = sale.lines.find((line) => line.itemId === back.itemId);
        return sold !== undefined && sold.returned + back.qty <= sold.qty;
      });
      if (!fits) return null;
      const before = new Map(sale.lines.map((line) => [line.itemId, line.returned]));
      return returnAmount(sale, before, lines, roundingStep, sale.returnedAmount);
    },
    query: (name, input) => {
      seedLinkOrder();
      if (name === 'priceCategories')
        return Promise.resolve({ rows: categories, nextCursor: null });
      if (name === 'quotes') {
        const now = Number(input['now']);
        const rows: QuoteRow[] = [...quotes.keys()]
          .map((id) => quoteNow(now, id)!)
          .sort((a, b) => b.writtenAt - a.writtenAt)
          .map((quote): QuoteRow => ({
            id: quote.id,
            quoteNumber: quote.quoteNumber,
            customerId: quote.customerId,
            customerName: quote.customerName,
            customerPhone: quote.customerPhone,
            origin: quote.origin,
            total: quote.total,
            pieces: quote.pieces,
            validUntil: quote.validUntil,
            writtenAt: quote.writtenAt,
            writtenByName: quote.writtenByName,
            agreedAt: quote.agreedAt,
            cancelledAt: quote.cancelledAt,
            saleId: quote.saleId,
            saleNumber: quote.saleNumber,
            status: quote.status,
          }));
        return Promise.resolve({ rows, nextCursor: null });
      }
      if (name === 'quote') {
        const now = Number(input['now']);
        const id =
          typeof input['quoteId'] === 'string'
            ? input['quoteId']
            : [...quotes.values()].find((quote) => quote.quoteNumber === input['quoteNumber'])?.id;
        const quote = id === undefined ? null : quoteNow(now, id);
        return Promise.resolve({ rows: quote === null ? [] : [quote], nextCursor: null });
      }
      if (name === 'itemPrices') {
        const itemIds = input['itemIds'] as readonly string[];
        return Promise.resolve({
          rows: itemIds.map((itemId) => ({ itemId, prices: pricesOf(itemId) })),
          nextCursor: null,
        });
      }
      if (name === 'resellerPricesSet') {
        const others = categories.filter((one) => !one.isUmum);
        const ruled = [...priceRules.keys()];
        const set =
          others.length > 0 &&
          others.every(
            ({ id }) =>
              ruled.some((one) => one.endsWith(key('', id))) ||
              [...list.keys(), ...store.keys()].some((one) => one.endsWith(key('', id))),
          );
        return Promise.resolve({ rows: [{ set }], nextCursor: null });
      }
      if (name === 'priceRules') {
        return Promise.resolve({
          rows: (deps.categories?.() ?? [])
            .map((category, n) => ({
              itemCategoryId: category.id,
              name: category.name,
              service: category.id === 'cat-jasa',
              items: 4 + n * 7,
              percents: new Map(
                categories.flatMap((one) => {
                  const percent = priceRules.get(key(category.id, one.id));
                  return percent === undefined ? [] : [[one.id, percent] as const];
                }),
              ),
              example: {
                name: DEMO_RULE_EXAMPLES[category.id] ?? category.name,
                umum: 45_000 + n * 60_000,
              },
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          nextCursor: null,
        });
      }
      if (name === 'priceRuleCosts') {
        return Promise.resolve({
          // A few of the first category's items leave little room under Umum.
          rows: (deps.categories?.() ?? []).slice(0, 1).map((category) => ({
            itemCategoryId: category.id,
            belowFrom: [
              { name: 'LCD Oppo A16', percent: 12 },
              { name: 'LCD Vivo Y12', percent: 18 },
            ],
          })),
          nextCursor: null,
        });
      }
      if (name === 'openingCustomers') {
        const people = everyone();
        const person = (id: string) => people.find((row) => row.id === id);
        const bons = openingBons.map((bon) => ({
          kind: 'bon' as const,
          id: bon.id,
          customerId: bon.customerId,
          name: person(bon.customerId)?.name ?? '',
          phone: person(bon.customerId)?.phone ?? null,
          amount: bon.amount,
          left: bon.voidedAt === null ? (deps.owedOn?.(bon.id) ?? bon.amount) : 0,
          dueOn: bon.dueOn,
          note: bon.note,
          recordedAt: bon.recordedAt,
          voidedAt: bon.voidedAt,
        }));
        const deposits = (deps.openedDeposits?.() ?? []).map((row) => ({
          kind: 'deposit' as const,
          id: row.id,
          customerId: row.customerId,
          name: person(row.customerId)?.name ?? '',
          phone: person(row.customerId)?.phone ?? null,
          amount: row.amount,
          left: row.voidedAt === null ? Math.max(0, deps.depositOf?.([row.customerId]) ?? 0) : 0,
          dueOn: null,
          note: row.note,
          recordedAt: row.recordedAt,
          voidedAt: row.voidedAt,
        }));
        return Promise.resolve({
          rows: [...bons, ...deposits].sort((a, b) => b.recordedAt - a.recordedAt),
          nextCursor: null,
        });
      }
      if (name === 'saleCustomers') {
        const text = String(input['text'] ?? '').toLowerCase();
        const digits = /^[\d\s+()-]+$/.test(text) ? text.replace(/\D/g, '') : '';
        const all = everyone().sort((a, b) => b.createdAt - a.createdAt);
        const found = all.filter(
          (row) =>
            text === '' ||
            row.name.toLowerCase().includes(text) ||
            (row.phone ?? '').includes(text) ||
            (digits !== '' && (row.phone ?? '').replace(/\D/g, '').includes(digits)),
        );
        return Promise.resolve({
          rows: [...new Set(found.map((row) => keptOf(row.id)))]
            .slice(0, Number(input['limit'] ?? 20))
            .flatMap((id) => {
              const row = all.find((one) => one.id === id);
              return row === undefined
                ? []
                : [
                    {
                      id,
                      name: row.name,
                      phone: row.phone,
                      joined: joinedTo(id),
                      categoryId: categoryOf(id),
                    },
                  ];
            }),
          nextCursor: null,
        });
      }
      if (name === 'daySales') {
        const from = Number(input['from']);
        const to = Number(input['to']);
        return Promise.resolve({
          rows: [...recorded.values()]
            .filter((sale) => sale.soldAt >= from && sale.soldAt < to)
            .sort((a, b) => b.soldAt - a.soldAt)
            .map(dayRow),
          nextCursor: null,
        });
      }
      if (name === 'findSales') {
        const words = String(input['text']).toLowerCase().split(/\s+/).filter(Boolean);
        const said = (row: DaySaleRow): string =>
          [row.saleNumber, row.customerName ?? '', String(row.total), ...row.itemNames]
            .join(' ')
            .toLowerCase();
        return Promise.resolve({
          rows: [...recorded.values()]
            .map(dayRow)
            .filter((row) => words.every((word) => said(row).includes(word)))
            .sort((a, b) => b.soldAt - a.soldAt)
            .slice(0, Number(input['limit'] ?? 200)),
          nextCursor: null,
        });
      }
      const nameOf = (customerId: string): string =>
        everyone().find((one) => one.id === customerId)?.name ?? '';
      // Bon still owed on this customer's sales: what Kas says each sale owes, so paying it
      // back from Pelanggan or Kas lowers it.
      const owedOn = (saleId: string): number =>
        deps.owedOn === undefined
          ? (recorded.get(saleId)?.bon ?? 0)
          : Math.max(0, deps.owedOn(saleId));
      const openBon = (customerId: string) =>
        sold.filter(
          (sale) =>
            sale.customerId !== null &&
            keptOf(sale.customerId) === keptOf(customerId) &&
            owedOn(sale.id) > 0,
        );
      const bonOwedOf = (customerId: string): number =>
        openBon(customerId).reduce((sum, sale) => sum + owedOn(sale.id), 0);
      const now = input['now'] === undefined ? null : Number(input['now']);
      const termsOf = (customerId: string) => {
        const categoryId = categoryOf(customerId);
        const ownBonLimit = bonSet.get(customerId) ?? null;
        const category = categories.find((row) => row.id === categoryId) ?? categories[0]!;
        return {
          customerId,
          categoryId,
          ownBonLimit,
          bonLimit: ownBonLimit ?? category.bonLimit,
          bonOwed: bonOwedOf(customerId),
          bonDays: category.bonDays,
          bonOverdue:
            now === null
              ? 0
              : openBon(customerId)
                  .filter((sale) => sale.soldAt + category.bonDays * DAY_MS <= now)
                  .reduce((sum, sale) => sum + owedOn(sale.id), 0),
          bonDueAt:
            openBon(customerId).length === 0
              ? null
              : Math.min(
                  ...openBon(customerId).map((sale) => sale.soldAt + category.bonDays * DAY_MS),
                ),
          deposit: Math.max(
            0,
            deps.depositOf?.([customerId, ...recordsOf(customerId).map((one) => one.id)]) ?? 0,
          ),
        };
      };
      if (name === 'customers') {
        const kept = everyone().filter((row) => keptOf(row.id) === row.id);
        const rows = kept.map((row) => {
          const mine = recordsOf(row.id);
          const bought = sold.filter((sale) => mine.some((one) => one.id === sale.customerId));
          return {
            id: row.id,
            name: row.name,
            phone: row.phone,
            categoryId: termsOf(row.id).categoryId,
            bonOwed: termsOf(row.id).bonOwed,
            owed: mine.reduce(
              (sum, one) => sum + (deps.repairOwed?.(one.id) ?? 0),
              termsOf(row.id).bonOwed,
            ),
            joined: joinedTo(row.id),
            bonLimit: termsOf(row.id).bonLimit,
            deposit: termsOf(row.id).deposit,
            repairs: mine.reduce((sum, one) => sum + (one.repairs ?? 0), 0),
            purchases: bought.length,
            lastAt: Math.max(
              row.createdAt,
              ...mine.map((one) => one.lastRepairAt ?? 0),
              ...bought.map((sale) => sale.soldAt),
            ),
          };
        });
        rows.sort((a, b) => b.lastAt - a.lastAt);
        return Promise.resolve({ rows, nextCursor: null });
      }
      if (name === 'customerTerms') {
        const ids = input['customerIds'] as readonly string[];
        return Promise.resolve({
          rows: ids.map((customerId) => termsOf(customerId)),
          nextCursor: null,
        });
      }
      if (name === 'lostCarts') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const rows =
          lostCart === null ||
          recorded.has(lostCart.id) ||
          lostCart.paidAt > Number(input['paidBefore'])
            ? []
            : [lostCart];
        return Promise.resolve({ rows, nextCursor: null });
      }
      if (name === 'arrivedLate') {
        if (!deps.hasPermission(SALES_PERMISSION.read)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const now = deps.now?.() ?? Date.now();
        const rows = (input['returnIds'] as readonly string[]).includes(DEMO_LATE_RETURN_ID)
          ? [
              {
                id: DEMO_LATE_RETURN_ID,
                kind: 'return',
                saleId: 's-demo-late-return',
                saleNumber: 'J-K7Q-0019',
                itemName: null,
                at: now - 30 * HOUR,
                deadline: now - 20 * HOUR,
                byName: 'Siti Rahayu',
              },
            ]
          : [];
        return Promise.resolve({ rows, nextCursor: null });
      }
      if (name === 'bonOverdue') {
        const owing = new Set(sold.map((sale) => sale.customerId));
        return Promise.resolve({
          rows: [...owing]
            .flatMap((customerId) => {
              if (customerId === null) return [];
              const terms = termsOf(customerId);
              return terms.bonOverdue > 0 && terms.bonDueAt !== null
                ? [
                    {
                      customerId,
                      name: nameOf(customerId),
                      bonOverdue: terms.bonOverdue,
                      bonDueAt: terms.bonDueAt,
                    },
                  ]
                : [];
            })
            .sort((a, b) => a.bonDueAt - b.bonDueAt),
          nextCursor: null,
        });
      }
      if (name === 'bonOverLimit') {
        const owing = new Set(sold.map((sale) => sale.customerId));
        return Promise.resolve({
          rows: [...owing]
            .map((customerId) => ({
              customerId,
              name: customerId === null ? '' : nameOf(customerId),
              bonOwed: bonOwedOf(customerId),
              bonLimit: termsOf(customerId).bonLimit,
            }))
            .filter((row) => row.bonOwed > row.bonLimit),
          nextCursor: null,
        });
      }
      if (name === 'customer') {
        const row = everyone().find((one) => one.id === keptOf(String(input['customerId'])));
        return Promise.resolve({
          rows:
            row === undefined
              ? []
              : [
                  {
                    ...termsOf(row.id),
                    id: row.id,
                    name: row.name,
                    phone: row.phone,
                    createdAt: row.createdAt,
                    updatedBy: null,
                    updatedAt: null,
                    orderCode: orderLinks.get(row.id) ?? null,
                    joined: joinedTo(row.id),
                    ktpAt: ktps.get(row.id)?.[0]?.recordedAt ?? null,
                  },
                ],
          nextCursor: null,
        });
      }
      if (name === 'customerKtp') {
        if (!deps.hasPermission(SALES_PERMISSION.readKtp)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        return Promise.resolve({
          rows: ktps.get(String(input['customerId'])) ?? [],
          nextCursor: null,
        });
      }
      if (name === 'customerBons') {
        const customerId = String(input['customerId']);
        return Promise.resolve({
          rows: [
            ...sold
              .filter(
                (sale) =>
                  sale.customerId !== null && keptOf(sale.customerId) === keptOf(customerId),
              )
              .map((sale) => ({
                documentKind: SALES_DOCUMENT_KIND,
                documentId: sale.id,
                dueOn: null,
              })),
            ...openingBons
              .filter((bon) => bon.customerId === customerId)
              .map((bon) => ({
                documentKind: OPENING_BON_DOCUMENT_KIND,
                documentId: bon.id,
                dueOn: bon.dueOn,
              })),
            { documentKind: DEPOSIT_DOCUMENT_KIND, documentId: customerId, dueOn: null },
          ],
          nextCursor: null,
        });
      }
      if (name === 'customerSales') {
        return Promise.resolve({
          rows: sold
            .filter(
              (sale) =>
                sale.customerId !== null &&
                keptOf(sale.customerId) === keptOf(String(input['customerId'])),
            )
            .reverse(),
          nextCursor: null,
        });
      }
      if (name === 'sale') {
        const sale = recorded.get(String(input['saleId']));
        return Promise.resolve({
          rows:
            sale === undefined
              ? []
              : [
                  {
                    ...sale,
                    lines: sale.lines.map((line) => ({
                      ...line,
                      warrantyDays: warrantyOf(line.itemId),
                    })),
                  },
                ],
          nextCursor: null,
        });
      }
      if (name === 'pakets') {
        return Promise.resolve({
          rows: [...pakets.values()]
            .filter((paket) => input['withArchived'] === true || !paket.archived)
            .map(paketRow)
            .sort((a, b) => a.name.localeCompare(b.name)),
          nextCursor: null,
        });
      }
      if (name === 'cashRounding') {
        return Promise.resolve({ rows: [{ step: roundingStep }], nextCursor: null });
      }
      if (name === 'warranties') {
        return Promise.resolve({
          rows: (deps.categories?.() ?? [])
            .map((category) => ({
              categoryId: category.id,
              name: category.name,
              days: warranties.get(category.id) ?? 0,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          nextCursor: null,
        });
      }
      if (name === 'orderWords') {
        const keys = new Set((input['said'] as string[]).map(orderWordKey));
        const customerId = (input['customerId'] as string | null) ?? null;
        return Promise.resolve({
          rows: [
            ...learnedItems(
              learnedWords.filter(
                (row) => keys.has(row.said) && book.item(row.itemId)?.archived === false,
              ),
              customerId,
            ).values(),
          ],
          nextCursor: null,
        });
      }
      if (name === 'saleByNumber') {
        const wanted = String(input['saleNumber']).trim().toUpperCase();
        const sale = [...recorded.values()].find((one) => one.saleNumber === wanted);
        return Promise.resolve({
          rows: sale === undefined ? [] : [dayRow(sale)],
          nextCursor: null,
        });
      }
      if (name === 'saleItems') {
        return Promise.resolve({
          rows: (input['itemIds'] as readonly string[]).flatMap((id) => {
            const item = deps.item?.(id) ?? null;
            return item === null ? [] : [{ id, ...item, service: deps.isService?.(id) ?? false }];
          }),
          nextCursor: null,
        });
      }
      if (name === 'saleCheckout') {
        const id = String(input['checkoutId']);
        const opened = checkouts.get(id);
        return Promise.resolve({
          rows: opened === undefined ? [] : [{ id, ...opened }],
          nextCursor: null,
        });
      }
      if (name === 'nextSaleNumber') {
        return Promise.resolve({
          rows: [{ saleNumber: `J-DEMO-${String(sales + 1)}` }],
          nextCursor: null,
        });
      }
      if (name === 'nextQuoteNumber') {
        return Promise.resolve({
          rows: [{ quoteNumber: `P-DEMO-${String(quoteCount + 1).padStart(4, '0')}` }],
          nextCursor: null,
        });
      }
      return Promise.reject(new Error(`demo sales: no query ${name}`));
    },
    run: (name, input) => {
      seedLinkOrder();
      if (name === 'recordOpeningBon') {
        const customerId = String(input['customerId']);
        judgeBuyerTerms(book, customerId, true);
        // One number is one customer, however often they were written down.
        const same = port.depositorsWith(customerId);
        if (openingBons.some((bon) => bon.voidedAt === null && same.includes(bon.customerId))) {
          return Promise.reject(SALES_REFUSALS.refuse('openingBonTwice'));
        }
        const bon = {
          id: `ob-${String(openingBons.length + 1)}`,
          customerId,
          amount: Number(input['amount']),
          dueOn: Number(input['dueOn']),
          note: (input['note'] as string | null | undefined) ?? null,
          recordedAt: (deps.now?.() ?? Date.now()) + openingBons.length,
          voidedAt: null,
        };
        openingBons.push(bon);
        deps.openingBonCharge?.({ id: bon.id, amount: bon.amount, cancelled: false });
        deps.notify();
        return Promise.resolve({ bonId: bon.id });
      }
      if (name === 'voidOpeningBon') {
        const bon = openingBons.find((row) => row.id === input['bonId'] && row.voidedAt === null);
        if (bon === undefined) return Promise.reject(SALES_REFUSALS.refuse('openingBonNotFound'));
        if ((deps.owedOn?.(bon.id) ?? bon.amount) !== bon.amount) {
          return Promise.reject(SALES_REFUSALS.refuse('openingBonPaid'));
        }
        bon.voidedAt = deps.now?.() ?? Date.now();
        deps.openingBonCharge?.({ id: bon.id, amount: bon.amount, cancelled: true });
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'learnOrderWords') {
        const customerId = (input['customerId'] as string | null) ?? null;
        const lines = input['lines'] as { said: string; itemId: string }[];
        if (lines.some((line) => book.item(line.itemId) === null)) {
          throw SALES_REFUSALS.refuse('itemNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        for (const line of lines) {
          learnedWords.push({ said: orderWordKey(line.said), itemId: line.itemId, customerId });
        }
        return Promise.resolve(null);
      }
      if (name === 'setCustomerCategory') {
        if (!deps.hasPermission(SALES_PERMISSION.setCustomerCategory)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const categoryId = input['categoryId'] as string | null;
        judgeBuyerTerms(book, String(input['customerId']), categoryId !== null);
        // Umum is given as null, never by its id.
        if (
          categoryId !== null &&
          (categoryId === deps.tenantId || !categories.some((row) => row.id === categoryId))
        ) {
          throw SALES_REFUSALS.refuse('categoryNotFound', { code: 'VALIDATION_FAILED' });
        }
        categorySet.set(input['customerId'] as string, categoryId ?? deps.tenantId);
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'keepCustomerKtp') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        judgeBuyerTerms(book, String(input['customerId']), false);
        if (!isNik(String(input['nik']))) return Promise.reject(SALES_REFUSALS.refuse('wrongNik'));
        const customerId = input['customerId'] as string;
        const before = ktps.get(customerId) ?? [];
        ktps.set(customerId, [
          {
            id: `ktp-${customerId}-${String(before.length)}`,
            nik: input['nik'] as string,
            name: input['name'] as string,
            photo: input['photo'] as MediaRef,
            recordedBy: 'u-demo',
            recordedByName: deps.sellerName?.() ?? null,
            recordedAt: (deps.now ?? Date.now)(),
          },
          ...before,
        ]);
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'setOrderLink') {
        if (!deps.hasPermission(SALES_PERMISSION.setCustomerCategory)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const customerId = input['customerId'] as string;
        judgeBuyerTerms(book, customerId, input['on'] === true);
        let code: string | null = null;
        if (input['on'] === true) {
          const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
          code = Array.from({ length: 12 }, () => letters[Math.floor(Math.random() * 32)]).join('');
          orderLinks.set(customerId, code);
        } else {
          orderLinks.delete(customerId);
        }
        deps.notify();
        return Promise.resolve({ code });
      }
      if (name === 'setCustomerBonLimit') {
        if (!deps.hasPermission(SALES_PERMISSION.setBonLimit)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        judgeBuyerTerms(book, String(input['customerId']), Number(input['bonLimit'] ?? 0) > 0);
        bonSet.set(input['customerId'] as string, input['bonLimit'] as number | null);
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'addSaleCustomer') {
        const typed = {
          name: String(input['name']).trim(),
          phone: normalizePhone(String(input['phone'] ?? '')),
        };
        const found = everyone().find((row) => sameCustomer(row, typed));
        if (found !== undefined) {
          return Promise.resolve({ customerId: keptOf(found.id) });
        }
        const customer = {
          id: `cust-new-${String(added.length + 1)}`,
          ...typed,
          createdAt: deps.now?.() ?? Date.now(),
        };
        added.push(customer);
        deps.notify();
        return Promise.resolve({ customerId: customer.id });
      }
      const grossOf = (): number => {
        const customerId = input['customerId'] as string | null;
        const categoryId = customerId === null ? deps.tenantId : categoryOf(customerId);
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        return lines.reduce(
          (sum, line) =>
            sum +
            line.qty *
              (quotedPrice(input['quoteId'], input['saleId'] ?? input['checkoutId'], line.itemId) ??
                pricesOf(line.itemId).find((price) => price.categoryId === categoryId)?.price ??
                0),
          0,
        );
      };
      const discountOf = (): { amount: number; reason: string } | null =>
        (input['discount'] as { amount: number; reason: string } | null | undefined) ?? null;
      const paketsOf = (): (SalePaket & { items: PaketItem[] })[] => {
        const customerId = input['customerId'] as string | null;
        const categoryId = customerId === null ? deps.tenantId : categoryOf(customerId);
        const priceOf = (itemId: string): number | null =>
          pricesOf(itemId).find((price) => price.categoryId === categoryId)?.price ?? null;
        return (
          (input['pakets'] as readonly { paketId: string; count: number }[] | undefined) ?? []
        ).flatMap(({ paketId, count }) => {
          const paket = pakets.get(paketId);
          const saving = paket === undefined ? null : paketSaving(paket, priceOf);
          return paket === undefined || saving === null
            ? []
            : [{ paketId, name: paket.name, count, saving, items: [...paket.items] }];
        });
      };
      const totalOf = (): number =>
        grossOf() - paketsSaving(paketsOf()) - (discountOf()?.amount ?? 0);
      if (name === 'writeQuote') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const customerId = input['customerId'] as string;
        const customer = everyone().find((row) => row.id === customerId);
        const categoryId = categoryOf(customerId);
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        const id = input['quoteId'] as string;
        const discount = discountOf()?.amount ?? 0;
        judgeQuote(
          book,
          {
            id,
            customerId,
            itemIds: lines.map((line) => line.itemId),
            discount,
            gross: totalOf() + discount,
          },
          Number(input['validUntil']),
        );
        quoteCount += 1;
        const quoteNumber = `P-DEMO-${String(quoteCount).padStart(4, '0')}`;
        const total = totalOf();
        const at = (deps.now ?? Date.now)();
        quotes.set(id, {
          id,
          quoteNumber,
          customerId,
          customerName: customer?.name ?? '',
          customerPhone: customer?.phone ?? null,
          origin: 'store',
          total,
          validUntil: Number(input['validUntil']),
          writtenAt: at,
          writtenByName: deps.sellerName?.() ?? null,
          agreedAt: null,
          cancelledAt: null,
          saleId: null,
          saleNumber: null,
          categoryId,
          discount: discountOf()?.amount ?? 0,
          discountReason: discountOf()?.reason ?? null,
          pakets: paketsOf().map((paket) => ({
            paketId: paket.paketId,
            name: paket.name,
            count: paket.count,
            saving: paket.saving,
          })),
          note: (input['note'] as string | null) ?? null,
          delivery: null,
          cancelReason: null,
          lines: lines.map((line) => ({
            itemId: line.itemId,
            name: deps.itemName?.(line.itemId) ?? line.itemId,
            qty: line.qty,
            unitPrice:
              pricesOf(line.itemId).find((price) => price.categoryId === categoryId)?.price ?? 0,
          })),
        });
        deps.notify();
        return Promise.resolve({ quoteId: id, quoteNumber, total });
      }
      if (name === 'cancelQuote') {
        const quote = quotes.get(input['quoteId'] as string);
        if (quote === undefined) return Promise.reject(new DomainError('ENTITY_NOT_FOUND'));
        const refusal = quoteStepRefusal('cancel', quoteNow((deps.now ?? Date.now)(), quote.id)!);
        if (refusal !== null) return Promise.reject(SALES_REFUSALS.refuse(refusal));
        quotes.set(quote.id, {
          ...quote,
          cancelledAt: (deps.now ?? Date.now)(),
          cancelReason: input['reason'] as string,
        });
        deps.notify();
        return Promise.resolve({ quoteId: quote.id });
      }
      if (name === 'recordEmptiedCart') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        return Promise.resolve({});
      }
      if (name === 'openCheckout') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const id = input['checkoutId'] as string;
        const opened = checkouts.get(id);
        const total = totalOf();
        const customerId = input['customerId'] as string | null;
        const cart = checkoutCartOf({
          lines: [...(input['lines'] as readonly PaketItem[])],
          discount: discountOf(),
          quoteId: input['quoteId'] as string | null | undefined,
        });
        const same =
          opened?.total === total &&
          opened.customerId === customerId &&
          canonicalJson(opened.cart) === canonicalJson(cart);
        if (!same) judgeCheckout(recorded.has(id), total, -(deps.owedOn?.(id) ?? 0));
        if (opened === undefined) sales += 1;
        const saleNumber = opened?.saleNumber ?? `J-DEMO-${String(sales)}`;
        checkouts.set(id, { saleNumber, total, customerId, cart });
        return Promise.resolve({ saleNumber, total });
      }
      if (name === 'cancelSale') {
        const sale = recorded.get(String(input['saleId']));
        if (
          sale === undefined ||
          !saleAllows(
            saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }),
            'cancel',
          )
        ) {
          return Promise.reject(new DomainError('VALIDATION_FAILED'));
        }
        judgeSaleCancel(book, sale);
        deps.judgeReduction?.({ ...sale, total: sale.total - sale.returnedAmount });
        for (const line of sale.lines) {
          if (line.qty === line.returned) continue;
          deps.takeBack?.(
            { itemId: line.itemId, qty: line.qty - line.returned, damaged: false, cause: null },
            { id: sale.id, label: sale.saleNumber },
          );
        }
        deps.cancel?.({
          id: sale.id,
          saleNumber: sale.saleNumber,
          total: sale.total - sale.returnedAmount,
        });
        recorded.set(sale.id, {
          ...sale,
          cancelled: {
            at: (deps.now ?? Date.now)(),
            byName: deps.sellerName?.() ?? null,
            reason: String(input['reason']),
          },
        });
        deps.notify();
        return Promise.resolve({ saleId: sale.id });
      }
      if (name === 'setPaket') {
        if (!deps.hasPermission(SALES_PERMISSION.setPrices)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const paketId = (input['paketId'] as string | null) ?? `paket-${String(pakets.size + 1)}`;
        const items = input['items'] as readonly { itemId: string; qty: number }[];
        judgePaket(
          book,
          items.map((item) => item.itemId),
          input['archived'] === true,
        );
        pakets.set(paketId, {
          id: paketId,
          name: String(input['name']).trim(),
          items: items.map((item) => ({
            ...item,
            name: deps.itemName?.(item.itemId) ?? item.itemId,
            onHand: null,
          })),
          price: Number(input['price']),
          archived: input['archived'] === true,
        });
        deps.notify();
        return Promise.resolve({ paketId });
      }
      if (name === 'setCashRounding') {
        if (!deps.hasPermission(SALES_PERMISSION.setStorePrices)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        roundingStep = Number(input['step']);
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'setPriceRules') {
        if (!deps.hasPermission(SALES_PERMISSION.setPrices)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const rules = input['rules'] as readonly {
          itemCategoryId: string;
          rules: readonly { categoryId: string; percent: number | null }[];
        }[];
        for (const one of rules) {
          judgePriceRules(book, deps.tenantId, one.itemCategoryId, one.rules);
        }
        for (const one of rules) {
          for (const { categoryId, percent } of one.rules) {
            if (percent === null) priceRules.delete(key(one.itemCategoryId, categoryId));
            else priceRules.set(key(one.itemCategoryId, categoryId), percent);
          }
        }
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'setWarranties') {
        if (!deps.hasPermission(SALES_PERMISSION.setPrices)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const set = input['warranties'] as readonly { categoryId: string; days: number | null }[];
        for (const one of set) judgeItemCategory(book, one.categoryId);
        for (const one of set) {
          warranties.set(one.categoryId, one.days ?? 0);
        }
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'claimWarranty') {
        const sale = recorded.get(String(input['saleId']));
        const itemId = String(input['itemId']);
        const qty = Number(input['qty']);
        const line = sale?.lines.find((one) => one.itemId === itemId);
        if (
          sale === undefined ||
          !saleAllows(
            saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }),
            'claimWarranty',
          ) ||
          line === undefined ||
          qty > line.qty - line.returned
        ) {
          return Promise.reject(new DomainError('VALIDATION_FAILED'));
        }
        judgeClaim(book, sale, warrantyOf(itemId));
        const claimId = `claim-${sale.id}-${String(sale.claims.length + 1)}`;
        deps.swap?.(itemId, qty, { id: claimId, label: sale.saleNumber });
        recorded.set(sale.id, {
          ...sale,
          claims: [
            ...sale.claims,
            {
              id: claimId,
              at: (deps.now ?? Date.now)(),
              byName: deps.sellerName?.() ?? null,
              reason: String(input['reason']),
              itemId,
              name: line.name,
              qty,
            },
          ],
        });
        deps.notify();
        return Promise.resolve({ claimId });
      }
      if (name === 'returnSale') {
        const back = takeBack(input, null);
        deps.cancel?.({ id: back.sale.id, saleNumber: back.sale.saleNumber, total: back.amount });
        deps.notify();
        return Promise.resolve({ returnId: back.returnId, amount: back.amount });
      }
      if (name === 'exchangeSale') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        return exchange(input['back'] as Input, input['sale'] as Input);
      }
      if (name === 'recordSale') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        const rounding = Number(input['rounding'] ?? 0);
        const discount = discountOf()?.amount ?? 0;
        judgeSale(book, {
          id: ((input['checkoutId'] ?? input['saleId']) as string | null | undefined) ?? null,
          customerId: input['customerId'] as string | null,
          itemIds: lines.map((line) => line.itemId),
          bon: Number(input['bon'] ?? 0),
          rounding,
          roundingStep,
          discount,
          gross: totalOf() + discount,
        });
        deps.judgePayments?.(
          input['payments'] as DemoSale['payments'],
          input['customerId'] as string | null,
        );
        const total = totalOf() + rounding;
        const checkoutId = (input['checkoutId'] as string | null | undefined) ?? null;
        const opened = checkoutId === null ? undefined : checkouts.get(checkoutId)?.saleNumber;
        if (opened === undefined) sales += 1;
        const sale = {
          id:
            checkoutId ?? (input['saleId'] as string | null | undefined) ?? `sale-${String(sales)}`,
          saleNumber: opened ?? `J-DEMO-${String(sales)}`,
          total,
          lines,
          payments: input['payments'] as DemoSale['payments'],
        };
        const customerId = (input['customerId'] as string | null) ?? null;
        const customer =
          customerId === null ? undefined : everyone().find((row) => row.id === customerId);
        const categoryId = customerId === null ? deps.tenantId : categoryOf(customerId);
        recorded.set(sale.id, {
          id: sale.id,
          saleNumber: sale.saleNumber,
          customerId,
          customerName: customer?.name ?? null,
          customerPhone: customer?.phone ?? null,
          categoryId,
          total,
          discount: discountOf()?.amount ?? 0,
          discountReason: discountOf()?.reason ?? null,
          rounding,
          pakets: paketsOf(),
          bon: Number(input['bon'] ?? 0),
          pieces: lines.reduce((sum, line) => sum + line.qty, 0),
          soldBy: 'u-siti',
          sellerName: deps.sellerName?.() ?? null,
          soldAt: (deps.now ?? Date.now)(),
          settled: true,
          settledAt: (deps.now ?? Date.now)(),
          cancelled: null,
          lines: lines.map((line) => ({
            itemId: line.itemId,
            name: deps.itemName?.(line.itemId) ?? line.itemId,
            qty: line.qty,
            unitPrice:
              quotedPrice(input['quoteId'], sale.id, line.itemId) ??
              pricesOf(line.itemId).find((price) => price.categoryId === categoryId)?.price ??
              0,
            returned: 0,
            warrantyDays: 0,
            service: deps.isService?.(line.itemId) ?? false,
          })),
          returns: [],
          returnedAmount: 0,
          claims: [],
          exchangedFrom: null,
        });
        deps.sell?.(sale);
        const fromQuote =
          typeof input['quoteId'] === 'string' ? quotes.get(input['quoteId']) : undefined;
        if (fromQuote !== undefined && fromQuote.saleId === null) {
          quotes.set(fromQuote.id, {
            ...fromQuote,
            saleId: sale.id,
            saleNumber: sale.saleNumber,
          });
        }
        if (customerId !== null) {
          sold.push({
            id: sale.id,
            customerId,
            saleNumber: sale.saleNumber,
            total,
            pieces: lines.reduce((sum, line) => sum + line.qty, 0),
            soldAt: (deps.now ?? Date.now)(),
            items: lines.map((line) => deps.itemName?.(line.itemId) ?? line.itemId),
          });
        }
        deps.notify();
        return Promise.resolve({ saleId: sale.id, saleNumber: sale.saleNumber, total });
      }
      type PriceRow = { categoryId: string; price: number | null };
      if (name === 'setPrices') {
        const itemId = input['itemId'] as string;
        return setPrices(
          list,
          SALES_PERMISSION.setPrices,
          (input['prices'] as readonly PriceRow[]).map((row) => ({ itemId, ...row })),
        );
      }
      if (name === 'setStorePrices') {
        return setPrices(
          store,
          SALES_PERMISSION.setStorePrices,
          input['prices'] as readonly (PriceRow & { itemId: string })[],
        );
      }
      if (name !== 'setPriceCategories') {
        return Promise.reject(new DomainError('VALIDATION_FAILED'));
      }
      if (!deps.hasPermission(SALES_PERMISSION.manageCategories)) {
        return Promise.reject(new DomainError('PERMISSION_DENIED'));
      }
      const umum = input['umum'] as DraftRow;
      const others = input['others'] as readonly DraftRow[];
      checkCategoryList(deps.tenantId, umum, others);
      if (input['basis'] !== priceCategoriesBasisOf(categories)) throw staleCategories();
      const ids = others.map((row) => row.id ?? `c-new-${String(++minted)}`);
      const savedAt = (priceCategoriesBasisOf(categories) ?? 0) + 1;
      categories = [
        {
          id: deps.tenantId,
          name: umum.name,
          isUmum: true,
          bonLimit: umum.bonLimit,
          bonDays: umum.bonDays ?? DEFAULT_BON_DAYS,
          savedAt,
        },
        ...others.map((row, i) => ({
          id: ids[i]!,
          name: row.name,
          isUmum: false,
          bonLimit: row.bonLimit,
          bonDays: row.bonDays ?? DEFAULT_BON_DAYS,
          savedAt,
        })),
      ];
      for (const id of ids) everListed.add(id);
      deps.notify();
      return Promise.resolve({ categoryIds: ids });
    },
  };
  return port;
}
