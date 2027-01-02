// "Jual" on the counter PC: the items on the left (type a name, a code or a phone, or press /),
// each priced at the customer's category with its stock, a click adding one; the cart and the
// payment on the right, saved with Enter-free clicks only. The rules live in `useSale`, the same
// as the phone's.
import {
  formatDayInText,
  formatMoney,
  formatNumber,
  formatPhone,
  keepCodeWhole,
  t,
} from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  IconButton,
  Kbd,
  PageHeader,
  SearchField,
  Segmented,
  StatePanel,
  TextArea,
  Tooltip,
  type Crumb,
  useBoxWidth,
} from '@bolusi/ui-web';
import {
  CircleCheck,
  FileText,
  Gift,
  MessageSquareText,
  PauseCircle,
  Plus,
  ShoppingCart,
  Tags,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { StockFigure } from '../../inventory/desktop/StockFigure.js';
import type { DocumentPrinter, ReceiptPrinter } from '../../screen-kit/index.js';
import { usePrintsAlone, type PrinterKind } from '../paper-output.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { ReceiptButtons } from './ReceiptButtons.js';
import { NewCustomerFields } from './NewCustomerFields.js';
import { BonPanel } from './BonPanel.js';
import { KtpDialog } from './CustomerKtp.js';
import { OrderFillDialog } from './OrderFillDialog.js';
import { PriceDialog } from './ItemPrices.js';
import { PartDialog } from '../../inventory/desktop/dialogs.js';
import { useScanSell } from '../scan-sell.js';
import { useNewItem } from '../new-item.js';
import { useOrderFill } from '../order-fill.js';
import { DiscountPanel, DiscountRows } from './DiscountPanel.js';
import { QuoteButtons } from './QuotesPage.js';
import { exchangeLine } from '../sale-exchange.js';
import { QUOTE_DAY_CHOICES, quoteCartLine, quoteValidUntil, useQuoteView } from '../quote-list.js';
import { ti } from '../../inventory/i18n.js';
import { usePriceCheck, type CheckedProduct } from '../../inventory/price-check.js';
import { ConsignedMark } from '../../inventory/desktop/ConsignedMark.js';
import { ChangeCheckDialog, PaymentLines } from '../../money/desktop/PaymentLines.js';
import { useMoneyRuntime } from '../../money/runtime.js';
import { takesPayments } from '../customer-owed.js';
import { BonPayDialog } from './BonPayDialog.js';
import { useJustOpened, useSettledValue, useToastScope } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { useUnclearHint } from '../../money/amount-text-field.js';
import { SYSTEM_ACCOUNT } from '../../money/constants.js';
import { stillToPick } from '../../money/payment-entry.js';
import {
  ActionError,
  QueryPanel,
  overlayOpen,
  typingInField,
  useScanner,
} from '../../screen-kit/desktop/index.js';
import { MoreMenu, type MoreItem } from '../../screen-kit/desktop/more-menu.js';
import { lineCount } from '../cart-packs.js';
import { MAX_QUOTE_NOTE, MAX_SALE_LINES } from '../constants.js';
import { heldLines, heldWhen } from '../held.js';
import { paketItemsText } from '../paket-settings.js';
import { useSentOrders, useWaitingOrders, type SentOrder } from '../counter-order-flow.js';
import { useSalesRuntime } from '../runtime.js';
import {
  CounterOrdersButton,
  CounterOrdersDialog,
  OrderBanner,
  SentPane,
  ServedByField,
} from './CounterOrders.js';
import { overStock, pickStock, shortText } from '../pick-stock.js';
import { tsales } from '../i18n.js';
import {
  qtyInCart,
  checkoutLine,
  emptyingCopy,
  offersHold,
  offersQuote,
  dueNow,
  paymentShown,
  saleHint,
  totalIfApproved,
  saleNextStep,
  useSale,
  useSellTo,
  useNewCustomer,
  useSaleCustomers,
  type CartPick,
  type Sale,
  type SaleDraftKeeping,
  type SellTo,
} from '../sale.js';

const testId = 'sales.desk.sell';

export interface SalePageProps {
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  /** The PC's kept carts: the one in hand and those held. */
  readonly keeping?: SaleDraftKeeping | undefined;
  /** This PC's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Opens this PC's settings, where the receipt printer is picked. */
  readonly onOpenPrinterSettings?: ((printer: PrinterKind) => void) | undefined;
  /** A sale to start for a customer picked on their page (`useSellTo`). */
  readonly sellTo?: SellTo | null | undefined;
  /** Opens the sale of a struk scanned here; absent where this person sees no sales. */
  /** Opens Barang to fill it, for whoever may add items; offered while it holds none. */
  readonly onFillItems?: (() => void) | undefined;
  readonly onOpenSale?: ((saleId: string, soldAt: number) => void) | undefined;
}

/** A dialog over the till: the till's own notes go, and one the dialog's step raises stays. */
function useDialogScope(open: boolean): void {
  useToastScope(open ? 'sell:dialog' : null, { over: true });
}

/** The narrowest list with room for a name beside its stock and price. */
const TIGHT_PX = 380;

export function SalePage({
  place,
  keeping,
  receiptPrinter = null,
  documentPrinter = null,
  onOpenPrinterSettings,
  sellTo = null,
  onFillItems,
  onOpenSale,
}: SalePageProps): React.JSX.Element {
  const sale = useSale(keeping);
  useSellTo(sale, sellTo);
  const fill = useOrderFill(sale);
  const newItem = useNewItem(sale);
  const scanSell = useScanSell(sale, onOpenSale);
  // An item not in Barang yet: its form with the name searched for, then its price.
  const [addingItem, setAddingItem] = useState<string | null>(null);
  const [pricing, setPricing] = useState<{ itemId: string; name: string } | null>(null);
  const [viewingHeld, setViewingHeld] = useState(false);
  const waiting = useWaitingOrders(useSalesRuntime(), Date.now);
  const sent = useSentOrders(Date.now);
  const [viewingOrders, setViewingOrders] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);
  const sentNow = sale.sent ?? sentId;
  const [readingOrder, setReadingOrder] = useState(false);
  const [pickingPaket, setPickingPaket] = useState(false);
  const [text, setText] = useState('');
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const [paging, setPaging] = useState({ key: '', pages: 1 });
  const pages = paging.key === searchText ? paging.pages : 1;
  const [retry, setRetry] = useState(0);
  const check = usePriceCheck(searchText, pages, sale.categoryId, retry);
  const pageRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The cursor goes back to the search once the screen has settled (a closing dialog hands it back
  // to its button first), with its text chosen where the next thing typed replaces it.
  const [toSearch, setToSearch] = useState<{ readonly choose: boolean } | null>(null);
  useEffect(() => {
    if (toSearch === null) return undefined;
    const timer = setTimeout(() => {
      if (overlayOpen()) return;
      searchRef.current?.focus();
      if (toSearch.choose) searchRef.current?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, [toSearch]);
  const backToSearch = (): void => setToSearch({ choose: true });
  /** The one item a code names goes in the cart; any other code is left in the search. */
  // A code that added nothing takes the last "masuk keranjang" away, so it never seems its own.
  const [missed, setMissed] = useState(0);
  useToastScope(missed === 0 ? null : `sell:missed:${String(missed)}`, { over: true });
  const enterCode = (code: string, scanned: boolean): void => {
    // Cleared at once, so a second scan does not type onto the first; put back if not added.
    setText('');
    setToSearch({ choose: false });
    void scanSell.addByCode(code).then((added) => {
      if (added) return;
      setMissed((count) => count + 1);
      setText((now) => (now === '' ? code : now));
      // The next scan, or the next thing typed, takes the place of a code that named nothing. A
      // word searched for with Enter keeps the cursor after it, to be typed on.
      if (scanned || /\d{4}/.test(code)) setToSearch({ choose: true });
    });
  };
  useScanner({
    page: pageRef,
    search: searchRef,
    mark: sale.mark,
    onScan: (code) => enterCode(code, true),
  });
  // Added with the mouse, the search is next; with the keyboard the cursor stays on the row, so
  // Enter again adds another and ↑/↓ go on.
  const addPicked = (pick: CartPick, event: React.MouseEvent): void => {
    sale.add(pick);
    if (event.detail > 0) backToSearch();
  };
  const tableRef = useRef<HTMLTableElement>(null);
  // ↓ from the search reaches the items found; ↑/↓ move between the items (and a colour's own
  // buttons), Enter adds, and ↑ past the first goes back to the search.
  const addButtons = (): HTMLElement[] => [
    ...(tableRef.current?.querySelectorAll<HTMLElement>('tbody button:not(:disabled)') ?? []),
  ];
  const onResultsKey = (event: React.KeyboardEvent<HTMLTableElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Escape') return;
    const buttons = addButtons();
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = event.key === 'Escape' ? -1 : at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) searchRef.current?.focus();
    else buttons[Math.min(next, buttons.length - 1)]?.focus();
  };
  const [picking, setPicking] = useState(false);
  // "… masuk keranjang" is about the cart in hand: it goes once that is saved, held or emptied, and
  // while a dialog is open.
  useToastScope(
    sale.done?.saleId ?? sale.quoteSaved?.quoteId ?? `sell:cart${String(sale.cartKey)}`,
  );
  useDialogScope(
    picking ||
      viewingHeld ||
      viewingOrders ||
      readingOrder ||
      pickingPaket ||
      addingItem !== null ||
      pricing !== null,
  );
  const closing = (set: (open: boolean) => void) => (): void => {
    set(false);
    backToSearch();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen() || typingInField(event.target)) return;
      if (event.key === '/' || (event.key === 'k' && event.ctrlKey)) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const otherCarts =
    sale.held.length === 0
      ? null
      : {
          short: tsales('sales.held.short', { count: sale.held.length }),
          label: tsales('sales.held.openCount', { count: sale.held.length }),
        };

  const ways: readonly MoreItem[] = [
    ...(sale.paketList.length === 0
      ? []
      : [
          {
            key: 'pakets',
            label: tsales('sales.paket.open'),
            icon: Gift,
            onSelect: () => setPickingPaket(true),
          },
        ]),
    ...(fill.available
      ? [
          {
            key: 'order',
            label: tsales('sales.order.open'),
            icon: MessageSquareText,
            onSelect: () => setReadingOrder(true),
          },
        ]
      : []),
  ];
  const wayClass = ways.length > 1 ? 'ml-3 shrink-0 max-[1359px]:hidden' : 'ml-3 shrink-0';

  // Half a laptop's screen: the stock goes under the name, so a name is
  // never squeezed to a letter a line.
  const listRef = useRef<HTMLDivElement>(null);
  const width = useBoxWidth(listRef);
  const tight = width > 0 && width < TIGHT_PX;

  return (
    <div ref={pageRef} className="flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader title={place.title} trail={place.trail} trailLabel={t('core.nav.trail')}>
          <SearchField
            ref={searchRef}
            value={text}
            onChange={setText}
            // A code typed by hand; a scanner's is caught wherever the cursor stands (`useScanner`).
            onEnter={() => {
              if (typed !== '') enterCode(typed, false);
            }}
            onPick={() => addButtons()[0]?.focus()}
            placeholder={tsales('sales.sell.search')}
            label={t('core.action.search')}
            clearLabel={t('core.action.clearSearch')}
            shortcut="/"
            autoFocus
            className="w-full min-w-[204px] max-w-[520px]"
            testId={`${testId}.search`}
          />
          {ways.length > 1 ? (
            // Too narrow for both in words: both behind one button, in words there.
            <div className="ml-3 shrink-0 min-[1360px]:hidden">
              <MoreMenu items={ways} size="field" testId={`${testId}.ways`} />
            </div>
          ) : null}
          {sale.paketList.length > 0 ? (
            // Named in words: a gift alone does not say Paket.
            <Button
              label={tsales('sales.paket.open')}
              icon={Gift}
              variant="secondary"
              size="field"
              onClick={() => setPickingPaket(true)}
              className={wayClass}
              data-testid={`${testId}.paketsOpen`}
            />
          ) : null}
          {fill.available ? (
            <Button
              label={tsales('sales.order.open')}
              icon={MessageSquareText}
              variant="secondary"
              size="field"
              onClick={() => setReadingOrder(true)}
              className={wayClass}
              data-testid={`${testId}.orderOpen`}
            />
          ) : null}
          <CounterOrdersButton
            waiting={waiting}
            sent={sent}
            onOpen={() => setViewingOrders(true)}
            testId={testId}
          />
          {otherCarts === null ? null : (
            // Below 1600 it says "1 ditahan" in place of the longer words and the icon: a bare
            // number beside a cart read as what is in the cart in hand.
            <Button
              label={otherCarts.label}
              icon={PauseCircle}
              variant="secondary"
              size="field"
              onClick={() => setViewingHeld(true)}
              className="ml-3 shrink-0 max-[1599px]:[&>span]:hidden max-[1599px]:[&>svg]:hidden"
              trailing={
                <b className="tabular whitespace-nowrap font-semibold min-[1600px]:hidden">
                  {otherCarts.short}
                </b>
              }
              title={otherCarts.label}
              aria-label={otherCarts.label}
              data-testid={`${testId}.heldOpen`}
            />
          )}
        </PageHeader>
        <div ref={listRef} className="min-h-0 flex-1 scroll-pane-6 pb-6">
          {sale.full ? (
            <div className="pb-3">
              <Banner tone="warning" message={tsales('sales.sell.full', { max: MAX_SALE_LINES })} />
            </div>
          ) : null}
          <QueryPanel query={check.query} onRetry={() => setRetry((n) => n + 1)}>
            {(products) =>
              products.length === 0 ? (
                searchText !== '' && newItem.available && !sale.full ? (
                  // Not in Barang: whoever may add items is offered to add it, right here.
                  <StatePanel
                    icon={Tags}
                    title={tsales('sales.sell.notInBarang', { name: searchText })}
                    action={
                      <Button
                        label={ti('inventory.pick.addNew', { name: searchText })}
                        icon={Plus}
                        variant="secondary"
                        onClick={() => setAddingItem(searchText)}
                        data-testid={`${testId}.addNew`}
                      />
                    }
                  />
                ) : (
                  <StatePanel
                    icon={Tags}
                    title={
                      searchText === ''
                        ? ti('inventory.list.emptyTitle')
                        : t('core.status.noMatches')
                    }
                    action={
                      searchText === '' && onFillItems !== undefined ? (
                        <Button
                          label={ti('inventory.list.fill')}
                          icon={Plus}
                          onClick={onFillItems}
                          data-testid={`${testId}.fillItems`}
                        />
                      ) : undefined
                    }
                  />
                )
              ) : (
                <>
                  <table
                    ref={tableRef}
                    onKeyDown={onResultsKey}
                    className="-mx-2 w-[calc(100%+1rem)] table-fixed border-collapse text-left"
                    data-testid={`${testId}.table`}
                  >
                    <colgroup>
                      <col />
                      {tight ? null : <col className="w-[72px]" />}
                      <col className={tight ? 'w-[104px]' : 'w-[128px]'} />
                      <col className="w-[40px]" />
                    </colgroup>
                    <thead>
                      <tr className="border-b border-border text-small text-text-muted">
                        <th className="py-2 pl-2 pr-4 font-medium">
                          {ti('inventory.desk.col.name')}
                        </th>
                        {tight ? null : (
                          <th className="px-3 py-2 text-right font-medium">
                            {ti('inventory.desk.col.stock')}
                          </th>
                        )}
                        <th className="py-2 pl-3 text-right font-medium">
                          {sale.categoryName === ''
                            ? tsales('sales.sell.price')
                            : tsales('sales.sell.buysAt', { category: sale.categoryName })}
                        </th>
                        <th aria-hidden />
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((product) => (
                        <ProductRow
                          key={product.key}
                          product={product}
                          sale={sale}
                          tight={tight}
                          onAdd={addPicked}
                        />
                      ))}
                    </tbody>
                  </table>
                  {check.hasMore ? (
                    <div className="flex justify-center py-4">
                      <Button
                        label={ti('inventory.priceCheck.more')}
                        onClick={() => setPaging({ key: searchText, pages: pages + 1 })}
                        data-testid={`${testId}.more`}
                      />
                    </div>
                  ) : null}
                </>
              )
            }
          </QueryPanel>
          {newItem.available &&
          typed !== '' &&
          !sale.full &&
          check.query.status === 'ready' &&
          check.query.data.length > 0 ? (
            <div className="pt-3">
              <Button
                label={ti('inventory.pick.addNew', { name: typed })}
                icon={Plus}
                variant="secondary"
                onClick={() => setAddingItem(typed)}
                data-testid={`${testId}.addNew`}
              />
            </div>
          ) : null}
        </div>
      </div>
      {/* What is open on one cart (its discount box, a dialog) is never open on the next. */}
      <UnreadFields key={sale.cartKey}>
        <CartPane
          sale={sale}
          printer={receiptPrinter}
          documents={documentPrinter}
          onOpenSettings={onOpenPrinterSettings}
          onPickCustomer={() => setPicking(true)}
          onOpenHeld={() => setViewingHeld(true)}
          onNext={backToSearch}
          sent={
            sentNow === null
              ? null
              : {
                  order: sent.find((order) => order.id === sentNow),
                  close: () => {
                    sale.closeSent();
                    setSentId(null);
                    backToSearch();
                  },
                }
          }
        />
      </UnreadFields>
      {picking ? <CustomerDialog sale={sale} onClose={closing(setPicking)} /> : null}
      {viewingOrders ? (
        <CounterOrdersDialog
          sale={sale}
          waiting={waiting}
          sent={sent}
          onOpenSent={setSentId}
          onClose={closing(setViewingOrders)}
          testId={`${testId}.orders`}
        />
      ) : null}
      {viewingHeld ? <HeldDialog sale={sale} onClose={closing(setViewingHeld)} /> : null}
      {pickingPaket ? <PaketDialog sale={sale} onClose={closing(setPickingPaket)} /> : null}
      {addingItem === null ? null : (
        <PartDialog
          name={addingItem}
          saveLabel={newItem.priceList === null ? undefined : tsales('sales.sell.newItemNext')}
          onClose={() => setAddingItem(null)}
          onDone={(itemId, name) => {
            setAddingItem(null);
            setText('');
            if (newItem.priceList === null) newItem.addToCart(itemId, name);
            else setPricing({ itemId, name });
          }}
        />
      )}
      {pricing === null || newItem.priceList === null ? null : (
        // Saved or closed without a price, the item is in Barang now and goes into the cart.
        <PriceDialog
          itemId={pricing.itemId}
          itemName={pricing.name}
          forProduct={false}
          optionName={null}
          list={newItem.priceList}
          cost={null}
          onClose={() => {
            newItem.addToCart(pricing.itemId, pricing.name);
            setPricing(null);
          }}
          onDone={() => {
            newItem.addToCart(pricing.itemId, pricing.name);
            setPricing(null);
          }}
        />
      )}
      {readingOrder ? (
        <OrderFillDialog
          fill={fill}
          onClose={closing(setReadingOrder)}
          testId={`${testId}.order`}
        />
      ) : null}
    </div>
  );
}

/**
 * One product row: a lone item is a click as a whole (or its + button); a product's colours, under
 * its name, are each a click.
 */
function ProductRow({
  product,
  sale,
  tight,
  onAdd,
}: {
  readonly product: CheckedProduct;
  readonly sale: Sale;
  /** The list is too narrow for a stock column: the stock stands under the name. */
  readonly tight: boolean;
  readonly onAdd: (pick: CartPick, event: React.MouseEvent) => void;
}): React.JSX.Element {
  const row = `${testId}.row.${product.key}`;
  const price = product.prices?.find((one) => one.categoryId === sale.categoryId)?.price ?? null;
  const lone = product.options === null;
  const add = (event: React.MouseEvent): void =>
    onAdd({ itemId: product.key, name: product.name, onHand: product.onHand }, event);
  const count = lone ? qtyInCart(sale, product.key) : 0;
  return (
    <tr
      className={`group relative border-b border-border align-top ${lone ? 'cursor-pointer hover:bg-surface-alt active:bg-info-bg' : ''}`}
      onClick={lone ? add : undefined}
      data-testid={row}
    >
      <td className="py-2 pl-2 pr-4">
        {lone ? (
          // The whole row adds it: the button's box covers the row, whose click adds one piece.
          <button
            type="button"
            aria-label={tsales('sales.sell.add', { name: product.name })}
            className="block min-h-6 w-full cursor-pointer break-words text-left text-body font-semibold text-text after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary"
            data-testid={`${row}.add`}
          >
            {product.name}
          </button>
        ) : (
          <div className="break-words text-body font-semibold text-text">{product.name}</div>
        )}
        {product.fits === null && product.code === null ? null : (
          <div className="break-words text-small text-text-muted">
            {[product.code, product.fits].filter((s) => s !== null && s !== '').join(' · ')}
          </div>
        )}
        {tight && lone ? (
          <div className="text-small text-text-muted">
            {product.onHand === null ? (
              pickStock(null)
            ) : (
              <>
                {ti('inventory.desk.col.stock')}{' '}
                <StockFigure onHand={product.onHand} className="" />
              </>
            )}
          </div>
        ) : null}
        {product.consigned ? <ConsignedMark testId={`${row}.consigned`} /> : null}
        {count > 0 ? (
          <div className="text-small font-semibold text-primary" data-testid={`${row}.inCart`}>
            {tsales('sales.sell.inCart', { count })}
          </div>
        ) : null}
        {product.options === null ? null : (
          <ul className="mt-1.5 flex flex-wrap gap-1.5" data-testid={`${row}.options`}>
            {product.options.map((option) => {
              const name = `${product.name} ${option.label}`;
              const inCart = qtyInCart(sale, option.id);
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    // A locked cart says why it takes nothing, so its buttons stay live.
                    onClick={(event) =>
                      onAdd({ itemId: option.id, name, onHand: option.onHand }, event)
                    }
                    aria-label={tsales('sales.sell.add', { name })}
                    className={`flex min-h-8 items-center gap-1.5 rounded-xs border px-2 text-small hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${inCart > 0 ? 'border-primary' : 'border-border'}`}
                    data-testid={`${row}.option.${option.id}`}
                  >
                    <span className={option.onHand > 0 ? 'text-text' : 'text-text-muted'}>
                      {option.label}
                    </span>
                    <StockFigure onHand={option.onHand} className="" />
                    {option.ownPrice === null ? null : (
                      <span className="tabular text-text-muted">
                        {formatMoney(option.ownPrice)}
                      </span>
                    )}
                    {inCart > 0 ? (
                      <span className="tabular font-semibold text-primary">×{inCart}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </td>
      {tight ? null : (
        <td className="px-3 py-2 text-right">
          {!lone ? null : product.onHand === null ? (
            <span className="text-body text-text-muted">{pickStock(null)}</span>
          ) : (
            <StockFigure onHand={product.onHand} />
          )}
        </td>
      )}
      <td className="tabular py-2 pl-3 text-right text-body font-semibold text-text">
        {price === null ? (
          <span className="text-small font-normal text-text-muted">
            {tsales('sales.sell.noPriceShort')}
          </span>
        ) : (
          formatMoney(price)
        )}
      </td>
      <td className="py-2 pr-2">
        {lone ? (
          <Plus
            size={18}
            aria-hidden
            className="ml-auto mt-0.5 text-text-muted group-hover:text-primary group-focus-within:text-primary"
          />
        ) : null}
      </td>
    </tr>
  );
}

/** The sale just saved: its change, and its receipt to print or send. */
function DonePane({
  sale,
  printer,
  documents,
  onOpenSettings,
  onNext,
  frame,
  pane,
}: {
  readonly sale: Sale;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  /** The next customer: the cursor goes to the search. */
  readonly onNext: () => void;
  readonly frame: string;
  readonly pane: string;
}): React.JSX.Element {
  const done = sale.done!;
  // The change, or what goods worth less leave of those brought back: handed over either way.
  const back = done.exchange?.cashBack ?? 0;
  const receipt = useSaleReceipt(done.saleId, printer, documents);
  usePrintsAlone(done.saleId, receipt, printer);
  // It stands where the save was: the second press of a double one must not take the change away
  // before it is read. Then the cursor goes on it, unless it is already somewhere.
  const held = useJustOpened();
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!held && document.activeElement === document.body) next.current?.focus();
  }, [held]);
  return (
    <aside className={frame} data-testid={`${pane}.done`}>
      <div className="flex items-center gap-2 px-4 pb-3 pt-[17px]">
        <CircleCheck className="size-6 shrink-0 text-success" aria-hidden />
        <h2 className="text-title font-semibold text-text">
          {tsales(done.exchange === null ? 'sales.done.title' : 'sales.exchange.saved')}
        </h2>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-1">
        <p className="tabular text-body text-text-muted">
          {tsales('sales.done.summary', {
            number: done.saleNumber,
            amount: formatMoney(done.total),
          })}
        </p>
        {done.change > 0 || back > 0 ? (
          <div
            className="rounded-sm border border-border bg-surface-alt p-4"
            data-testid={`${pane}.change`}
          >
            <div className="text-body text-text-muted">
              {tsales(done.change > 0 ? 'sales.done.change' : 'sales.exchange.doneBack')}
            </div>
            <div className="tabular text-display font-semibold text-text">
              {formatMoney(done.change > 0 ? done.change : back)}
            </div>
          </div>
        ) : done.cash ? (
          <p className="text-body text-text-muted">{tsales('sales.done.exact')}</p>
        ) : null}
        {done.exchange === null ? null : (
          <p className="tabular text-body text-text" data-testid={`${pane}.exchange`}>
            {done.exchange.paid > 0 ? (
              <span className="block font-semibold">
                {tsales('sales.exchange.paid', { amount: formatMoney(done.exchange.paid) })}
              </span>
            ) : null}
            {tsales('sales.exchange.done', {
              amount: formatMoney(done.exchange.amount),
              number: keepCodeWhole(done.exchange.saleNumber),
            })}
            {done.exchange.waits === 0 ? null : (
              <span className="block text-text-muted">
                {tsales('sales.return.confirmLater', {
                  amount: formatMoney(done.exchange.waits),
                })}
              </span>
            )}
          </p>
        )}
        {done.bon > 0 ? (
          <p className="tabular text-body text-text" data-testid={`${pane}.bon`}>
            {done.exchange === null && done.total > done.bon ? (
              <span className="block font-semibold">
                {tsales('sales.exchange.paid', { amount: formatMoney(done.total - done.bon) })}
              </span>
            ) : null}
            {tsales('sales.done.bon', {
              amount: formatMoney(done.bon),
              name: done.customerName ?? '',
            })}
          </p>
        ) : null}
        <ReceiptButtons receipt={receipt} onOpenSettings={onOpenSettings} testId={pane} />
      </div>
      <div className="border-t border-border p-4">
        <Button
          label={tsales('sales.done.new')}
          variant="primary"
          icon={Plus}
          onClick={() => {
            sale.startNew();
            onNext();
          }}
          disabled={held}
          className="w-full"
          ref={next}
          data-testid={`${pane}.new`}
        />
      </div>
    </aside>
  );
}

/** The quote just saved: its number and total, printed or sent to the buyer, then a new cart. */
function QuoteSavedPane({
  sale,
  printer,
  documents,
  onOpenSettings,
  onNext,
  frame,
  pane,
}: {
  readonly sale: Sale;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  /** The next customer: the cursor goes to the search. */
  readonly onNext: () => void;
  readonly frame: string;
  readonly pane: string;
}): React.JSX.Element {
  const saved = sale.quoteSaved!;
  const view = useQuoteView(saved.quoteId, Date.now, printer, documents);
  return (
    <aside className={frame} data-testid={`${pane}.quoteSaved`}>
      <div className="flex items-center gap-2 px-4 pb-3 pt-[17px]">
        <CircleCheck className="size-6 shrink-0 text-success" aria-hidden />
        <h2 className="text-title font-semibold text-text">{tsales('sales.quote.saved')}</h2>
      </div>
      <div className="flex flex-1 flex-col gap-4 px-4">
        <p className="tabular text-body text-text-muted">
          {tsales('sales.quote.savedSummary', {
            number: keepCodeWhole(saved.quoteNumber),
            amount: formatMoney(saved.total),
          })}
          <br />
          {tsales('sales.quote.savedFor', {
            name: saved.customerName,
            date: formatDayInText(saved.validUntil),
          })}
        </p>
        <QuoteButtons view={view} onOpenSettings={onOpenSettings} testId={pane} />
      </div>
      <div className="border-t border-border p-4">
        <Button
          label={tsales('sales.quote.new')}
          icon={Plus}
          variant="primary"
          onClick={() => {
            sale.closeQuoteSaved();
            onNext();
          }}
          className="w-full"
          autoFocus
          data-testid={`${pane}.new`}
        />
      </div>
    </aside>
  );
}

/**
 * "Simpan penawaran": the cart, priced for its customer, kept as a quote until the day picked, with
 * a note for the buyer; nothing is sold and no stock moves.
 */
function QuoteSaveDialog({
  sale,
  onClose,
  testId: id,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const [days, setDays] = useState<string>('7');
  const [note, setNote] = useState('');
  const validUntil = quoteValidUntil(Date.now(), Number(days));
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.quote.save')}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={<ActionError errorCode={sale.runner.errorCode} onDismiss={sale.runner.clearError} />}
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${id}.close`}
          />
          <Button
            label={tsales('sales.quote.save')}
            variant="primary"
            busy={sale.runner.busy}
            onClick={() => sale.saveQuote(validUntil, note)}
            data-testid={`${id}.primary`}
          />
        </>
      }
      testId={id}
    >
      <div className="flex flex-col gap-4">
        <div>
          <div className="text-body font-semibold text-text">{sale.customer?.name ?? ''}</div>
          <div className="tabular text-title font-semibold text-text" data-testid={`${id}.total`}>
            {sale.total === null ? '…' : formatMoney(sale.total)}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Segmented
            label={tsales('sales.quote.validFor')}
            options={QUOTE_DAY_CHOICES.map((count) => ({
              value: String(count),
              label: tsales('sales.quote.days', { count }),
            }))}
            value={days}
            onChange={setDays}
            testId={`${id}.days`}
          />
          <p className="text-small text-text-muted" data-testid={`${id}.until`}>
            {tsales('sales.quote.validUntil', { date: formatDayInText(validUntil) })}
          </p>
        </div>
        <TextArea
          label={tsales('sales.quote.note')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={tsales('sales.quote.notePlaceholder')}
          maxLength={MAX_QUOTE_NOTE}
          rows={3}
          data-testid={`${id}.note`}
        />
      </div>
    </Dialog>
  );
}

/** The right side: who buys, the cart, the total and the payment, or the sale just saved. */
/** Keys named the same on every keyboard layout. */
const PAY_KEY = 'F4';
const SAVE_KEYS = 'Ctrl+Enter';

/**
 * One line over the save: its words on the left and its amount on the right, in the cart's own
 * column of amounts. The last line `leads`: what to take now, or the change to give.
 */
function DueLine({
  line,
  leads,
  testId,
}: {
  readonly line: string;
  readonly leads: boolean;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  // An amount holds no plain space, so the last one parts it from its words.
  const at = line.lastIndexOf(' ');
  const amount = line.slice(at + 1);
  const size = leads ? 'text-title' : 'text-body';
  if (at < 0 || !amount.startsWith('Rp')) {
    return (
      <p className={`tabular font-semibold text-text ${size}`} data-testid={testId}>
        {line}
      </p>
    );
  }
  return (
    <p className="flex items-baseline justify-between gap-3 text-text" data-testid={testId}>
      <span className="text-body">{line.slice(0, at)}</span>{' '}
      <span className={`tabular shrink-0 font-semibold ${size}`}>{amount}</span>
    </p>
  );
}

function CartPane({
  sale,
  printer,
  documents,
  onOpenSettings,
  onPickCustomer,
  onOpenHeld,
  onNext,
  sent,
}: {
  readonly sale: Sale;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly onPickCustomer: () => void;
  readonly onOpenHeld: () => void;
  readonly onNext: () => void;
  /** An order this salesperson sent, shown in the cart's place until it is closed. */
  readonly sent: { readonly order: SentOrder | undefined; readonly close: () => void } | null;
}): React.JSX.Element {
  const pane = `${testId}.cart`;
  const [clearing, setClearing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const [payingOld, setPayingOld] = useState(false);
  const [readingKtp, setReadingKtp] = useState(false);
  useDialogScope(
    clearing || dropping || quoting || payingOld || readingKtp || sale.changeCheck.asking !== null,
  );
  const canTake = takesPayments(useMoneyRuntime().hasPermission);
  const emptying = emptyingCopy(sale);
  const unread = useHasUnread();
  const unclear = useUnclearHint();
  // A method picked brings up its amount and, for cash, what was handed over: all of it is in sight.
  const paying = useRef<HTMLDivElement>(null);
  const methods = sale.payment.lines.map((line) => line.account).join(' ');
  const paid = sale.payment.lines.some((line) => !stillToPick(line.account, sale.accounts));
  // A way of paying someone picked; cash alone, or a DP kept from a quote, was not.
  const wayPicked =
    paid &&
    sale.accounts.length > 0 &&
    sale.payment.lines.some(
      (line) =>
        line.account !== SYSTEM_ACCOUNT.customerDeposits &&
        !stillToPick(line.account, sale.accounts),
    );
  useEffect(() => {
    if (paid) paying.current?.scrollIntoView?.({ block: 'end' });
  }, [methods, paid]);
  const step = saleNextStep(sale);
  const next = { ...step, disabled: step.disabled || unread };
  // An empty cart says what to do in its own panel, so the footer does not say it again.
  const hint = sale.lines.length === 0 ? null : unread ? unclear : saleHint(sale);
  const due = checkoutLine(sale);
  // Said once: over the save when that is the whole total, among the cart's sums when it is not.
  const totalBelow =
    sale.total !== null &&
    due?.split('\n')[0] ===
      tsales('sales.checkout.dueLine', { amount: formatMoney(sale.total + sale.rounding) });
  const ifApproved = totalIfApproved(sale);
  // From anywhere on the page: F4 goes to how it is paid, Ctrl+Enter presses the main button, so
  // a sale goes from search to saved without the mouse (the same Ctrl+Enter as Servisan baru).
  const keys = useRef({ next, busy: sale.runner.busy || sale.discount.runner.busy });
  keys.current = { next, busy: sale.runner.busy || sale.discount.runner.busy };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === PAY_KEY) {
        const first = document.querySelector<HTMLElement>(
          `[data-testid="${pane}.pay"] :is(input, button):not(:disabled)`,
        );
        if (first === null) return;
        event.preventDefault();
        first.focus();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        const { next: step, busy } = keys.current;
        if (!step.disabled && !busy) step.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pane]);
  const frame =
    'flex w-[300px] lg:w-[360px] xl:w-[440px] shrink-0 flex-col border-l border-border bg-surface';
  if (sale.quoteSaved !== null) {
    return (
      <QuoteSavedPane
        sale={sale}
        printer={printer}
        documents={documents}
        onOpenSettings={onOpenSettings}
        onNext={onNext}
        frame={frame}
        pane={pane}
      />
    );
  }
  if (sent !== null) {
    return (
      <SentPane
        sale={sale}
        order={sent.order}
        onDone={sent.close}
        frame={frame}
        testId={`${pane}.sent`}
      />
    );
  }
  const fromQuote = sale.quote === null ? null : quoteCartLine(sale.quote);
  if (sale.done !== null) {
    return (
      <DonePane
        sale={sale}
        printer={printer}
        documents={documents}
        onOpenSettings={onOpenSettings}
        onNext={onNext}
        frame={frame}
        pane={pane}
      />
    );
  }
  return (
    <aside className={frame} data-testid={pane}>
      {sale.picksCustomer ? (
        <button
          type="button"
          onClick={onPickCustomer}
          className="flex items-center gap-3 border-b border-border px-4 py-3 text-left hover:bg-surface-alt"
          data-testid={`${pane}.customer`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-small text-text-muted">{tsales('sales.sell.customer')}</div>
            <div className="break-words text-body font-semibold text-text">
              {sale.customer?.name ?? tsales('sales.sell.anyone')}
            </div>
            {sale.customer !== null && sale.hasCategories && sale.categoryName !== '' ? (
              <div className="text-small font-semibold text-text-muted">
                {tsales('sales.sell.buysAt', { category: sale.categoryName })}
              </div>
            ) : null}
          </div>
          <span className="text-body font-semibold text-primary">
            {tsales(
              sale.customer === null ? 'sales.sell.pickCustomer' : 'sales.sell.changeCustomer',
            )}
          </span>
        </button>
      ) : null}
      {/* "Tukar barang": whose goods this cart replaces and what they are worth. */}
      {sale.exchange === null ? null : (
        <div className="px-4 pt-3" data-testid={`${pane}.exchange`}>
          <Banner
            tone={exchangeLine(sale.exchange).tone}
            message={exchangeLine(sale.exchange).message}
            action={
              sale.locked ? undefined : (
                <Button
                  label={tsales('sales.exchange.drop')}
                  size="sm"
                  variant="text"
                  edge="start"
                  onClick={sale.lines.length === 0 ? sale.exchange.detach : () => setDropping(true)}
                  data-testid={`${pane}.exchangeDetach`}
                />
              )
            }
          />
        </div>
      )}
      <div className="min-h-0 flex-1 scroll-pane-4">
        <OrderBanner sale={sale} testId={pane} />
        {/* A cart taken from a quote says whether its prices still hold, and lets go of it. It scrolls
            with the goods, which a short window has little room for. */}
        {fromQuote === null ? null : (
          <div className="pt-3" data-testid={`${pane}.quote`}>
            <Banner
              tone={fromQuote.variant}
              message={fromQuote.message}
              action={
                sale.locked || sale.quote?.detach == null ? undefined : (
                  <Button
                    label={tsales('sales.quote.detach')}
                    size="sm"
                    variant="text"
                    edge="start"
                    onClick={sale.quote.detach}
                    data-testid={`${pane}.quoteDetach`}
                  />
                )
              }
            />
          </div>
        )}
        {sale.lines.length === 0 ? (
          <StatePanel
            icon={ShoppingCart}
            title={tsales(sale.exchange === null ? 'sales.sell.cartEmpty' : 'sales.exchange.pick')}
            hint={tsales('sales.sell.cartEmptyHint')}
            action={
              sale.exchange === null && sale.held.length > 0 ? (
                <Button
                  label={tsales('sales.held.carryOn')}
                  icon={PauseCircle}
                  variant="secondary"
                  onClick={onOpenHeld}
                  data-testid={`${pane}.heldOpen`}
                />
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="flex items-center justify-between overflow-x-clip pt-3">
              <span className="whitespace-nowrap text-small font-semibold text-text">
                {tsales('sales.sell.cartSummary', { pieces: formatNumber(sale.pieces) })}
              </span>
              {/* One whose discount waits may be set aside for the next customer. */}
              <span className="flex items-center gap-4">
                {!offersHold(sale) ? null : (
                  <Button
                    label={tsales('sales.held.hold')}
                    icon={PauseCircle}
                    variant="text"
                    size="sm"
                    edge={sale.locked ? 'end' : 'start'}
                    onClick={sale.hold}
                    disabled={!sale.canHold}
                    data-testid={`${pane}.hold`}
                  />
                )}
                {sale.locked ? null : (
                  <Button
                    label={emptying.short}
                    aria-label={emptying.label}
                    variant="dangerText"
                    size="sm"
                    edge="end"
                    onClick={() => setClearing(true)}
                    data-testid={`${pane}.clear`}
                  />
                )}
              </span>
            </div>
            {sale.locked ? (
              <p className="pt-1 text-small text-text-muted" data-testid={`${pane}.locked`}>
                {sale.lockedText}
              </p>
            ) : null}
            <ul className="flex flex-col" data-testid={`${pane}.lines`}>
              {sale.lines.map((line) => {
                const lineHint =
                  line.unitPrice === null
                    ? tsales(
                        sale.setsPrices ? 'sales.checkout.noPriceOwn' : 'sales.checkout.noPrice',
                        {
                          category: sale.categoryName,
                        },
                      )
                    : line.onHand !== null && overStock(line)
                      ? tsales('sales.checkout.overStock', {
                          stock: shortText(line.onHand, line.qty),
                        })
                      : undefined;
                const count = lineCount(line);
                return (
                  <li
                    key={line.itemId}
                    className="border-b border-border py-2"
                    data-testid={`${pane}.line.${line.itemId}`}
                  >
                    {/* An item line reads the same everywhere: its name and the cross, the unit it is
                      counted in, how many, then its amount over the price of one. */}
                    <div className="flex items-start gap-2">
                      <div
                        className="min-w-0 flex-1 break-words text-body font-semibold text-text"
                        data-testid={`${pane}.line.${line.itemId}.name`}
                      >
                        {line.name}
                      </div>
                      {sale.locked ? null : (
                        <IconButton
                          icon={X}
                          label={`${tsales('sales.checkout.remove')} ${line.name}`}
                          onClick={() => sale.remove(line.itemId)}
                          className="-my-1.5 -mr-2"
                          data-testid={`${pane}.line.${line.itemId}.remove`}
                        />
                      )}
                    </div>
                    {sale.locked || count.units.length === 0 ? null : (
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <Segmented
                          label={tsales('sales.checkout.qtyOf', { name: line.name })}
                          options={count.units}
                          value={count.unit}
                          onChange={(unit) => sale.setUnit(line.itemId, unit)}
                          size="sm"
                          testId={`${pane}.line.${line.itemId}.unit`}
                        />
                        {count.total === null ? null : (
                          <span
                            className="tabular text-small text-text-muted"
                            data-testid={`${pane}.line.${line.itemId}.pieces`}
                          >
                            {count.total}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="mt-1 flex items-center gap-2">
                      {sale.locked ? (
                        <span
                          className="tabular min-w-0 flex-1 text-body text-text-muted"
                          data-testid={`${pane}.line.${line.itemId}.qtyText`}
                        >
                          {line.unitPrice === null
                            ? tsales('sales.checkout.qtyLocked', { qty: line.qty })
                            : tsales('sales.checkout.qtyTimes', {
                                qty: line.qty,
                                price: formatMoney(line.unitPrice),
                              })}
                        </span>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <QtyField
                            label={count.unit === 'piece' ? line.name : count.label}
                            labelHidden
                            value={count.value}
                            onChange={(typed) => sale.setQty(line.itemId, count.pieces(typed))}
                            min={1}
                            max={count.max}
                            testId={`${pane}.line.${line.itemId}.qty`}
                          />
                        </div>
                      )}
                      <div className="shrink-0 text-right">
                        <div className="tabular text-body font-semibold text-text">
                          {line.amount === null ? '' : formatMoney(line.amount)}
                        </div>
                        {line.unitPrice === null || sale.locked ? null : (
                          <div className="tabular text-small text-text-muted">
                            {line.onHand === null
                              ? formatMoney(line.unitPrice)
                              : tsales('sales.checkout.each', {
                                  price: formatMoney(line.unitPrice),
                                })}
                          </div>
                        )}
                      </div>
                    </div>
                    {lineHint === undefined ? null : (
                      <p
                        className="mt-1 text-small text-warning"
                        data-testid={`${pane}.line.${line.itemId}.hint`}
                      >
                        {lineHint}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {sale.pays ? (
              <DiscountPanel
                sale={sale}
                opened={discounting}
                onOpen={() => setDiscounting(true)}
                onClose={() => setDiscounting(false)}
                testId={`${pane}.discount`}
              />
            ) : null}
            <DiscountRows sale={sale} testId={pane} />
            {totalBelow ? null : (
              <div
                className={
                  sale.discount.applied > 0 || sale.rounding !== 0
                    ? 'flex items-baseline justify-between border-t border-border py-3'
                    : 'flex items-baseline justify-between py-3'
                }
                data-testid={`${pane}.total`}
              >
                <span className="text-body font-semibold text-text">
                  {tsales(
                    sale.exchange === null || sale.exchange.blocked
                      ? 'sales.checkout.total'
                      : 'sales.exchange.newGoods',
                  )}
                </span>
                <span className={`tabular font-semibold text-text text-body`}>
                  {sale.total === null ? '…' : formatMoney(sale.total + sale.rounding)}
                </span>
              </div>
            )}
            {sale.payment.fromDeposit === 0 ? null : (
              <div
                className="-mt-1 flex items-baseline justify-between pb-3 text-body"
                data-testid={`${pane}.fromDeposit`}
              >
                <span className="text-text-muted">{tsales('sales.deposit.label')}</span>
                <span className="tabular text-text">{`−${formatMoney(sale.payment.fromDeposit)}`}</span>
              </div>
            )}
            {sale.exchange === null || sale.exchange.pays === 0 ? null : (
              <div
                className="-mt-1 flex items-baseline justify-between pb-3 text-body"
                data-testid={`${pane}.exchangePays`}
              >
                <span className="text-text-muted">{tsales('sales.exchange.line')}</span>
                <span className="tabular text-text">{`−${formatMoney(sale.exchange.pays + sale.exchange.left)}`}</span>
              </div>
            )}
            {sale.exchange === null || sale.exchange.left === 0 || sale.exchange.blocked ? null : (
              <div
                className="flex items-baseline justify-between border-t border-border py-3"
                data-testid={`${pane}.exchangeBack`}
              >
                <span className="text-body font-semibold text-text">
                  {tsales('sales.exchange.doneBack')}
                </span>
                <span className="tabular text-body font-semibold text-text">
                  {formatMoney(sale.exchange.left)}
                </span>
              </div>
            )}
            {sale.exchange === null ||
            sale.exchange.due === null ||
            sale.exchange.due === 0 ? null : (
              <div
                className="flex items-baseline justify-between border-t border-border py-3"
                data-testid={`${pane}.exchangeDue`}
              >
                <span className="text-body font-semibold text-text">
                  {tsales('sales.exchange.dueNow')}
                </span>
                <span className="tabular text-body font-semibold text-text">
                  {formatMoney(dueNow(sale))}
                </span>
              </div>
            )}
            {ifApproved === null || totalBelow ? null : (
              <p
                className="-mt-2 pb-3 text-right text-small text-text-muted"
                data-testid={`${pane}.ifApproved`}
              >
                {ifApproved}
              </p>
            )}
            {sale.pays ? (
              <BonPanel
                sale={sale}
                onPayBon={canTake && sale.customer !== null ? () => setPayingOld(true) : null}
                onReadKtp={() => setReadingKtp(true)}
                testId={`${pane}.bon`}
              />
            ) : null}
            {readingKtp && sale.customer !== null ? (
              <KtpDialog
                customer={sale.customer}
                onClose={() => setReadingKtp(false)}
                onDone={() => setReadingKtp(false)}
              />
            ) : null}
            {payingOld && sale.customer !== null ? (
              <BonPayDialog
                customerId={sale.customer.id}
                customerName={sale.customer.name}
                saleId={null}
                onOpenSettings={onOpenSettings}
                onClose={() => setPayingOld(false)}
              />
            ) : null}
            {paymentShown(sale) ? (
              <div ref={paying} className="pb-3">
                <p className="mb-2 flex items-center justify-between text-small font-semibold text-text">
                  {tsales('sales.checkout.payment')}
                  <Kbd>{PAY_KEY}</Kbd>
                </p>
                <PaymentLines
                  key={sale.putBacks}
                  lines={sale.payment.lines}
                  entry={sale.payment.entry}
                  accounts={sale.accounts}
                  onChange={sale.payment.setLines}
                  newKey={sale.payment.newKey}
                  deposit={sale.payment.deposit}
                  testId={`${pane}.pay`}
                />
              </div>
            ) : null}
            <ServedByField sale={sale} testId={pane} />
          </>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-border p-4">
        <ActionError errorCode={sale.runner.errorCode} onDismiss={sale.runner.clearError} />
        <ActionError
          errorCode={sale.discount.runner.errorCode}
          onDismiss={sale.discount.runner.clearError}
        />
        {/* What is paid now (or the change to give), where the button is pressed. */}
        {due === undefined ? null : (
          <div data-testid={`${pane}.due`}>
            {due.split('\n').map((line, index, lines) => (
              <DueLine
                key={line}
                line={line}
                leads={index === lines.length - 1}
                testId={index === 0 && totalBelow ? `${pane}.total` : undefined}
              />
            ))}
            {ifApproved === null || !totalBelow ? null : (
              <p
                className="text-right text-small text-text-muted"
                data-testid={`${pane}.ifApproved`}
              >
                {ifApproved}
              </p>
            )}
          </div>
        )}
        {hint === null ? null : (
          <p className="text-small text-text-muted" data-testid={`${pane}.hint`}>
            {hint}
          </p>
        )}
        <Tooltip label={next.label} shortcut={SAVE_KEYS}>
          <Button
            label={next.label}
            variant="primary"
            size="lg"
            onClick={next.run}
            disabled={next.disabled}
            busy={sale.runner.busy || sale.discount.runner.busy}
            className="w-full"
            data-testid={`${pane}.save`}
          />
        </Tooltip>
        {/* For a named buyer who asks the price first: a reseller, a konter ordering stock. */}
        {/* Once a method is picked they buy it now. */}
        {offersQuote(sale) && !wayPicked ? (
          <Button
            label={tsales('sales.quote.save')}
            icon={FileText}
            variant="text"
            size="sm"
            onClick={() => setQuoting(true)}
            disabled={!sale.canQuote || unread}
            className="self-center"
            data-testid={`${pane}.quoteOpen`}
          />
        ) : null}
      </div>
      {quoting && sale.canQuote ? (
        <QuoteSaveDialog
          sale={sale}
          onClose={() => setQuoting(false)}
          testId={`${pane}.quoteSave`}
        />
      ) : null}
      <ChangeCheckDialog check={sale.changeCheck} testId={pane} />
      <ConfirmDialog
        open={dropping && sale.exchange !== null}
        title={tsales('sales.exchange.detachTitle')}
        message={tsales('sales.exchange.detachMessage')}
        confirmLabel={tsales('sales.exchange.detach')}
        cancelLabel={tsales('sales.exchange.detachKeep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setDropping(false);
          sale.exchange?.detach();
        }}
        onCancel={() => setDropping(false)}
        testId={`${pane}.exchangeDrop`}
      />
      <ConfirmDialog
        open={clearing}
        title={emptying.title}
        message={emptying.message}
        confirmLabel={emptying.confirm}
        cancelLabel={tsales('sales.discard.saleKeep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setClearing(false);
          sale.emptyCart();
        }}
        onCancel={() => setClearing(false)}
        testId={`${pane}.clearConfirm`}
      />
    </aside>
  );
}

/**
 * The carts to carry on with: those paid by QR that their device lost, first, then those held on
 * this PC. A click carries on with one.
 */
/** "Paket": each paket on the list, with its price; a click puts its items in the cart. */
function PaketDialog({
  sale,
  onClose,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
}): React.JSX.Element {
  const dialog = `${testId}.pakets`;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.paket.pickTitle')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={dialog}
    >
      <p className="mb-2 text-small text-text-muted">{tsales('sales.paket.pickHint')}</p>
      <ul className="-mx-2 flex flex-col">
        {sale.paketList.map((paket) => (
          <li key={paket.id} className="border-b border-border last:border-b-0">
            <button
              type="button"
              onClick={() => {
                sale.addPaket(paket);
                onClose();
              }}
              className="flex w-full items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              data-testid={`${dialog}.${paket.id}`}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body font-semibold text-text">{paket.name}</span>
                <span className="text-small text-text-muted">{paketItemsText(paket.items)}</span>
                {sale.paketOffered(paket) ? null : (
                  <span className="text-small font-semibold text-warning">
                    {tsales('sales.paket.notOffered', { category: sale.categoryName })}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-right text-body font-semibold tabular-nums text-text">
                {formatMoney(paket.price)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function HeldDialog({
  sale,
  onClose,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
}): React.JSX.Element {
  const dialog = `${testId}.held`;
  const carryOn = (key: string): void => {
    sale.resume(key);
    onClose();
  };
  const rowClass =
    'flex w-full items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.held.title')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={dialog}
    >
      <ul className="-mx-2 flex flex-col">
        {sale.held.map((cart) => (
          <li key={cart.key} className="border-b border-border last:border-b-0">
            <button
              type="button"
              onClick={() => carryOn(cart.key)}
              className={rowClass}
              data-testid={`${dialog}.${cart.key}`}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body font-semibold text-text">{heldLines(cart).title}</span>
                <span className="text-small text-text-muted">{heldLines(cart).detail}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                <span className="text-body font-semibold tabular-nums text-text">
                  {cart.total === null ? '' : formatMoney(cart.total)}
                </span>
                <span className="text-small tabular-nums text-text-muted">{heldWhen(cart)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function CustomerDialog({
  sale,
  onClose,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const settled = useSettledValue(text.trim());
  const [retry, setRetry] = useState(0);
  const customers = useSaleCustomers(text.trim() === '' ? '' : settled, retry);
  const pick = (customer: Sale['customer']): void => {
    sale.setCustomer(customer);
    onClose();
  };
  const [adding, setAdding] = useState(false);
  const form = useNewCustomer(pick);
  const dialog = `${testId}.customers`;
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const choices = (): HTMLElement[] => [
    ...(listRef.current?.querySelectorAll<HTMLElement>('button') ?? []),
  ];
  // Only what is on the list for the name as typed: Enter never picks from the last search's list.
  const found =
    customers.status === 'ready' &&
    customers.current &&
    (text.trim() === '' || settled === text.trim())
      ? customers.data
      : null;
  // Enter picks the one customer found; with several, it and ↓ go to the first, as ↑ comes back.
  const onSearchKey = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (found === null) return;
    const [only] = found;
    if (event.key === 'Enter' && text.trim() !== '' && only !== undefined && found.length === 1) {
      pick(only);
    } else choices()[0]?.focus();
  };
  const onListKey = (event: React.KeyboardEvent): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = choices();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && at === 0) searchRef.current?.focus();
    else all[Math.min(at + (event.key === 'ArrowDown' ? 1 : -1), all.length - 1)]?.focus();
  };
  const item =
    'flex w-full items-center gap-3 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales(adding ? 'sales.customers.newTitle' : 'sales.customers.title')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={dialog}
      footer={
        adding ? (
          <>
            <Button
              label={t('core.action.back')}
              variant="secondary"
              onClick={() => {
                form.reset();
                setAdding(false);
              }}
              data-testid={`${dialog}.new.back`}
            />
            {form.holder === null ? null : (
              <Button
                label={tsales('sales.customers.saveNewShort')}
                variant="secondary"
                onClick={form.save}
                disabled={!form.ready}
                busy={form.runner.busy}
                data-testid={`${dialog}.new.saveNew`}
              />
            )}
            {/* Whoever has the number is most likely this same person, so picking them leads. */}
            <Button
              label={
                form.holder === null
                  ? tsales('sales.customers.save')
                  : tsales('sales.customers.pickHolder', { name: form.holder.name })
              }
              variant="primary"
              type="submit"
              form={`${dialog}.new.form`}
              disabled={form.holder === null ? !form.ready : form.holderFresh}
              busy={form.holder === null && form.runner.busy}
              data-testid={`${dialog}.new.save`}
            />
          </>
        ) : undefined
      }
    >
      {adding ? (
        <form
          id={`${dialog}.new.form`}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (form.holder === null) form.save();
            else form.pickHolder();
          }}
          data-testid={`${dialog}.new`}
        >
          <ActionError errorCode={form.runner.errorCode} onDismiss={form.runner.clearError} />
          <NewCustomerFields form={form} testId={`${dialog}.new`} />
        </form>
      ) : (
        <>
          <div onKeyDown={onSearchKey}>
            <SearchField
              ref={searchRef}
              value={text}
              onChange={setText}
              placeholder={tsales('sales.customers.search')}
              label={t('core.action.search')}
              clearLabel={t('core.action.clearSearch')}
              autoFocus
              className="w-full"
              testId={`${dialog}.search`}
            />
          </div>
          {form.canAdd ? (
            <Button
              label={tsales('sales.customers.add')}
              icon={Plus}
              variant="text"
              edge="start"
              onClick={() => {
                form.startFrom(text);
                setAdding(true);
              }}
              className="mt-2"
              data-testid={`${dialog}.add`}
            />
          ) : null}
          <div ref={listRef} onKeyDown={onListKey} className="mt-2 max-h-[360px] overflow-auto">
            {text.trim() === '' ? (
              <button
                type="button"
                className={item}
                onClick={() => pick(null)}
                data-testid={`${dialog}.anyone`}
              >
                <span className="flex-1 text-body font-semibold text-text">
                  {tsales('sales.customers.anyone')}
                </span>
              </button>
            ) : null}
            <QueryPanel query={customers} onRetry={() => setRetry((n) => n + 1)}>
              {(rows) =>
                rows.length === 0 && text.trim() !== '' ? (
                  <p className="px-3 py-2 text-body text-text-muted">
                    {tsales('sales.customers.none')}
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {rows.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`${item} ${sale.customer?.id === row.id ? 'bg-info-bg' : ''}`}
                          onClick={() => pick(row)}
                          data-testid={`${dialog}.${row.id}`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-body font-semibold text-text">
                              {row.name}
                            </span>
                            {row.phone === null ? null : (
                              <span className="tabular block text-small text-text-muted">
                                {formatPhone(row.phone)}
                              </span>
                            )}
                          </span>
                          {row.atUmum ? null : (
                            <span className="text-small font-semibold text-primary">
                              {row.categoryName}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              }
            </QueryPanel>
          </div>
        </>
      )}
    </Dialog>
  );
}
