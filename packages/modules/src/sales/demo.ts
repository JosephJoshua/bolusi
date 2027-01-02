// The sales module in memory, for the preview and the screen harnesses: the business's price
// categories and item sell prices as a shop might set them. Commands change what the screens read and refuse what the
// real module refuses for what is recorded (demo-rules.ts).
import type { RoomOf } from '../approvals/copy.js';
import { DomainError, FuzzyIndex, NO_SYNONYMS, type SearchDocument } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';

import type { ApprovalSubject } from '../approvals/kinds.js';
import type { ItemPack } from '../inventory/item-pack.js';
import { DEMO_ACCESSORY_PRICES, DEMO_SERVICES } from '../inventory/demo-services.js';
import type { RusakCause } from '../inventory/constants.js';
import { DEPOSIT_DOCUMENT_KIND, MONEY_PERMISSION } from '../money/constants.js';
import { bonDueAt } from './bon-due.js';
import type { BonTermsThen } from './bon-history.js';
import {
  DAY_MS,
  DEFAULT_BON_DAYS,
  DEFAULT_CASH_ROUNDING,
  OPENING_BON_DOCUMENT_KIND,
  RETURN_DAYS,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
} from './constants.js';
import { demoCounterOrders } from './counter-order-demo.js';
import type { CounterOrderClosed } from './machine.js';
import type { CustomerKtpRow, CustomerListRow } from './customers.js';
import { plainNumber } from '../shared/record-number.js';
import { amountSaid, bestFits, receiptPart, saleWords, wordHits } from './find-words.js';
import {
  judgeBuyerTerms,
  judgeClaim,
  judgeItemCategory,
  judgePaket,
  judgePriceRules,
  judgePrices,
  judgeQuote,
  judgeSale,
  judgeSaleCancel,
  judgeSaleReturn,
  judgeSwapRest,
  type DemoSalesBook,
} from './demo-rules.js';
import { isNik } from './ktp.js';
import { learnedItems, orderWordKey } from './order-words.js';
import { checkCategoryList, SALES_REFUSALS, staleCategories } from './rules.js';
import {
  paketApplied,
  paketSaving,
  paketsSaving,
  lentByQuote,
  outsidePakets,
  withQuoted,
  type PaketItem,
  type SalePaket,
} from './paket.js';
import { quoteHolds, shareDownPaid } from './quotes.js';
import {
  priceCategoriesBasisOf,
  customerTermsRow,
  priceRuleCostRows,
  priceRuleRows,
  type ArrivedLateSaleRow,
  type QuoteSoldTwiceRow,
  type CategoryPrice,
  type CustomerTermsRow,
  type OpenBon,
  type OpeningAnswerRow,
  type UmumPriced,
  type PaketRow,
  type PriceCategoryRow,
  type DaySaleRow,
  dayReturnRow,
  newestReturnFirst,
  type SaleRef,
  type SaleRow,
} from './queries.js';
import { quoteStatus, quoteStepRefusal } from './machine.js';
import type { QuoteDetail, QuoteRow } from './quotes.js';
import { underUmum } from './pricing.js';
import { normalizePhone, sameCustomer } from '../repair/contact.js';
import { billedDebt, billingRow, overspentDebt, type BillingRow } from './billing.js';
import { billingOrder, promiseDayOk, type BillingEntry, type BillingKind } from './billing-due.js';
import type { DemoClock } from '../shared/demo-clock.js';
import type { ChargedPrice } from '../inventory/commands.js';
import { phoneOf } from '../shared/same-customer.js';
import {
  swapsOf,
  keptPieces,
  NO_SWAPS,
  returnAmount,
  swapSaving,
  type SwapSaving,
  type KeptPieces,
  type TakenLine,
  returnSplit,
  saleSubjectOf,
  standingPieces,
  warrantyEnds,
} from './returns.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { customerDocument } from '../repair/search.js';
import { demoSynonyms } from '../shared/demo-search-words.js';
import { saleAllows, saleStage } from './machine.js';

type Input = Readonly<Record<string, unknown>>;

/** The sale of a penawaran another device had sold too. */
export const DEMO_QUOTE_TWICE_SALE_ID = '01920000-0000-7000-8000-00000000a7e2';
/** A return made offline before its days ran out that reached the server after: Perlu dicek lists it. */
export const DEMO_LATE_RETURN_ID = '01920000-0000-7000-8000-00000000a7e1';
const HOUR = 60 * 60 * 1000;

/** A sale as it was rung up; its bon days are its category's as they are now. */
type RecordedSale = Omit<SaleRow, 'bonDays'>;

/** A recorded demo sale as Riwayat lists it. */
function dayRow(sale: RecordedSale): DaySaleRow {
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
  readonly roomOf?: RoomOf | undefined;
  /** An item as a sale reads it; null for one the store does not have. */
  readonly item?:
    | ((itemId: string) => {
        readonly name: string;
        readonly archived: boolean;
        readonly cost?: number | null;
        readonly onHand?: number;
        readonly pack?: ItemPack | null;
      } | null)
    | undefined;
  /** The items still on the list, by name, for the price rules. */
  readonly listed?:
    | (() => readonly {
        readonly id: string;
        readonly name: string;
        readonly categoryId: string | null;
      }[])
    | undefined;
  /** Every item as the search sees it, to find sales by what was sold. */
  readonly itemDocuments?: (() => readonly SearchDocument[]) | undefined;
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
        reason: string,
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
        /** The new sale's moment: what moved paid it as it was rung up. */
        readonly at: number;
      }) => void)
    | undefined;
  /** An item's name, as a sale line and a customer's purchases on Pelanggan keep it. */
  readonly itemName?: ((itemId: string) => string) | undefined;
  /** Orders a salesperson sent wait for the cashier as the preview starts. */
  readonly waitingOrders?: boolean | undefined;
  /** Who is signed in, as the sale names its seller. */
  readonly userId?: (() => string) | undefined;
  readonly sellerName?: (() => string) | undefined;
  /** The made-up store's clock; the device's own when left out. */
  readonly clock?: DemoClock | undefined;
  /** What a sale still owes in Kas, as bon owed counts it. */
  readonly owedOn?: ((saleId: string) => number) | undefined;
  /** What is still billed on a sale in Kas: its charge less what came off it. */
  readonly billedOn?: ((saleId: string) => number) | undefined;
  /** A customer's servisan taken home and still owing in Kas, and since when. */
  readonly repairOwed?:
    | ((customerId: string) => readonly {
        id: string;
        number: string;
        owed: number;
        since: number;
      }[])
    | undefined;
  /** Customers' own bon limits from before the preview. */
  readonly bonLimits?: readonly (readonly [customerId: string, limit: number])[] | undefined;
  /** Money a regular left with the store before the preview ("Titipan"), taken in cash. */
  readonly openDeposit?: ((deposit: { customerId: string; amount: number }) => void) | undefined;
  /** Money taken onto a customer's deposit in Kas: its payments' ids. */
  readonly takeDeposit?:
    ((customerId: string, payments: readonly unknown[]) => Promise<readonly string[]>) | undefined;
  /** What these payments on a customer's deposit come to, those cancelled in Kas left out. */
  readonly downPaid?: ((customerId: string, entryIds: readonly string[]) => number) | undefined;
  /** What a customer left with the store as a deposit ("Titipan") and has not spent. */
  readonly depositOf?: ((records: readonly string[], at?: number) => number) | undefined;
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
  /** An item's category, for its warranty. */
  readonly categoryOf?: ((itemId: string) => string | null) | undefined;
  /** Whether an item is Jasa, sold with no stock. */
  readonly isService?: ((itemId: string) => boolean) | undefined;
  /** Whether an item starts with no prices: added during the preview, or never priced. */
  readonly isNew?: ((itemId: string) => boolean) | undefined;
  /** The item categories, for Garansi and the price rules. */
  readonly categories?:
    | (() => readonly { readonly id: string; readonly name: string; readonly service?: boolean }[])
    | undefined;
  /** A warranty swap's stock: new pieces out, the faulty ones into Rusak. */
  readonly swap?:
    | ((
        itemId: string,
        qty: number,
        claim: {
          id: string;
          label: string;
          saleId: string;
          cause: RusakCause | null;
          reason: string;
        },
      ) => void)
    | undefined;
}

