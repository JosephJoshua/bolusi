// The sales module in memory, for the preview and the screen harnesses: the business's price
// categories and item sell prices as a shop might set them. Commands change what the screens read; the rules that refuse
// a change are the real module's job and are tested there.
import { DomainError } from '@bolusi/core';

import { SALES_PERMISSION } from './constants.js';
import type { CategoryPrice, PriceCategoryRow, SaleRow } from './queries.js';

type Input = Readonly<Record<string, unknown>>;

export interface DemoSalesDeps {
  /** The business, whose id Umum carries. */
  readonly tenantId: string;
  readonly hasPermission: (id: string) => boolean;
  /** The product an item is an option of: an option sells at the product's prices. */
  readonly productOf?: ((itemId: string) => string | null) | undefined;
  readonly notify: () => void;
  /** The store's customers, for the sale's customer pick. */
  readonly customers?: (() => readonly DemoCustomer[]) | undefined;
  /** A sale's pieces out of stock and its money into the drawer. */
  readonly sell?: ((sale: DemoSale) => void) | undefined;
  /** An item's name, as a sale line keeps it. */
  readonly itemName?: ((itemId: string) => string) | undefined;
  /** Who is signed in, as the sale names its seller. */
  readonly sellerName?: (() => string) | undefined;
  /** The demo's clock, as a sale stamps its time and Riwayat finds its day. */
  readonly now?: (() => number) | undefined;
}

export interface DemoCustomer {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly createdAt: number;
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
  }[];
}

interface DraftRow {
  readonly id?: string;
  readonly name: string;
  readonly bonLimit: number;
}

export function demoSalesPort(deps: DemoSalesDeps): {
  query: (name: string, input: Input) => Promise<{ rows: readonly unknown[]; nextCursor: null }>;
  run: (name: string, input: Input) => Promise<unknown>;
} {
  let categories: PriceCategoryRow[] = [
    { id: deps.tenantId, name: 'Umum', isUmum: true, bonLimit: 0 },
    { id: 'c-reseller', name: 'Reseller', isUmum: false, bonLimit: 2_000_000 },
    { id: 'c-grosir', name: 'Grosir', isUmum: false, bonLimit: 5_000_000 },
  ];
  let minted = 0;
  let sales = 0;
  // Carts opened for a QR payment, with the number their sale will carry.
  const checkouts = new Map<string, string>();
  // Sales rung up, as the `sale` query reads them.
  const recorded = new Map<string, SaleRow>();
  /** Customers added at the till, before the demo's own. */
  const added: DemoCustomer[] = [];
  /** Every third customer buys at Reseller, as a shop's regular resellers would. */
  const categoryOf = (customerId: string): string => {
    let hash = 0;
    for (const char of customerId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    return hash % 3 === 0 ? 'c-reseller' : deps.tenantId;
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
    let hash = 0;
    for (const char of itemId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    const umum = 150_000 + (hash % 30) * 10_000;
    list.set(key(itemId, deps.tenantId), umum);
    list.set(key(itemId, 'c-reseller'), umum - 20_000);
    // Some items cost a little more in this store.
    if (hash % 3 === 0) store.set(key(itemId, deps.tenantId), umum + 10_000);
  };
  const pricesOf = (itemId: string): CategoryPrice[] => {
    const product = deps.productOf?.(itemId) ?? null;
    // An option's prices are its product's, seeded once for all of them.
    if (product === null) seed(itemId);
    else seed(product);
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
      return {
        categoryId: category.id,
        price: price ?? umum,
        listPrice: of(list, category.id) ?? null,
        storePrice: of(store, category.id) ?? null,
        fromUmum: price === null && !category.isUmum && umum !== null,
        optionList: product === null ? null : (list.get(key(itemId, category.id)) ?? null),
        optionStore: product === null ? null : (store.get(key(itemId, category.id)) ?? null),
        productPrice: ofProduct(category.id) ?? productUmum,
      };
    });
  };
  const setPrices = (
    into: Map<string, number>,
    permission: string,
    rows: readonly { itemId: string; categoryId: string; price: number | null }[],
  ): Promise<unknown> => {
    if (!deps.hasPermission(permission)) {
      return Promise.reject(new DomainError('PERMISSION_DENIED'));
    }
    for (const row of rows) {
      if (deps.productOf?.(row.itemId) == null) seed(row.itemId);
      if (row.price === null) into.delete(key(row.itemId, row.categoryId));
      else into.set(key(row.itemId, row.categoryId), row.price);
    }
    deps.notify();
    return Promise.resolve({});
  };
  return {
    query: (name, input) => {
      if (name === 'priceCategories')
        return Promise.resolve({ rows: categories, nextCursor: null });
      if (name === 'itemPrices') {
        const itemIds = input['itemIds'] as readonly string[];
        return Promise.resolve({
          rows: itemIds.map((itemId) => ({ itemId, prices: pricesOf(itemId) })),
          nextCursor: null,
        });
      }
      if (name === 'saleCustomers') {
        const text = String(input['text'] ?? '').toLowerCase();
        const all = [...added, ...(deps.customers?.() ?? [])].sort(
          (a, b) => b.createdAt - a.createdAt,
        );
        const found = all.filter(
          (row) =>
            text === '' ||
            row.name.toLowerCase().includes(text) ||
            (row.phone ?? '').includes(text),
        );
        return Promise.resolve({
          rows: found.slice(0, Number(input['limit'] ?? 20)).map((row) => ({
            id: row.id,
            name: row.name,
            phone: row.phone,
            // New customers start at Umum.
            categoryId: added.includes(row) ? deps.tenantId : categoryOf(row.id),
          })),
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
            .map((sale) => ({
              id: sale.id,
              saleNumber: sale.saleNumber,
              soldAt: sale.soldAt,
              customerName: sale.customerName,
              sellerName: sale.sellerName,
              total: sale.total,
              pieces: sale.pieces,
              itemNames: sale.lines.map((line) => line.name),
            })),
          nextCursor: null,
        });
      }
      if (name === 'sale') {
        const sale = recorded.get(String(input['saleId']));
        return Promise.resolve({ rows: sale === undefined ? [] : [sale], nextCursor: null });
      }
      return Promise.resolve({ rows: [], nextCursor: null });
    },
    run: (name, input) => {
      if (name === 'addSaleCustomer') {
        const customer = {
          id: `cust-new-${String(added.length + 1)}`,
          name: String(input['name']),
          phone: (input['phone'] as string | null) ?? null,
          createdAt: Date.now(),
        };
        added.push(customer);
        deps.notify();
        return Promise.resolve({ customerId: customer.id });
      }
      const totalOf = (): number => {
        const customerId = input['customerId'] as string | null;
        const categoryId = customerId === null ? deps.tenantId : categoryOf(customerId);
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        return lines.reduce(
          (sum, line) =>
            sum +
            line.qty *
              (pricesOf(line.itemId).find((price) => price.categoryId === categoryId)?.price ?? 0),
          0,
        );
      };
      if (name === 'openCheckout') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const id = input['checkoutId'] as string;
        let saleNumber = checkouts.get(id);
        if (saleNumber === undefined) {
          sales += 1;
          saleNumber = `J-DEMO-${String(sales)}`;
          checkouts.set(id, saleNumber);
        }
        return Promise.resolve({ saleNumber, total: totalOf() });
      }
      if (name === 'recordSale') {
        if (!deps.hasPermission(SALES_PERMISSION.sell)) {
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        }
        const lines = input['lines'] as readonly { itemId: string; qty: number }[];
        const total = totalOf();
        const checkoutId = (input['checkoutId'] as string | null | undefined) ?? null;
        const opened = checkoutId === null ? undefined : checkouts.get(checkoutId);
        if (opened === undefined) sales += 1;
        const sale = {
          id: checkoutId ?? `sale-${String(sales)}`,
          saleNumber: opened ?? `J-DEMO-${String(sales)}`,
          total,
          lines,
          payments: input['payments'] as DemoSale['payments'],
        };
        const customerId = (input['customerId'] as string | null) ?? null;
        const customer =
          customerId === null
            ? undefined
            : [...added, ...(deps.customers?.() ?? [])].find((row) => row.id === customerId);
        const categoryId = customerId === null ? deps.tenantId : categoryOf(customerId);
        recorded.set(sale.id, {
          id: sale.id,
          saleNumber: sale.saleNumber,
          customerId,
          customerName: customer?.name ?? null,
          customerPhone: customer?.phone ?? null,
          categoryId,
          total,
          pieces: lines.reduce((sum, line) => sum + line.qty, 0),
          soldBy: 'u-siti',
          sellerName: deps.sellerName?.() ?? null,
          soldAt: (deps.now ?? Date.now)(),
          settled: true,
          lines: lines.map((line) => ({
            itemId: line.itemId,
            name: deps.itemName?.(line.itemId) ?? line.itemId,
            qty: line.qty,
            unitPrice:
              pricesOf(line.itemId).find((price) => price.categoryId === categoryId)?.price ?? 0,
          })),
        });
        deps.sell?.(sale);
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
      const ids = others.map((row) => row.id ?? `c-new-${String(++minted)}`);
      categories = [
        { id: deps.tenantId, name: umum.name, isUmum: true, bonLimit: umum.bonLimit },
        ...others.map((row, i) => ({
          id: ids[i]!,
          name: row.name,
          isUmum: false,
          bonLimit: row.bonLimit,
        })),
      ];
      deps.notify();
      return Promise.resolve({ categoryIds: ids });
    },
  };
}