/** What the preview's regular left with the store ("Titipan"). */
export const DEMO_DEPOSIT = 150_000;
/** The preview's Manajer, who bills customers. */
const DEMO_BILLER = { id: 'u-maria', name: 'Maria Kogoya' } as const;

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
  /** When it was rung up and paid, one moment for both. */
  readonly soldAt: number;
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

/** A price added or imported items came with: the business's, or this store's own. */
export interface DemoImportedPrice {
  readonly itemId: string;
  /** Umum's when left out. */
  readonly categoryId?: string | undefined;
  readonly price: number;
  readonly own: boolean;
}

export function demoSalesPort(deps: DemoSalesDeps): {
  query: (name: string, input: Input) => Promise<{ rows: readonly unknown[]; nextCursor: null }>;
  run: (name: string, input: Input) => Promise<unknown>;
  /** A cancel's or return's sale and pieces by name, as the real approval kinds read them. */
  subject: (input: Input) => ApprovalSubject | null;
  /** A customer's bon terms besides this servisan, as the `handoverBon` query reads them. */
  handoverBon: (customerId: string, ticketId: string) => CustomerTermsRow;
  /** When a servisan taken home on bon at `since` falls due; null for a customer without a limit then. */
  repairDueOn: (customerId: string, since: number) => number | null;
  /** Every sale rung up here, cancelled ones too. */
  readonly sales: () => readonly Pick<SaleRow, 'id' | 'saleNumber' | 'soldBy' | 'soldAt'>[];
  /** Whether this cart was rung up, cancelled since or not. */
  rungUp: (saleId: string) => boolean;
  readonly openingBonStands: (bonId: string) => boolean;
  /** A customer's records, all of one number: who Titipan is kept for. None without a number. */
  readonly depositorsWith: (customerId: string) => readonly string[];
  /** What a standing sale still bills and what came back from it; null once cancelled or unknown. */
  standing: (saleId: string) => { readonly left: number; readonly returned: number } | null;
  /** What asked-for pieces are worth now; null when they cannot come back. */
  returnable: (input: Input) => number | null;
  /** The customer a sale or an opening bon is for, as its money document names them. */
  customerOf: (documentId: string) => string | null;
  /** Keeps the Umum prices an imported list names: the business's, and this store's own. */
  takePrices: (prices: readonly DemoImportedPrice[]) => void;
  /** What a product charges in each category, on the business's list or in this store. */
  readonly productPrices: (productId: string, own: boolean) => readonly ChargedPrice[];
  /** Whether Umum has a price for the item here. */
  readonly priced: (itemId: string) => boolean;
  /** What this customer (null: a new one) pays for an item here; null without a Jual price. */
  readonly jualFor: (itemId: string, customerId: string | null) => number | null;
} {
  const clock = deps.clock ?? { now: Date.now, tick: Date.now };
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
  /**
   * Every price category there ever was, with its bon days: one taken off the list keeps them, and a
   * price left on it can still be cleared.
   */
  const everListed = new Map(categories.map((row) => [row.id, row.bonDays]));
  const bonDaysOf = (categoryId: string): number => everListed.get(categoryId) ?? DEFAULT_BON_DAYS;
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
  // Sales rung up, as the `sale` query reads them.
  const recorded = new Map<string, RecordedSale>();
  /** The sale last made from each order sent to the cashier. */
  const orderSales = new Map<string, string>();
  const orders = demoCounterOrders({
    now: () => clock.now(),
    userId: () => actorId(),
    userName: () => deps.sellerName?.() ?? null,
    hasPermission: deps.hasPermission,
    saleOf: (orderId) => {
      const sale = recorded.get(orderSales.get(orderId) ?? '');
      return sale === undefined ? null : { ...sale, stands: sale.cancelled === null };
    },
    seeds: () => (deps.waitingOrders === true ? seedOrders() : []),
  });
  /** A named reseller's goods, then a walk-in's. */
  const seedOrders = () => {
    const reseller = everyone()
      .filter((row) => categoryOf(row.id) === 'c-reseller')
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    const line = (prefix: string, qty: number, buyer: string) => {
      const item = deps.itemNamed?.(prefix) ?? null;
      const price = (categoryId: string) =>
        pricesOf(item?.id ?? '').find((one) => one.categoryId === categoryId)?.price;
      return item === null
        ? []
        : [
            {
              itemId: item.id,
              name: item.name,
              qty,
              unitPrice: price(buyer) ?? price(deps.tenantId) ?? 0,
            },
          ];
    };
    return [
      {
        minutesAgo: 6,
        customer:
          reseller === undefined
            ? null
            : {
                id: reseller.id,
                name: reseller.name,
                phone: reseller.phone,
                categoryId: 'c-reseller',
              },
        lines: [...line('Tempered glass 9D', 3, 'c-reseller'), ...line('Charger', 1, 'c-reseller')],
      },
      {
        minutesAgo: 2,
        customer: null,
        lines: line('Tempered glass 9D', 1, deps.tenantId),
      },
    ];
  };
  // Warranty days by item category: glass a week, chargers a month, cases none.
  let roundingStep: number = DEFAULT_CASH_ROUNDING;
  let openingAnswer: OpeningAnswerRow = { none: false, by: null, at: null };
  /** Every setting made, latest last: a sale keeps the days in force when it was made. */
  const warranties: { categoryId: string; days: number; setAt: number }[] = [
    { categoryId: 'cat-tg', days: 7, setAt: 0 },
    { categoryId: 'cat-chg', days: 30, setAt: 0 },
  ];
  const warrantyDaysOf = (categoryId: string, at = Number.MAX_SAFE_INTEGER): number =>
    warranties.filter((row) => row.categoryId === categoryId && row.setAt <= at).at(-1)?.days ?? 0;
  // Under Umum by `item category:price category`: Grosir buys chargers 10% under.
  const priceRules = new Map<string, number>([['cat-chg:c-grosir', 10]]);
  /** An item's warranty on a sale made at `at`. */
  const warrantyOf = (itemId: string, at: number): number => {
    const category = deps.categoryOf?.(itemId) ?? null;
    return category === null ? 0 : warrantyDaysOf(category, at);
  };
  /** Quotes written in this preview ("Penawaran"), as written; what became of them is read. */
  type DemoQuote = Omit<QuoteDetail, 'status' | 'pieces' | 'lines' | 'downPaid'> & {
    /** The payments left on it as its DP, in Kas. */
    downPayments?: readonly string[];
    lines: { itemId: string; name: string; qty: number; unitPrice: number }[];
  };
  const quotes = new Map<string, DemoQuote>();
  let quoteCount = 0;
  /** The DP on each open quote of this one's buyer, out of their Titipan (quotes.ts `downPaidOn`). */
  const downPaidWith = (now: number, { customerId }: DemoQuote): ReadonlyMap<string, number> =>
    shareDownPaid(
      [...quotes.values()]
        .filter(
          (one) =>
            keptOf(one.customerId) === keptOf(customerId) &&
            one.saleId === null &&
            one.cancelledAt === null,
        )
        .sort((a, b) => a.writtenAt - b.writtenAt)
        .map((one) => ({
          quoteId: one.id,
          paid: deps.downPaid?.(one.customerId, one.downPayments ?? []) ?? 0,
        })),
      termsAt(customerId, now).deposit,
    );
  const quoteNow = (now: number, id: string): QuoteDetail | null => {
    const quote = quotes.get(id);
    if (quote === undefined) return null;
    const { downPayments = [], ...shown } = quote;
    return {
      ...shown,
      pieces: quote.lines.reduce((sum, line) => sum + line.qty, 0),
      downPaid: downPayments.length === 0 ? 0 : (downPaidWith(now, quote).get(id) ?? 0),
      status: quoteStatus(quote, now),
      lines: quote.lines.map((line) => ({
        ...line,
        onHand: onHandOf(line.itemId),
      })),
    };
  };
  /** Whether a quote's prices and pakets hold for this sale. */
  const quoteLends = (quote: DemoQuote, saleId: unknown): boolean =>
    quoteHolds(quote, clock.now()) && (quote.saleId === null || quote.saleId === saleId);
  /** Buyers' words matched in this preview ("Isi dari pesan"), oldest first. */
  const learnedWords: { said: string; itemId: string; customerId: string | null }[] = [];
  /** Customers added at the till, before the demo's own. */
  const added = deps.added ?? [];
  /** Every customer the store knows, one row a record: a servisan of theirs says it best. */
  const everyone = (): DemoCustomer[] => {
    const known = deps.customers?.() ?? [];
    return [
      ...added.filter((one) => !known.some((row) => row.id === one.id)),
      // Added at the till first: known since then, not since their first phone.
      ...known.map((one) => ({
        ...one,
        createdAt: Math.min(
          one.createdAt,
          added.find((row) => row.id === one.id)?.createdAt ?? one.createdAt,
        ),
      })),
    ];
  };
  const actorId = (): string => deps.userId?.() ?? 'u-siti';
  const customerIndex = () => new FuzzyIndex(everyone().map(customerDocument));
  const keptOf = (customerId: string): string => deps.joinedInto?.(customerId) ?? customerId;
  const recordsOf = (customerId: string): readonly DemoCustomer[] =>
    everyone().filter((one) => keptOf(one.id) === keptOf(customerId));
  const joinedTo = (customerId: string) =>
    recordsOf(customerId)
      .filter((one) => one.id !== keptOf(customerId))
      .map(({ id, name, phone }) => ({ id, name, phone }));
  /** Categories and own bon limits set in this preview, over the demo's own. */
  const categorySet = new Map<string, string>();
  const bonSet = new Map<string, number | null>(deps.bonLimits);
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
    const kept = keptOf(customerId);
    const set = categorySet.get(kept) ?? demoCategoryOf(kept);
    return categories.some((row) => row.id === set) ? set : deps.tenantId;
  };
  /** The bon terms as they stood until each change, oldest first: `bonTermsThen` in the demo. */
  const limitsUntil: { until: number; of: (customerId: string) => BonTermsThen }[] = [];
  const keepLimits = (): void => {
    const own = new Map(bonSet);
    const filed = new Map(categorySet);
    const listed = categories;
    limitsUntil.push({
      until: clock.tick(),
      of: (customerId) => {
        const id = filed.get(customerId) ?? demoCategoryOf(customerId);
        const category = listed.find((row) => row.id === id) ?? listed[0]!;
        return { limit: own.get(customerId) ?? category.bonLimit, categoryId: category.id };
      },
    });
  };
  const bonTermsThen = (customerId: string, at: number): BonTermsThen =>
    limitsUntil.find(({ until }) => at < until)?.of(customerId) ?? {
      limit: bonLimitOf(customerId),
      categoryId: categoryOf(customerId),
    };
  const bonLimitOf = (customerId: string): number =>
    bonSet.get(keptOf(customerId)) ??
    (categories.find((row) => row.id === categoryOf(customerId)) ?? categories[0]!).bonLimit;
  const book: DemoSalesBook = {
    get now() {
      return clock.now();
    },
    holds: deps.hasPermission,
    roomOf: deps.roomOf ?? (() => null),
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
  const itemCategories = () =>
    (deps.categories?.() ?? [])
      .map(({ id, name, service }) => ({ id, name, service: service ?? false }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  /** Every item still sold, by name, at Umum's price here. */
  const umumPriced = (): UmumPriced[] =>
    (deps.listed?.() ?? []).map(({ id, name, categoryId }) => ({
      id,
      name,
      itemCategoryId: categoryId ?? deps.tenantId,
      umum: pricesOf(id).find((price) => price.categoryId === deps.tenantId)?.price ?? null,
    }));
  const takePrices = (prices: readonly DemoImportedPrice[]): void => {
    for (const own of [false, true]) {
      const permission = own ? SALES_PERMISSION.setStorePrices : SALES_PERMISSION.setPrices;
      if (prices.some((one) => one.own === own) && !deps.hasPermission(permission)) {
        throw new DomainError('PERMISSION_DENIED');
      }
    }
    for (const { itemId, categoryId, price, own } of prices) {
      seedFor(itemId);
      (own ? store : list).set(key(itemId, categoryId ?? deps.tenantId), price);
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
    return Promise.resolve(null);
  };
  // Each demo reseller took Rp 350.000 of goods on bon twelve days ago and has not paid it yet;
  // the longest-standing one took it forty days ago, so it is past its 30 days. The others' are a
  // day after they became a customer when that is later, and never after now.
  const bonNow = clock.now();
  const openedAt = bonNow - 12 * DAY_MS;
  const longAgo = bonNow - 40 * DAY_MS;
  /** A bon of 30 days due tomorrow. */
  const nearlyDue = bonNow - 29 * DAY_MS;
  const glass = deps.itemNamed?.('Tempered glass 9D') ?? {
    id: 'demo-tempered-9h',
    name: 'Tempered glass 9H',
  };
  (deps.customers?.() ?? [])
    .filter((row) => demoCategoryOf(row.id) === 'c-reseller')
    .sort((a, b) => a.createdAt - b.createdAt)
    .forEach((row, n) => {
      const bon: DemoOpeningBon = {
        id: n === 1 ? DEMO_QUOTE_TWICE_SALE_ID : `s-bon-${row.id}`,
        saleNumber: `J-DEMO-B${String(n + 1)}`,
        customerId: row.id,
        total: 350_000,
        soldAt:
          n === 0
            ? longAgo
            : n === 1
              ? nearlyDue
              : Math.min(bonNow - 60_000, Math.max(openedAt, row.createdAt + DAY_MS)),
      };
      sold.push({ ...bon, pieces: 10, items: [glass.name] });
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
        cashierName: null,
        order: null,
        lines: [
          {
            itemId: glass.id,
            name: glass.name,
            qty: 10,
            unitPrice: 35_000,
            returned: 0,
            warrantyDays: 0,
            productId: null,
            service: false,
          },
        ],
        returns: [],
        swaps: NO_SWAPS,
        returnedAmount: 0,
        left: bon.total,
        returnDaysFrom: bon.soldAt,
        depositAfter: 0,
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
  /** What a cart's goods are now: Jasa keeps no stock. */
  const onHandOf = (itemId: string): number | null =>
    deps.isService?.(itemId) === true ? null : (deps.item?.(itemId)?.onHand ?? null);

  // "Link pesanan": the longest-standing reseller with a number has a link, and ordered from it
  // this morning: glass and chargers, to be sent, waiting in Pesanan for the counter. Seeded on the
  // first read, once the preview's customers are all there.
  const orderLinks = new Map<string, string>();
  /** Each customer's kept KTPs, newest first. */
  const ktps = new Map<string, readonly CustomerKtpRow[]>();
  const ktpsOf = (customerId: string): readonly CustomerKtpRow[] =>
    recordsOf(customerId)
      .flatMap((one) => ktps.get(one.id) ?? [])
      .sort((a, b) => b.recordedAt - a.recordedAt);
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
          // More chargers than this store has, so the order shows what it is short of.
          qty: n === 0 ? 10 : 20,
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
      return { ...item, onHand: onHandOf(item.itemId) };
    }),
  });

  /** By the new sale: the pieces swapped into it that keep their paket. */
  const keptFor = new Map<string, readonly KeptPieces[]>();
  /** What swaps did to a sale's pakets, as the real sale reads it (`saleSwaps`). */
  const swapsNow = (sale: RecordedSale): SaleRow['swaps'] =>
    swapsOf(
      [...recorded.values()].map((one) => ({
        id: one.id,
        total: one.total,
        cancelled: one.cancelled !== null,
        pakets: one.pakets,
        lines: one.lines,
        returns: one.returns.map((back) => ({
          amount: back.amount,
          lines: back.lines,
          to: back.exchange?.saleId ?? null,
          kept: keptFor.get(back.exchange?.saleId ?? '') ?? [],
        })),
      })),
      sale.id,
    );
  /** A recorded sale with what Kas still bills on it. */
  const saleNow = (id: string): SaleRow | undefined => {
    const sale = recorded.get(id);
    return sale === undefined
      ? undefined
      : {
          ...sale,
          bonDays: bonDaysOf(sale.categoryId),
          swaps: keptFor.size === 0 ? NO_SWAPS : swapsNow(sale),
          left: deps.billedOn?.(id) ?? sale.total - sale.returnedAmount,
          depositAfter:
            sale.customerId === null || sale.settledAt === null
              ? 0
              : Math.max(
                  0,
                  deps.depositOf?.(
                    recordsOf(sale.customerId).map((one) => one.id),
                    sale.settledAt,
                  ) ?? 0,
                ),
        };
  };

  type LineBack = {
    readonly itemId: string;
    readonly qty: number;
    readonly damaged: boolean;
    readonly cause?: RusakCause | null;
  };
  /** The sale pieces come back to and what they are worth, once the rules let them. */
  const judgeBack = (input: Input, forGoods: boolean, taken: readonly TakenLine[] = []) => {
    const sale = saleNow(String(input['saleId']));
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
    const productOf = new Map([...sale.lines, ...taken].map((one) => [one.itemId, one.productId]));
    const kept = keptPieces(sale, before, lines, taken, (itemId) => productOf.get(itemId) ?? null);
    const amount = returnAmount(sale, before, lines, roundingStep, sale.returnedAmount, kept);
    judgeSaleReturn(book, sale, amount, forGoods);
    if (!forGoods && amount > 0) deps.judgeReduction?.({ ...sale, total: amount });
    return {
      sale,
      lines,
      amount,
      kept,
      saving: swapSaving(sale, before, lines, sale.returnedAmount, kept),
    };
  };
  /** Pieces off a recorded sale, for a return or an exchange. */
  const takeBack = (
    input: Input,
    exchange: SaleRef | null,
    instead: readonly TakenLine[] = [],
  ): { sale: SaleRow; amount: number; returnId: string } => {
    const { sale, lines, amount, kept } = judgeBack(input, exchange !== null, instead);
    if (exchange !== null && kept.length > 0) keptFor.set(exchange.saleId, kept);
    for (const line of lines) {
      deps.takeBack?.(
        { ...line, cause: line.cause ?? null },
        { id: sale.id, label: sale.saleNumber },
        String(input['reason']).trim(),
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
          at: clock.tick(),
          byName: deps.sellerName?.() ?? null,
          askedByName: null,
          reason: String(input['reason']),
          amount,
          exchange,
          lines: lines.map(({ itemId, qty, damaged }) => ({
            itemId,
            qty,
            damaged,
            name: sale.lines.find((one) => one.itemId === itemId)?.name ?? '',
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
    const customerId = (sale['customerId'] as string | null | undefined) ?? null;
    const buysAs = customerId === null ? deps.tenantId : categoryOf(customerId);
    // Goods that make up a paket of their own save there, not in the one they replace a piece of.
    const applied =
      (sale['pakets'] as readonly { paketId: string; count: number }[] | undefined) ?? [];
    const instead = outsidePakets(
      (sale['lines'] as readonly { itemId: string; qty: number }[]).map(({ itemId, qty }) => ({
        itemId,
        qty,
        unitPrice: pricesOf(itemId).find((one) => one.categoryId === buysAs)?.price ?? 0,
        productId: deps.productOf?.(itemId) ?? null,
      })),
      applied.map(({ paketId, count }) => ({ items: pakets.get(paketId)?.items ?? [], count })),
    );
    const { sale: given, amount, saving } = judgeBack(back, true, instead);
    const { refunds } = returnSplit(amount, Math.max(0, deps.owedOn?.(given.id) ?? 0));
    const sold = (await port.run('recordSale', {
      ...sale,
      swappedFor: { ...given, total: amount - Math.max(0, given.rounding) },
      swapSaving: saving,
    })) as {
      saleId: string;
      saleNumber: string;
      total: number;
    };
    const ref = { saleId: sold.saleId, saleNumber: sold.saleNumber };
    const taken = takeBack(back, ref, instead);
    const from = { saleId: taken.sale.id, saleNumber: taken.sale.saleNumber };
    recorded.set(sold.saleId, {
      ...recorded.get(sold.saleId)!,
      exchangedFrom: from,
      returnDaysFrom: taken.sale.returnDaysFrom,
      depositAfter: 0,
    });
    const { soldAt } = recorded.get(sold.saleId)!;
    const moved = Math.max(0, (deps.owedOn?.(sold.saleId) ?? 0) - Number(sale['bon'] ?? 0));
    deps.exchange?.({ from, to: ref, taken: taken.amount, moved, at: soldAt });
    deps.notify();
    return { ...sold, left: Math.max(0, refunds - sold.total) };
  };

  // Bon still owed on this customer's sales: what Kas says each sale owes, so paying it
  // back from Pelanggan or Kas lowers it.
  const owedOn = (saleId: string): number =>
    deps.owedOn === undefined ? (recorded.get(saleId)?.bon ?? 0) : Math.max(0, deps.owedOn(saleId));
  /** The terms a servisan went home on: the kept record's, else its own. */
  const repairTermsThen = (customerId: string, since: number): BonTermsThen => {
    const kept = bonTermsThen(keptOf(customerId), since);
    return kept.limit > 0 ? kept : bonTermsThen(customerId, since);
  };
  const repairsOwed = (customerId: string): OpenBon[] =>
    recordsOf(keptOf(customerId)).flatMap((one) =>
      (deps.repairOwed?.(one.id) ?? []).map(({ id, number, owed, since }) => {
        const terms = repairTermsThen(one.id, since);
        return {
          documentId: id,
          documentKind: REPAIR_DOCUMENT_KIND,
          documentLabel: number,
          bon: terms.limit > 0,
          soldAt: since,
          dueOn: bonDueAt(since, bonDaysOf(terms.categoryId)),
          owed,
        };
      }),
    );
  const repairDueOn = (customerId: string, since: number): number | null => {
    const terms = repairTermsThen(customerId, since);
    return terms.limit > 0 ? bonDueAt(since, bonDaysOf(terms.categoryId)) : null;
  };
  const saleDueOn = ({ id, soldAt }: { id: string; soldAt: number }): number =>
    bonDueAt(soldAt, bonDaysOf(recorded.get(id)!.categoryId));
  const openBon = (customerId: string): OpenBon[] =>
    [
      ...sold.map((sale) => ({
        ...sale,
        kind: SALES_DOCUMENT_KIND,
        label: sale.saleNumber,
        dueOn: saleDueOn(sale),
      })),
      ...openingBons.map((bon) => ({
        ...bon,
        kind: OPENING_BON_DOCUMENT_KIND,
        label: '',
        soldAt: bon.recordedAt,
      })),
    ]
      .filter((bon) => keptOf(bon.customerId) === keptOf(customerId))
      .map(({ id, kind, label, soldAt, dueOn }): OpenBon => ({
        documentId: id,
        documentKind: kind,
        documentLabel: label,
        bon: true,
        soldAt,
        dueOn,
        owed: owedOn(id),
      }))
      .concat(repairsOwed(customerId))
      .filter((bon) => bon.owed > 0);
  const termsAt = (customerId: string, now: number | undefined, exceptTicketId?: string) =>
    customerTermsRow({
      customerId,
      category: categories.find((row) => row.id === categoryOf(customerId)) ?? categories[0]!,
      ownBonLimit: bonSet.get(customerId) ?? null,
      open: openBon(customerId).filter((bon) => bon.documentId !== exceptTicketId),
      deposit: deps.depositOf?.([customerId, ...recordsOf(customerId).map((one) => one.id)]) ?? 0,
      now,
    });

  /** Bills sent and promises to pay, oldest first. */
  const billings: (BillingEntry & { readonly customerId: string })[] = [];
  /** Who sent them, as they are called in the preview. */
  const billedBy = new Map<string, string>([[DEMO_BILLER.id, DEMO_BILLER.name]]);
  // The Manajer billed the second reseller, who promised to pay by yesterday and did not. The
  // longest-standing one, past the due date, was not billed yet.
  for (const { customerId, soldAt } of sold.slice(1, 2)) {
    const madeAt = Math.max(soldAt, bonNow - 3 * DAY_MS);
    const entry = { customerId, madeBy: DEMO_BILLER.id, madeAt };
    billings.push(
      { ...entry, kind: 'sent', promisedOn: null },
      { ...entry, kind: 'promised', promisedOn: bonNow - DAY_MS },
    );
  }
  const keepBilling = (customerId: string, kind: BillingKind, promisedOn: number | null): void => {
    const madeBy = actorId();
    billedBy.set(madeBy, deps.sellerName?.() ?? madeBy);
    billings.push({ customerId, kind, promisedOn, madeBy, madeAt: clock.tick() });
  };
  const billingAt = (customer: { id: string; name: string }, now: number): BillingRow | null => {
    const mine = recordsOf(customer.id).map((one) => one.id);
    const overspent = -(deps.depositOf?.(mine) ?? 0);
    return billingRow(
      { customerId: customer.id, name: customer.name, phone: phoneAt(customer.id) },
      [
        ...openBon(customer.id).map(billedDebt),
        // Kas here does not say when it was spent; they last bought something at the latest then.
        ...(overspent > 0
          ? [
              overspentDebt(
                customer.id,
                overspent,
                Math.max(
                  0,
                  ...sold.filter((sale) => mine.includes(sale.customerId)).map((s) => s.soldAt),
                ),
              ),
            ]
          : []),
      ],
      billings.filter((entry) => mine.includes(entry.customerId)),
      now,
      (id) => billedBy.get(id) ?? null,
    );
  };

  /** On any of their records' number, the kept one first. */
  const phoneAt = (customerId: string): string | null =>
    phoneOf([
      ...everyone().filter((one) => one.id === keptOf(customerId)),
      ...joinedTo(customerId),
    ]);
  const handoverBon = (customerId: string, ticketId: string, now?: number): CustomerTermsRow => {
    const terms = termsAt(keptOf(customerId), now, ticketId);
    return phoneAt(customerId) === null ? { ...terms, bonLimit: 0 } : terms;
  };

  const port: ReturnType<typeof demoSalesPort> = {
    takePrices,
    productPrices: (productId, own) =>
      pricesOf(productId).map(({ categoryId, listPrice, storePrice }) => ({
        categoryId,
        isUmum: categoryId === deps.tenantId,
        price: own ? (storePrice ?? listPrice) : listPrice,
        percent:
          priceRules.get(key(deps.categoryOf?.(productId) ?? deps.tenantId, categoryId)) ?? null,
      })),
    jualFor: (itemId, customerId) => {
      const categoryId =
        customerId === null ? deps.tenantId : termsAt(customerId, undefined).categoryId;
      return pricesOf(itemId).find((price) => price.categoryId === categoryId)?.price ?? null;
    },
    priced: (itemId) =>
      pricesOf(itemId).some((row) => row.categoryId === deps.tenantId && row.price !== null),
    customerOf: (documentId) =>
      recorded.get(documentId)?.customerId ??
      openingBons.find((bon) => bon.id === documentId)?.customerId ??
      null,
    handoverBon,
    repairDueOn,
    subject: (input) => {
      const sale = recorded.get(String(input['saleId']));
      if (sale === undefined) return null;
      const asked = Array.isArray(input['lines'])
        ? (input['lines'] as { itemId: string; qty: number; damaged?: boolean }[])
        : standingPieces(
            sale.lines,
            (itemId) => sale.lines.find((line) => line.itemId === itemId)?.returned ?? 0,
          );
      return saleSubjectOf(sale.saleNumber, sale.lines, asked, {
        customer: sale.customerName,
        owed: sale.bon,
      });
    },
    sales: () => [...recorded.values()],
    rungUp: (saleId) => recorded.has(saleId),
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
      const sale = saleNow(saleId);
      return sale === undefined || sale.cancelled !== null
        ? null
        : { left: sale.left, returned: sale.returnedAmount };
    },
    returnable: (input) => {
      const sale = saleNow(String(input['saleId']));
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
            downPaid: quote.downPaid,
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
          rows: itemIds.map((itemId) => ({
            itemId,
            prices: pricesOf(itemId),
            onHand: onHandOf(itemId),
            pack: deps.item?.(itemId)?.pack ?? null,
            productId: deps.productOf?.(itemId) ?? null,
          })),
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
          rows: priceRuleRows({
            businessId: deps.tenantId,
            categories: itemCategories(),
            items: umumPriced(),
            priceCategories: categories,
            percentOf: (itemCategoryId, categoryId) =>
              priceRules.get(key(itemCategoryId, categoryId)) ?? null,
          }),
          nextCursor: null,
        });
      }
      if (name === 'priceRuleCosts') {
        return Promise.resolve({
          rows: priceRuleCostRows(umumPriced(), (itemId) => deps.item?.(itemId)?.cost ?? null),
          nextCursor: null,
        });
      }
      if (name === 'saleBuyers') {
        return Promise.resolve({
          rows: ((input['saleIds'] ?? []) as readonly string[]).flatMap((saleId) => {
            const name = recorded.get(saleId)?.customerName ?? null;
            return name === null ? [] : [{ saleId, name }];
          }),
          nextCursor: null,
        });
      }
      if (name === 'openingAnswer') {
        return Promise.resolve({ rows: [openingAnswer], nextCursor: null });
      }
      if (name === 'openingBonCustomers') {
        const asked = (input['bonIds'] ?? []) as readonly string[];
        return Promise.resolve({
          rows: openingBons
            .filter((bon) => asked.includes(bon.id))
            .map((bon) => ({
              bonId: bon.id,
              customerId: keptOf(bon.customerId),
              name: everyone().find((row) => row.id === keptOf(bon.customerId))?.name ?? '',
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
        const text = String(input['text'] ?? '');
        const limit = Number(input['limit'] ?? 20);
        const all = everyone().sort((a, b) => b.createdAt - a.createdAt);
        const ids =
          text === ''
            ? all.map((row) => row.id)
            : customerIndex()
                .search(text, limit, NO_SYNONYMS)
                .map((hit) => hit.id);
        return Promise.resolve({
          rows: [...new Set(ids.map(keptOf))].slice(0, limit).flatMap((id) => {
            const row = all.find((one) => one.id === id);
            return row === undefined
              ? []
              : [
                  {
                    id,
                    name: row.name,
                    phone: phoneAt(row.id),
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
      if (name === 'dayReturns') {
        const from = Number(input['from']);
        const to = Number(input['to']);
        const rows = [...recorded.values()].flatMap((sale) => {
          const back = sale.returns.filter((row) => row.at >= from && row.at < to);
          if (sale.cancelled !== null || back.length === 0) return [];
          const place = (itemId: string) => sale.lines.findIndex((line) => line.itemId === itemId);
          return [
            dayReturnRow(
              dayRow(sale),
              back.map((row) => ({ ...row, exchanged: row.exchange !== null })),
              back.flatMap((row) => row.lines).sort((a, b) => place(a.itemId) - place(b.itemId)),
            ),
          ];
        });
        return Promise.resolve({ rows: rows.sort(newestReturnFirst), nextCursor: null });
      }
      if (name === 'findSales') {
        const itemIndex = new FuzzyIndex(deps.itemDocuments?.() ?? []);
        const people = customerIndex();
        const fits = new Map<string, number>();
        for (const word of saleWords(String(input['text']))) {
          const itemIds = new Set(wordHits(itemIndex, word, demoSynonyms()));
          const customerIds = new Set(wordHits(people, word, NO_SYNONYMS));
          const receipt = receiptPart(word);
          const amount = amountSaid(word);
          for (const sale of recorded.values()) {
            if (
              sale.lines.some((line) => itemIds.has(line.itemId)) ||
              (sale.customerId !== null && customerIds.has(sale.customerId)) ||
              (receipt !== null && sale.saleNumber.includes(receipt)) ||
              sale.total === amount
            ) {
              fits.set(sale.id, (fits.get(sale.id) ?? 0) + 1);
            }
          }
        }
        return Promise.resolve({
          rows: bestFits(fits)
            .map((id) => recorded.get(id)!)
            .sort((a, b) => b.soldAt - a.soldAt)
            .slice(0, Number(input['limit'] ?? 200))
            .map(dayRow),
          nextCursor: null,
        });
      }
      const termsOf = (customerId: string, exceptTicketId?: string) =>
        termsAt(
          customerId,
          input['now'] === undefined ? undefined : Number(input['now']),
          exceptTicketId,
        );
      const everyKept = () => everyone().filter((row) => keptOf(row.id) === row.id);
      if (name === 'customers') {
        const rows = everyKept().map((row): CustomerListRow => {
          const mine = recordsOf(row.id);
          const bought = sold.filter(
            (sale) =>
              mine.some((one) => one.id === sale.customerId) &&
              recorded.get(sale.id)?.cancelled === null,
          );
          const lastRepairAt = Math.max(row.createdAt, ...mine.map((one) => one.lastRepairAt ?? 0));
          return {
            id: row.id,
            name: row.name,
            phone: phoneAt(row.id),
            categoryId: termsOf(row.id).categoryId,
            bonOwed: termsOf(row.id).bonOwed,
            owed: termsOf(row.id).owed,
            joined: joinedTo(row.id),
            bonLimit: termsOf(row.id).bonLimit,
            deposit: termsOf(row.id).deposit,
            repairs: mine.reduce((sum, one) => sum + (one.repairs ?? 0), 0),
            purchases: bought.length,
            lastAt: Math.max(lastRepairAt, ...bought.map((sale) => sale.soldAt)),
            lastRepairAt,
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
      if (name === 'handoverBon') {
        const terms = handoverBon(
          String(input['customerId']),
          String(input['ticketId']),
          Number(input['now']),
        );
        return Promise.resolve({ rows: [terms], nextCursor: null });
      }
      if (name === 'quotesSoldTwice') {
        const rows = (input['saleIds'] as readonly string[]).flatMap((id): QuoteSoldTwiceRow[] => {
          const sale = recorded.get(id);
          // Another device sold the made-up one too; its sale is not held here.
          const twice = id === DEMO_QUOTE_TWICE_SALE_ID;
          const quoteNumber = twice
            ? 'P-DEMO-0018'
            : [...quotes.values()].find((quote) => quote.saleId === id)?.quoteNumber;
          if (sale === undefined || quoteNumber === undefined) return [];
          const other = { saleNumber: 'J-DEMO-C4', total: sale.total, byName: 'Rina Wonda' };
          return [
            {
              saleId: id,
              saleNumber: sale.saleNumber,
              quoteNumber,
              sentByName: null,
              customerName: sale.customerName,
              total: sale.total,
              soldAt: sale.soldAt,
              byName: sale.sellerName,
              cancelled: sale.cancelled !== null,
              others: twice ? [{ ...other, soldAt: sale.soldAt - HOUR }] : [],
            },
          ];
        });
        return Promise.resolve({ rows, nextCursor: null });
      }
      if (name === 'arrivedLate') {
        const asked = (ids: unknown, id: string) => (ids as readonly string[]).includes(id);
        const now = clock.now();
        const every = [...recorded.values()];
        // On a sale the demo holds, so it opens from Perlu dicek.
        const earlier = every.find((sale) => sale.saleNumber.startsWith('J-DEMO-B'));
        const late: ArrivedLateSaleRow = {
          id: DEMO_LATE_RETURN_ID,
          kind: 'return',
          saleId: earlier?.id ?? 's-demo-late-return',
          saleNumber: earlier?.saleNumber ?? 'J-K7Q-0019',
          itemName: null,
          at: now - 30 * HOUR,
          deadline: now - 20 * HOUR,
          byName: 'Siti Rahayu',
        };
        const rows = [
          late,
          ...every.flatMap((sale) =>
            sale.returns.map((back): ArrivedLateSaleRow => ({
              id: back.id,
              kind: 'return',
              saleId: sale.id,
              saleNumber: sale.saleNumber,
              itemName: null,
              at: back.at,
              deadline: warrantyEnds(sale.soldAt, RETURN_DAYS),
              byName: back.byName,
            })),
          ),
        ]
          .filter((row) => asked(input['returnIds'], row.id))
          .sort((a, b) => a.at - b.at);
        const claims = every.flatMap((sale) =>
          sale.claims
            .filter((claim) => asked(input['claimIds'], claim.id))
            .map((claim): ArrivedLateSaleRow => {
              const days = warrantyOf(claim.itemId, sale.soldAt);
              return {
                id: claim.id,
                kind: 'claim',
                saleId: sale.id,
                saleNumber: sale.saleNumber,
                itemName: claim.name,
                at: claim.at,
                deadline: days === 0 ? null : warrantyEnds(sale.soldAt, days),
                byName: claim.byName,
              };
            }),
        );
        claims.sort((a, b) => a.at - b.at);
        return Promise.resolve({ rows: [...rows, ...claims], nextCursor: null });
      }
      if (name === 'bonOverdue') {
        return Promise.resolve({
          rows: everyKept()
            .flatMap(({ id, name }) => {
              const { bonOverdue, bonDueAt: earliest } = termsOf(id);
              return bonOverdue > 0 && earliest !== null
                ? [{ customerId: id, name, bonOverdue, bonDueAt: earliest }]
                : [];
            })
            .sort((a, b) => a.bonDueAt - b.bonDueAt),
          nextCursor: null,
        });
      }
      if (name === 'billings') {
        if (!deps.hasPermission(SALES_PERMISSION.bill)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const one = input['customerId'] === undefined ? null : keptOf(String(input['customerId']));
        return Promise.resolve({
          rows: everyKept()
            .filter((row) => one === null || row.id === one)
            .flatMap((row) => billingAt(row, Number(input['now'])) ?? [])
            .filter((row) => one !== null || row.due)
            .sort((a, b) => billingOrder(a, b) || a.customerId.localeCompare(b.customerId)),
          nextCursor: null,
        });
      }
      if (name === 'bonOverLimit') {
        return Promise.resolve({
          rows: everyKept().flatMap(({ id, name }) => {
            const { bonOwed, bonLimit } = termsOf(id);
            return bonOwed > bonLimit ? [{ customerId: id, name, bonOwed, bonLimit }] : [];
          }),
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
                    phone: phoneAt(row.id),
                    createdAt: row.createdAt,
                    updatedBy: null,
                    updatedAt: null,
                    orderCode: orderLinks.get(row.id) ?? null,
                    joined: joinedTo(row.id),
                    ktpAt: ktpsOf(row.id)[0]?.recordedAt ?? null,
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
          rows: ktpsOf(String(input['customerId'])),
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
                dueOn: saleDueOn(sale),
              })),
            ...openingBons
              .filter((bon) => keptOf(bon.customerId) === keptOf(customerId))
              .map((bon) => ({
                documentKind: OPENING_BON_DOCUMENT_KIND,
                documentId: bon.id,
                dueOn: bon.dueOn,
              })),
            ...repairsOwed(customerId)
              .filter((one) => one.bon)
              .map(({ documentId, dueOn }) => ({
                documentKind: REPAIR_DOCUMENT_KIND,
                documentId,
                dueOn,
              })),
            { documentKind: DEPOSIT_DOCUMENT_KIND, documentId: keptOf(customerId), dueOn: null },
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
                keptOf(sale.customerId) === keptOf(String(input['customerId'])) &&
                recorded.get(sale.id)?.cancelled === null,
            )
            .map(({ id, saleNumber, total, pieces, soldAt, items }) => {
              const { returned, exchanged } = dayRow(recorded.get(id)!);
              return { id, saleNumber, total, pieces, soldAt, items, returned, exchanged };
            })
            .sort((a, b) => b.soldAt - a.soldAt),
          nextCursor: null,
        });
      }
      if (name === 'sale') {
        const sale = saleNow(String(input['saleId']));
        return Promise.resolve({
          rows:
            sale === undefined
              ? []
              : [
                  {
                    ...sale,
                    lines: sale.lines.map((line) => ({
                      ...line,
                      warrantyDays: warrantyOf(line.itemId, sale.soldAt),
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
              days: warrantyDaysOf(category.id),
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
      if (name === 'claimedSale') {
        const sale = [...recorded.values()].find((one) =>
          one.claims.some((claim) => claim.id === input['claimId']),
        );
        return Promise.resolve({
          rows: sale === undefined ? [] : [{ saleId: sale.id, soldAt: sale.soldAt }],
          nextCursor: null,
        });
      }
      if (name === 'salesByNumber') {
        const typed = plainNumber(String(input['text']));
        const whole = (one: { readonly saleNumber: string }): number =>
          plainNumber(one.saleNumber) === typed ? 0 : 1;
        const rows = [...recorded.values()]
          .filter((one) => typed !== '' && plainNumber(one.saleNumber).includes(typed))
          .sort((a, b) => whole(a) - whole(b) || b.soldAt - a.soldAt || (a.id < b.id ? 1 : -1))
          .slice(0, Number(input['limit']));
        return Promise.resolve({ rows: rows.map(dayRow), nextCursor: null });
      }
      if (name === 'counterOrders') {
        return Promise.resolve({ rows: orders.rows(Number(input['now'])), nextCursor: null });
      }
      if (name === 'counterOrder') {
        return Promise.resolve({
          rows: orders.brief(String(input['orderId'])),
          nextCursor: null,
        });
      }
      if (name === 'saleItems') {
        return Promise.resolve({
          rows: (input['itemIds'] as readonly string[]).flatMap((id) => {
            const item = deps.item?.(id) ?? null;
            if (item === null) return [];
            const { name, archived } = item;
            return [{ id, name, archived, service: deps.isService?.(id) ?? false }];
          }),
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
      if (name === 'answerOpening') {
        if (!deps.hasPermission(MONEY_PERMISSION.recordAccountMoney)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        openingAnswer =
          input['none'] === true
            ? { none: true, by: deps.sellerName?.() ?? null, at: clock.tick() }
            : { none: false, by: null, at: null };
        deps.notify();
        return Promise.resolve(null);
      }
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
          recordedAt: clock.tick(),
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
        bon.voidedAt = clock.tick();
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
        keepLimits();
        categorySet.set(input['customerId'] as string, categoryId ?? deps.tenantId);
        deps.notify();
        return Promise.resolve(null);
      }
      if (name === 'recordBillSent' || name === 'recordPaymentPromise') {
        if (!deps.hasPermission(SALES_PERMISSION.bill)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const customerId = String(input['customerId']);
        judgeBuyerTerms(book, customerId, false);
        const promisedOn = (input['promisedOn'] as number | null | undefined) ?? null;
        if (promisedOn !== null && !promiseDayOk(promisedOn, clock.now())) {
          throw SALES_REFUSALS.refuse('wrongPromiseDay', { code: 'VALIDATION_FAILED' });
        }
        keepBilling(customerId, name === 'recordBillSent' ? 'sent' : 'promised', promisedOn);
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
            recordedBy: actorId(),
            recordedByName: deps.sellerName?.() ?? null,
            recordedAt: clock.tick(),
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
        keepLimits();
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
          createdAt: clock.tick(),
        };
        added.push(customer);
        deps.notify();
        return Promise.resolve({ customerId: customer.id });
      }
      const heldQuote = (): DemoQuote | null => {
        const saleId = input['saleId'];
        const quote =
          typeof input['quoteId'] === 'string' ? quotes.get(input['quoteId']) : undefined;
        return quote !== undefined && input['quoteLapsed'] !== true && quoteLends(quote, saleId)
          ? quote
          : null;
      };
      const lentNow = (): ReturnType<typeof lentByQuote> | null => {
        const quote = heldQuote();
        return quote === null
          ? null
          : lentByQuote(quote, input['lines'] as readonly { itemId: string; qty: number }[]);
      };
      const buyerCategory = (): string => {
        const customerId = (input['customerId'] as string | null) ?? null;
        return customerId === null ? deps.tenantId : categoryOf(customerId);
      };
      const unitPriceOf = (itemId: string): number | null =>
        lentNow()?.prices.get(itemId) ??
        pricesOf(itemId).find((price) => price.categoryId === buyerCategory())?.price ??
        null;
      const grossOf = (): number => {
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        return lines.reduce((sum, line) => sum + line.qty * (unitPriceOf(line.itemId) ?? 0), 0);
      };
      const discountOf = (): { amount: number; reason: string } | null =>
        (input['discount'] as { amount: number; reason: string } | null | undefined) ?? null;
      const paketsOf = (): (SalePaket & { items: PaketItem[] })[] => {
        const listed = withQuoted([...pakets.values()], lentNow()?.pakets ?? []);
        const asked =
          (input['pakets'] as readonly { paketId: string; count: number }[] | undefined) ?? [];
        const applied = asked.flatMap((one) => {
          const { paketId, count } = one;
          const paket = paketApplied(listed, one, unitPriceOf);
          const saving = paket === undefined ? null : paketSaving(paket, unitPriceOf);
          return paket === undefined || saving === null
            ? []
            : [{ paketId, name: paket.name, count, saving, items: [...paket.items] }];
        });
        // What a swap into it carries of its paket's saving (rules.ts `requireSwapSaving`).
        const carried = input['swapSaving'] as SwapSaving | null | undefined;
        const from = (input['swappedFor'] as SaleRow | undefined)?.id;
        return carried == null || from === undefined
          ? applied
          : [...applied, { paketId: from, count: 1, items: [], ...carried }];
      };
      const totalOf = (): number =>
        grossOf() - paketsSaving(paketsOf()) - (discountOf()?.amount ?? 0);
      if (name === 'sendCounterOrder') {
        const customerId = input['customerId'] as string | null;
        const customer = everyone().find((row) => row.id === customerId);
        const sent = orders.send({
          customer:
            customer === undefined
              ? null
              : {
                  id: customer.id,
                  name: customer.name,
                  phone: customer.phone,
                  categoryId: buyerCategory(),
                },
          lines: (input['lines'] as readonly { itemId: string; qty: number }[]).map((line) => ({
            ...line,
            name: deps.itemName?.(line.itemId) ?? line.itemId,
            unitPrice: unitPriceOf(line.itemId) ?? 0,
          })),
          total: totalOf(),
        });
        deps.notify();
        return Promise.resolve(sent);
      }
      if (name === 'takeCounterOrder' || name === 'closeCounterOrder') {
        const orderId = String(input['orderId']);
        const result =
          name === 'takeCounterOrder'
            ? orders.take(orderId, input['released'] === true)
            : orders.close(orderId, input['why'] as CounterOrderClosed);
        deps.notify();
        return Promise.resolve(result);
      }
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
          quotes.has(id) || recorded.has(id),
        );
        quoteCount += 1;
        const quoteNumber = `P-DEMO-${String(quoteCount).padStart(4, '0')}`;
        const total = totalOf();
        const at = clock.tick();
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
            items: paket.items.map(({ itemId, qty }) => ({ itemId, qty })),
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
        const refusal = quoteStepRefusal('cancel', quoteNow(clock.now(), quote.id)!);
        if (refusal !== null) return Promise.reject(SALES_REFUSALS.refuse(refusal));
        quotes.set(quote.id, {
          ...quote,
          cancelledAt: clock.tick(),
          cancelReason: input['reason'] as string,
        });
        deps.notify();
        return Promise.resolve({ quoteId: quote.id });
      }
      if (name === 'takeQuoteDownPayment') {
        const quote = quotes.get(input['quoteId'] as string);
        if (quote === undefined) return Promise.reject(new DomainError('ENTITY_NOT_FOUND'));
        return (
          deps.takeDeposit?.(quote.customerId, input['payments'] as readonly unknown[]) ??
          Promise.resolve([])
        ).then((entryIds) => {
          const current = quotes.get(quote.id)!;
          quotes.set(quote.id, {
            ...current,
            downPayments: [...(current.downPayments ?? []), ...entryIds],
          });
          deps.notify();
          return { entryIds };
        });
      }
      if (name === 'recordEmptiedCart') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        return Promise.resolve({});
      }
      if (name === 'cancelSale') {
        const sale = saleNow(String(input['saleId']));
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
        if (sale.left > 0) deps.judgeReduction?.({ ...sale, total: sale.left });
        for (const line of sale.lines) {
          if (line.qty === line.returned) continue;
          deps.takeBack?.(
            { itemId: line.itemId, qty: line.qty - line.returned, damaged: false, cause: null },
            { id: sale.id, label: sale.saleNumber },
            String(input['reason']).trim(),
          );
        }
        if (sale.left > 0) {
          deps.cancel?.({ id: sale.id, saleNumber: sale.saleNumber, total: sale.left });
        }
        recorded.set(sale.id, {
          ...sale,
          cancelled: {
            at: clock.tick(),
            byName: deps.sellerName?.() ?? null,
            reason: String(input['reason']),
          },
        });
        // The quote it was made from may be sold again.
        for (const quote of quotes.values()) {
          if (quote.saleId === sale.id) {
            quotes.set(quote.id, { ...quote, saleId: null, saleNumber: null });
          }
        }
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
          warranties.push({ ...one, days: one.days ?? 0, setAt: clock.tick() });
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
        judgeClaim(book, sale, warrantyOf(itemId, sale.soldAt));
        const claimId = `claim-${sale.id}-${String(sale.claims.length + 1)}`;
        deps.swap?.(itemId, qty, {
          id: claimId,
          label: sale.saleNumber,
          saleId: sale.id,
          cause: (input['cause'] as RusakCause | undefined) ?? null,
          reason: String(input['reason']).trim(),
        });
        recorded.set(sale.id, {
          ...sale,
          claims: [
            ...sale.claims,
            {
              id: claimId,
              at: clock.tick(),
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
        if (back.amount > 0) {
          deps.cancel?.({ id: back.sale.id, saleNumber: back.sale.saleNumber, total: back.amount });
        }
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
          id: (input['saleId'] as string | null | undefined) ?? null,
          customerId: input['customerId'] as string | null,
          itemIds: lines.map((line) => line.itemId),
          bon: Number(input['bon'] ?? 0),
          rounding,
          roundingStep,
          discount,
          gross: totalOf() + discount,
          quote: heldQuote(),
        });
        deps.judgePayments?.(
          input['payments'] as DemoSale['payments'],
          input['customerId'] as string | null,
        );
        const total = totalOf() + rounding;
        // Only `exchange` says what the goods brought back were worth.
        const swapped = input['swappedFor'] as SaleRow | undefined;
        const rest = swapped === undefined ? 0 : swapped.total - totalOf();
        if (swapped !== undefined) judgeSwapRest(book, swapped.id, rest);
        if (swapped !== undefined && rest > 0) deps.judgeReduction?.({ ...swapped, total: rest });
        const sellers = orders.sellers(
          (input['orderId'] as string | null | undefined) ?? null,
          (input['servedBy'] as string | null | undefined) ?? null,
          lines,
        );
        sales += 1;
        const soldAt = clock.tick();
        const sale = {
          soldAt,
          id: (input['saleId'] as string | null | undefined) ?? `sale-${String(sales)}`,
          saleNumber: `J-DEMO-${String(sales)}`,
          total,
          lines,
          payments: input['payments'] as DemoSale['payments'],
        };
        const customerId = (input['customerId'] as string | null) ?? null;
        const customer =
          customerId === null ? undefined : everyone().find((row) => row.id === customerId);
        const categoryId = buyerCategory();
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
          ...sellers,
          soldAt,
          settled: true,
          settledAt: soldAt,
          cancelled: null,
          lines: lines.map((line) => ({
            itemId: line.itemId,
            name: deps.itemName?.(line.itemId) ?? line.itemId,
            qty: line.qty,
            unitPrice: unitPriceOf(line.itemId) ?? 0,
            returned: 0,
            warrantyDays: 0,
            productId: deps.productOf?.(line.itemId) ?? null,
            service: deps.isService?.(line.itemId) ?? false,
          })),
          returns: [],
          swaps: NO_SWAPS,
          returnedAmount: 0,
          left: total,
          returnDaysFrom: soldAt,
          depositAfter: 0,
          claims: [],
          exchangedFrom: null,
        });
        if (sellers.order !== null) orderSales.set(String(input['orderId']), sale.id);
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
            soldAt,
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
      if (name === 'setManyPrices') {
        return setPrices(
          list,
          SALES_PERMISSION.setPrices,
          input['prices'] as readonly (PriceRow & { itemId: string })[],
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
      keepLimits();
      const savedAt = clock.tick();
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
      for (const row of categories) everListed.set(row.id, row.bonDays);
      deps.notify();
      return Promise.resolve({ categoryIds: ids });
    },
  };
  return port;
}
