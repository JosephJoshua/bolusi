/**
 * The Jual place on the phone: find an item, tap it into the cart, take the payment. The list is
 * Cek harga's (a product a time, each colour with its stock) priced at the picked customer's
 * category; a tap or its plus adds one, its minus takes one out, a product's colour is tapped on
 * its own. What is in the cart opens over the list from the bottom bar; "Bayar" opens it with the
 * payment under it, and the done step says the change. The rules live in `useSale`.
 */
import {
  formatDayInText,
  formatMoney,
  formatNumber,
  formatPhone,
  keepCodeWhole,
  t,
  translateErrorCode,
} from '@bolusi/i18n';
import {
  AddStepper,
  AmountRow,
  AppShell,
  Banner,
  border,
  Button,
  ButtonRow,
  color,
  ConfirmSheet,
  Icon,
  List,
  ListRow,
  type ListState,
  numeric,
  OutcomeState,
  radius,
  Rows,
  SearchField,
  SegmentedControl,
  Sheet,
  size,
  space,
  Text,
  TextButton,
  TextInput,
  touch,
  type,
  ValueText,
  CoachedPressable,
  NameLine,
} from '@bolusi/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { usePriceCheck, type CheckedProduct } from '../../inventory/price-check.js';
import { ConsignedMark } from '../../inventory/screens/ConsignedMark.js';
import { lineCount } from '../cart-packs.js';
import { useScanSell } from '../scan-sell.js';
import { ti } from '../../inventory/i18n.js';
import { stockText } from '../../inventory/labels.js';
import { ChangeCheckSheet, PaymentLines } from '../../money/screens/PaymentLines.js';
import {
  useJustOpened,
  useSettledValue,
  type DiscardGuard,
  type PlaceStep,
  type DocumentPrinter,
  type ReceiptPrinter,
} from '../../screen-kit/index.js';
import { PartForm } from '../../inventory/screens/PartForm.js';
import { useNewItem } from '../new-item.js';
import { PriceStep } from './ItemPrices.js';
import { usePrintsAlone } from '../paper-output.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { exchangeLine } from '../sale-exchange.js';
import { QUOTE_DAY_CHOICES, quoteCartLine, quoteValidUntil, useQuoteView } from '../quote-list.js';
import { QuoteActions } from './QuoteActions.js';
import { ReceiptActions } from './ReceiptActions.js';
import { NewCustomerFields } from './NewCustomerFields.js';
import { BonSection } from './BonSection.js';
import { KtpStep } from './CustomerKtp.js';
import { CustomerPayStep } from './CustomerPayStep.js';
import {
  DiscountOpener,
  DiscountRows,
  DiscountSection,
  offersDiscount,
} from './DiscountSection.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import {
  FlowScreen,
  MoreSheet,
  Section,
  type MoreMove,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { useHasUnread } from '../../screen-kit/unread-fields.js';
import { MAX_QUOTE_NOTE, MAX_SALE_LINES } from '../constants.js';
import { useOrderFill } from '../order-fill.js';
import { OrderFillStep } from './OrderFill.js';
import { overStock, pickStock, shortText } from '../pick-stock.js';
import { useSentOrders, useWaitingOrders } from '../counter-order-flow.js';
import { useSalesRuntime } from '../runtime.js';
import {
  CounterOrdersLine,
  OrderBanner,
  SentOrdersStep,
  SentOrderStep,
  ServedByLine,
  ServedBySheet,
  WaitingOrdersStep,
} from './CounterOrders.js';
import { tsales } from '../i18n.js';
import { heldLines, heldWhen } from '../held.js';
import { paketItemsText } from '../paket-settings.js';
import { takesPayments, useCustomerBonOwed } from '../customer-owed.js';
import type { SaleCustomerRow } from '../queries.js';
import { useMoneyRuntime } from '../../money/runtime.js';
import {
  offersHold,
  qtyInCart,
  checkoutLine,
  emptyingCopy,
  offersQuote,
  dueNow,
  paymentShown,
  saleHint,
  saleHintPart,
  totalIfApproved,
  saleNextStep,
  useSale,
  useSellTo,
  type SellTo,
  useNewCustomer,
  useSaleCustomers,
  type CartPick,
  type Sale,
  type SaleDone,
  type SaleDraftKeeping,
} from '../sale.js';

export interface SaleSurfaceProps {
  readonly chrome: ScreenChrome;
  /** The device's kept carts: the one in hand and those held. */
  readonly keeping?: SaleDraftKeeping | undefined;
  /** The clock bon due dates are judged by; the device's when absent. */
  readonly now?: (() => number) | undefined;
  /** This device's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  readonly place: PlaceHeader;
  /** Published while a step is open, so hardware back closes it; null on the list. */
  readonly onRegisterStep?: ((step: PlaceStep | null) => void) | undefined;
  /** A sale to start for a customer picked on their page (`useSellTo`). */
  readonly sellTo?: SellTo | null | undefined;
  /** Opens the sale of a struk scanned here; absent where this person sees no sales. */
  readonly onOpenSale?: ((saleId: string, soldAt: number) => void) | undefined;
  readonly testID?: string | undefined;
}

type SaleStep =
  | 'list'
  | 'pakets'
  | 'customer'
  | 'checkout'
  | 'held'
  | 'order'
  /** An item not in Barang yet, added by whoever may: its form, then its price. */
  | 'newItem'
  | 'newPrice'
  /** "Terima pembayaran" for the customer's old bon, from the checkout. */
  | 'payBon'
  /** "Foto KTP" for the customer taking a bon, from the checkout. */
  | 'ktp'
  /** "Simpan penawaran": how long the cart's prices hold, and a note for the buyer. */
  | 'quote'
  /** The quote just saved: print it or send it. */
  | 'quoteSaved'
  /** "Menunggu bayar": what salespeople sent the cashier. */
  | 'waiting'
  /** What this salesperson sent today, and one of them. */
  | 'sentList'
  | 'sent';

export function SaleSurface({
  chrome,
  place,
  onRegisterStep,
  keeping,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  sellTo = null,
  onOpenSale,
  testID = 'sales.sell',
}: SaleSurfaceProps): React.JSX.Element {
  const sale = useSale(keeping, now);
  const fill = useOrderFill(sale);
  const newItem = useNewItem(sale);
  const [view, setView] = useState<SaleStep>('list');
  // A customer's page opens the item list for them; a quote opens its cart, ready to be paid.
  const showTaken = useCallback(
    (taken: SellTo) => setView('quote' in taken ? 'checkout' : 'list'),
    [],
  );
  useSellTo(sale, sellTo, showTaken);
  // The name searched for, then the item saved from it, while it is added.
  const [adding, setAdding] = useState<{ name: string; itemId: string | null }>({
    name: '',
    itemId: null,
  });
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = (guard: DiscardGuard | null): void => {
    guardRef.current = guard;
  };
  // The customer pick goes back where it was opened: the list or the checkout.
  const [pickFrom, setPickFrom] = useState<SaleStep>('list');
  const clock = now ?? Date.now;
  const waiting = useWaitingOrders(useSalesRuntime(), clock);
  const sent = useSentOrders(clock);
  const [sentId, setSentId] = useState<string | null>(null);
  const shown: SaleStep =
    sale.done !== null
      ? 'checkout'
      : sale.quoteSaved !== null
        ? 'quoteSaved'
        : sale.sent !== null
          ? 'sent'
          : view;
  const canTake = takesPayments(useMoneyRuntime().hasPermission);
  const toList = (): void => setView('list');

  // Back reads the sale as it is when pressed. `sale` is a new object every
  // render, so the step is registered only when the step shown changes: registering on every render
  // re-rendered the host, which re-rendered this, without end (timers then never ran on iOS).
  const saleRef = useRef(sale);
  saleRef.current = sale;
  useEffect(() => {
    if (shown === 'list') {
      onRegisterStep?.(null);
      return;
    }
    onRegisterStep?.({
      back: () => {
        const current = saleRef.current;
        if (current.done !== null) current.startNew();
        else if (current.quoteSaved !== null) {
          current.closeQuoteSaved();
          setView('list');
        } else if (current.sent !== null) {
          current.closeSent();
          setView('list');
        } else if (shown === 'sent') setView('sentList');
        else if (guardRef.current !== null) guardRef.current(() => setView('list'));
        else setView('list');
      },
      listBeside: false,
    });
  }, [shown, onRegisterStep]);

  if (shown === 'newItem') {
    return (
      <PartForm
        chrome={chrome}
        name={adding.name}
        onDone={(itemId, name) => {
          guardRef.current = null;
          if (newItem.priceList === null) {
            newItem.addToCart(itemId, name);
            toList();
            return;
          }
          setAdding({ name, itemId });
          setView('newPrice');
        }}
        onCancel={toList}
        onRegisterDiscardGuard={registerGuard}
        saveLabel={newItem.priceList === null ? undefined : tsales('sales.sell.newItemNext')}
        testID={`${testID}.newItem`}
      />
    );
  }
  if (shown === 'newPrice' && adding.itemId !== null && newItem.priceList !== null) {
    const itemId = adding.itemId;
    // Saved or left without a price, the item is in Barang now and goes into the cart.
    const done = (): void => {
      guardRef.current = null;
      newItem.addToCart(itemId, adding.name);
      toList();
    };
    return (
      <PriceStep
        chrome={chrome}
        itemId={itemId}
        itemName={adding.name}
        list={newItem.priceList}
        cost={null}
        onDone={done}
        onCancel={done}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  if (shown === 'order') {
    return <OrderFillStep chrome={chrome} fill={fill} onDone={toList} testID={`${testID}.order`} />;
  }
  if (shown === 'pakets') {
    return <PaketStep chrome={chrome} sale={sale} onDone={toList} testID={`${testID}.pakets`} />;
  }
  if (shown === 'held') {
    return <HeldStep chrome={chrome} sale={sale} onDone={toList} testID={`${testID}.held`} />;
  }
  if (shown === 'waiting') {
    return (
      <WaitingOrdersStep
        chrome={chrome}
        sale={sale}
        orders={waiting}
        onBack={toList}
        onTaken={() => setView('checkout')}
        testID={`${testID}.waiting`}
      />
    );
  }
  if (shown === 'sentList') {
    return (
      <SentOrdersStep
        chrome={chrome}
        orders={sent}
        onBack={toList}
        onOpen={(orderId) => {
          setSentId(orderId);
          setView('sent');
        }}
        testID={`${testID}.sentList`}
      />
    );
  }
  const sentNow = sale.sent ?? (shown === 'sent' ? sentId : null);
  if (sentNow !== null) {
    return (
      <SentOrderStep
        chrome={chrome}
        sale={sale}
        orderId={sentNow}
        orders={sent}
        onDone={() => {
          sale.closeSent();
          toList();
        }}
        onChange={() => {
          sale.closeSent();
          toList();
        }}
        testID={`${testID}.sent`}
      />
    );
  }
  if (shown === 'customer') {
    return (
      <CustomerStep
        chrome={chrome}
        sale={sale}
        onDone={() => setView(pickFrom)}
        testID={`${testID}.customer`}
      />
    );
  }
  if (sale.quoteSaved !== null) {
    return (
      <QuoteSavedStep
        chrome={chrome}
        sale={sale}
        now={now ?? Date.now}
        printer={receiptPrinter}
        documents={documentPrinter}
        onNew={() => {
          sale.closeQuoteSaved();
          toList();
        }}
        testID={`${testID}.quoteSaved`}
      />
    );
  }
  if (shown === 'quote' && sale.canQuote) {
    return (
      <QuoteSaveStep
        chrome={chrome}
        sale={sale}
        now={now ?? Date.now}
        onBack={() => setView('checkout')}
        testID={`${testID}.quote`}
      />
    );
  }
  if (sale.done !== null) {
    return (
      <DoneStep
        chrome={chrome}
        sale={sale}
        printer={receiptPrinter}
        documents={documentPrinter}
        onNew={() => {
          sale.startNew();
          toList();
        }}
        onWrong={
          onOpenSale === undefined
            ? null
            : ({ saleId, soldAt }) => {
                // Back from the sale is the next customer's cart, never a sale since cancelled.
                sale.startNew();
                toList();
                onOpenSale(saleId, soldAt);
              }
        }
        testID={`${testID}.done`}
      />
    );
  }
  if (shown === 'payBon' && sale.customer !== null) {
    return (
      <OldBonStep
        printer={receiptPrinter}
        chrome={chrome}
        customer={sale.customer}
        onDone={() => setView('checkout')}
        testID={`${testID}.payBon`}
      />
    );
  }
  if (shown === 'ktp' && sale.customer !== null) {
    return (
      <KtpStep
        chrome={chrome}
        customerId={sale.customer.id}
        onDone={() => setView('checkout')}
        testID={`${testID}.ktp`}
      />
    );
  }
  if (shown === 'checkout') {
    return (
      <CheckoutStep
        // What is open on one cart (its discount box, a question) is never open on the next.
        key={sale.cartKey}
        chrome={chrome}
        sale={sale}
        onBack={toList}
        onPayBon={canTake && sale.customer !== null ? () => setView('payBon') : null}
        onReadKtp={() => setView('ktp')}
        onPickCustomer={() => {
          setPickFrom('checkout');
          setView('customer');
        }}
        onQuote={() => setView('quote')}
        testID={`${testID}.checkout`}
      />
    );
  }
  return (
    <SaleList
      chrome={chrome}
      place={place}
      sale={sale}
      onPickCustomer={() => {
        setPickFrom('list');
        setView('customer');
      }}
      orders={
        <CounterOrdersLine
          waiting={waiting}
          sent={sent}
          onOpenWaiting={() => setView('waiting')}
          onOpenSent={() => setView('sentList')}
          testID={testID}
        />
      }
      onOpenHeld={() => setView('held')}
      onOpenPakets={() => setView('pakets')}
      onOpenOrder={fill.available ? () => setView('order') : null}
      onAddNew={
        newItem.available
          ? (name) => {
              setAdding({ name, itemId: null });
              setView('newItem');
            }
          : null
      }
      onPay={() => setView('checkout')}
      onOpenSale={onOpenSale}
      testID={testID}
    />
  );
}

function SaleList({
  chrome,
  place,
  sale,
  orders,
  onPickCustomer,
  onOpenHeld,
  onOpenPakets,
  onOpenOrder,
  onAddNew,
  onPay,
  onOpenSale,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly sale: Sale;
  /** Orders waiting for the cashier, or sent to one; nothing where there are none. */
  readonly orders: React.ReactNode;
  readonly onPickCustomer: () => void;
  readonly onOpenHeld: () => void;
  /** "Paket": puts a paket's items in the cart. */
  readonly onOpenPakets: () => void;
  /** "Isi dari pesan"; null where this person or device cannot read an order. */
  readonly onOpenOrder: (() => void) | null;
  /** Adds what was searched for to Barang, then to the cart; null for who may not add items. */
  readonly onAddNew: ((name: string) => void) | null;
  readonly onPay: () => void;
  readonly onOpenSale: SaleSurfaceProps['onOpenSale'];
  readonly testID: string;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const [paging, setPaging] = useState({ key: '', pages: 1 });
  const pages = paging.key === searchText ? paging.pages : 1;
  const [retry, setRetry] = useState(0);
  const check = usePriceCheck(searchText, pages, sale.categoryId, retry);
  const scanSell = useScanSell(sale, onOpenSale);

  // Each way is told in words: a gift or a speech bubble alone says neither.
  const ways: readonly MoreMove[] = [
    ...(sale.paketList.length === 0
      ? []
      : [
          {
            key: 'paketsOpen',
            label: tsales('sales.paket.open'),
            detail: tsales('sales.pakets.summary'),
            onPress: onOpenPakets,
          },
        ]),
    ...(onOpenOrder === null
      ? []
      : [
          {
            key: 'orderOpen',
            label: tsales('sales.order.open'),
            detail: tsales('sales.order.start'),
            onPress: onOpenOrder,
          },
        ]),
  ];
  const [pickingWay, setPickingWay] = useState(false);

  const [cartOpen, setCartOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const emptying = emptyingCopy(sale);
  // Its last goods taken out, there is no cart left to look at.
  const showCart = cartOpen && sale.lines.length > 0;
  useEffect(() => {
    if (!showCart) setCartOpen(false);
  }, [showCart]);

  const state = useMemo((): ListState<CheckedProduct> => {
    const query = check.query;
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            backLabel: t('sync.status.screenTitle'),
            onBack: place.onOpenSyncStatus,
          },
        };
      case 'error':
        return {
          kind: 'error',
          error: {
            title: translateErrorCode(query.code),
            errorCode: query.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: () => setRetry((n) => n + 1),
          },
        };
      case 'ready':
        if (query.data.length === 0) {
          // Not in Barang: whoever may add items is offered to add it, right here.
          if (searchText !== '' && onAddNew !== null && !sale.full) {
            return {
              kind: 'empty',
              empty: {
                title: tsales('sales.sell.notInBarang', { name: searchText }),
                createLabel: tsales('sales.sell.addToBarang'),
                onCreate: () => onAddNew(searchText),
                ctaVariant: 'secondary',
                testID: `${testID}.addNew`,
              },
            };
          }
          return {
            kind: 'empty',
            empty: {
              title:
                searchText === '' ? ti('inventory.list.emptyTitle') : t('core.status.noMatches'),
            },
          };
        }
        return { kind: 'ready', items: query.data };
    }
  }, [check.query, searchText, place.onOpenSyncStatus, onAddNew, sale.full, testID]);

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        <CartBar
          sale={sale}
          onOpen={() => setCartOpen(true)}
          onOpenHeld={onOpenHeld}
          onPay={onPay}
          testID={`${testID}.cart`}
        />
      }
      overlay={
        showCart ? (
          <CartSheet
            sale={sale}
            onClose={() => setCartOpen(false)}
            onPay={onPay}
            onOpenHeld={onOpenHeld}
            onClear={() => {
              setCartOpen(false);
              setClearing(true);
            }}
            testID={`${testID}.cartSheet`}
          />
        ) : clearing ? (
          <ConfirmSheet
            title={emptying.title}
            message={emptying.message}
            confirmLabel={emptying.confirm}
            tone="destructive"
            onConfirm={() => {
              setClearing(false);
              sale.emptyCart();
            }}
            cancelLabel={tsales('sales.discard.saleKeep')}
            onCancel={() => setClearing(false)}
            testID={`${testID}.clear`}
          />
        ) : pickingWay ? (
          <MoreSheet
            title={tsales('sales.sell.otherWays')}
            moves={ways}
            onClose={() => setPickingWay(false)}
            testID={testID}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      {/* With goods in the cart it is let go of at the checkout, asked first. */}
      <ExchangeBanner
        sale={sale}
        onDrop={sale.lines.length === 0 ? sale.exchange?.detach : undefined}
        testID={testID}
      />
      <View style={styles.tools}>
        {orders}
        {sale.picksCustomer ? (
          <CustomerLine sale={sale} onPick={onPickCustomer} testID={`${testID}.customer`} />
        ) : null}
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={tsales('sales.sell.search')}
          shortPlaceholder={tsales('sales.sell.searchShort')}
          clearLabel={t('core.action.clearSearch')}
          onSubmit={() => {
            // Enter on a code typed whole: its item goes in the cart, or a struk's sale opens.
            void scanSell.addByCode(text).then((added) => {
              if (added) setText((now) => (now === text ? '' : now));
            });
          }}
          actions={[
            // A camera scan puts the one item its code names in the cart; any other code is searched.
            ...(scanSell.scan === null
              ? []
              : [
                  {
                    icon: 'scan' as const,
                    label: tsales('sales.sell.scan'),
                    onPress: () => {
                      void scanSell
                        .scan?.()
                        .then(async (code) => {
                          if (code === null || code.trim() === '') return;
                          if (!(await scanSell.addByCode(code))) setText(code.trim());
                        })
                        // Nothing read: nothing is added and the search stays as it was.
                        .catch(() => undefined);
                    },
                    insteadOfTyping: true,
                    testID: `${testID}.scan`,
                  },
                ]),
            ...(ways.length === 0
              ? []
              : [
                  {
                    icon: 'more' as const,
                    label: tsales('sales.sell.otherWays'),
                    onPress: () => setPickingWay(true),
                    insteadOfTyping: true,
                    testID: `${testID}.ways`,
                  },
                ]),
          ]}
          // A lookup at the counter; the items download from Barang.
          download={null}
          narrowed={false}
          testID={testID}
        />
        {onAddNew === null ||
        typed === '' ||
        sale.full ||
        check.query.status !== 'ready' ||
        check.query.data.length === 0 ? null : (
          <View style={styles.addNew}>
            <TextButton
              label={ti('inventory.pick.addNew', { name: typed })}
              icon="add"
              onPress={() => onAddNew(typed)}
              edge="start"
              testID={`${testID}.addNew`}
            />
          </View>
        )}
        {sale.full ? (
          <Text style={styles.warning} testID={`${testID}.full`}>
            {tsales('sales.sell.full', { max: MAX_SALE_LINES })}
          </Text>
        ) : null}
      </View>
      <List
        key={searchText}
        state={state}
        keyExtractor={(product) => product.key}
        onEndReached={
          check.hasMore ? () => setPaging({ key: searchText, pages: pages + 1 }) : undefined
        }
        renderRow={(product) => (
          <ProductRow
            product={product}
            marked={sale.categoryId}
            inCart={(itemId) => qtyInCart(sale, itemId)}
            onAdd={sale.add}
            onTakeOne={sale.takeOne}
            testID={`${testID}.row.${product.key}`}
          />
        )}
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

/** Who the sale is for: Umum by default, a named customer at their category once picked. */
function CustomerLine({
  sale,
  onPick,
  testID,
}: {
  readonly sale: Sale;
  readonly onPick: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const name = sale.customer?.name ?? tsales('sales.sell.anyone');
  return (
    <Pressable
      onPress={onPick}
      accessibilityRole="button"
      accessibilityLabel={`${tsales('sales.sell.customer')}: ${name}. ${tsales(
        sale.customer === null ? 'sales.sell.pickCustomer' : 'sales.sell.changeCustomer',
      )}`}
      style={({ pressed }) => [styles.customer, pressed ? styles.pressed : null]}
      testID={testID}
    >
      {/* An icon, not a "Pelanggan" caption: one line less over the list at a large font. */}
      <Icon name="customer" size={size.iconInline} color={color.textMuted} />
      <View style={styles.customerText}>
        <ValueText lines={2} style={styles.customerName}>
          {name}
        </ValueText>
        {sale.customer !== null && sale.hasCategories && sale.categoryName !== '' ? (
          <Text style={styles.customerCategory} testID={`${testID}.category`}>
            {tsales('sales.sell.buysAt', { category: sale.categoryName })}
          </Text>
        ) : null}
      </View>
      <Text style={styles.customerAction}>
        {tsales(sale.customer === null ? 'sales.sell.pickCustomer' : 'sales.sell.changeCustomer')}
      </Text>
    </Pressable>
  );
}

/** Plus, and once some are in the cart minus and how many: the same for a row, a colour and a cart line. */
function CartStepper({
  pick,
  count,
  onAdd,
  onTakeOne,
  testID,
}: {
  readonly pick: CartPick;
  readonly count: number;
  readonly onAdd: (pick: CartPick) => void;
  readonly onTakeOne: (itemId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <AddStepper
      count={count}
      countText={formatNumber(count)}
      onAdd={() => onAdd(pick)}
      onTakeOne={() => onTakeOne(pick.itemId)}
      addLabel={tsales('sales.sell.add', { name: pick.name })}
      takeOneLabel={tsales('sales.sell.takeOne', { name: pick.name })}
      testID={testID}
    />
  );
}

/** What the cart's amount is for: its goods, or what an exchange still owes one way or the other. */
function cartSaid({ exchange, pieces }: Sale): string {
  return exchange === null || exchange.blocked
    ? tsales('sales.sell.cartSummary', { pieces: formatNumber(pieces) })
    : tsales(exchange.left > 0 ? 'sales.exchange.doneBack' : 'sales.exchange.dueNow');
}

/** The cart's amount; beside goods brought back, what the customer still pays, never the full price. */
function cartDue({ exchange, total, rounding }: Sale): string {
  if (exchange === null) return total === null ? '…' : formatMoney(total + rounding);
  if (exchange.blocked) {
    return tsales('sales.exchange.lessBy', { amount: formatMoney(exchange.rest) });
  }
  if (exchange.left > 0) return formatMoney(exchange.left);
  return exchange.due === null ? '…' : formatMoney(exchange.due);
}

/** On to the payment, or for a salesperson to look the order over before it is sent. */
function toPayLabel(sale: Sale): string {
  return tsales(sale.pays ? 'sales.sell.toPay' : 'sales.sell.newItemNext');
}

/** What is in the cart, over the list: an item no longer searched for is still lowered here. */
function CartSheet({
  sale,
  onClose,
  onPay,
  onOpenHeld,
  onClear,
  testID,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
  readonly onPay: () => void;
  readonly onOpenHeld: () => void;
  /** Asks before the cart is emptied. */
  readonly onClear: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Sheet
      title={tsales('sales.sell.cart')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.sheetPay}>
          <View style={styles.cartLineBelow}>
            <Text style={styles.totalLabel}>
              {sale.exchange === null ? tsales('sales.checkout.total') : cartSaid(sale)}
            </Text>
            <Text style={styles.totalAmount} testID={`${testID}.total`}>
              {cartDue(sale)}
            </Text>
          </View>
          <Button label={toPayLabel(sale)} onPress={onPay} testID={`${testID}.pay`} />
        </View>
      }
      testID={testID}
    >
      <Rows>
        {sale.lines.map((line) => (
          <View key={line.itemId} style={styles.cartLine} testID={`${testID}.line.${line.itemId}`}>
            {/* Never cut, as in the list: the model tells two items apart. */}
            <Text style={styles.name}>{line.name}</Text>
            <View style={styles.cartLineBelow}>
              <Text style={styles.price} testID={`${testID}.line.${line.itemId}.amount`}>
                {line.amount === null
                  ? tsales('sales.sell.noPriceShort')
                  : formatMoney(line.amount)}
              </Text>
              <CartStepper
                pick={line}
                count={line.qty}
                onAdd={sale.add}
                onTakeOne={sale.takeOne}
                testID={`${testID}.line.${line.itemId}.qty`}
              />
            </View>
          </View>
        ))}
      </Rows>
      <DiscountRows sale={sale} testID={testID} />
      <View style={styles.sheetMoves}>
        {sale.held.length === 0 ? null : (
          <TextButton
            label={tsales('sales.held.openCount', { count: sale.held.length })}
            icon="hold"
            onPress={onOpenHeld}
            edge="start"
            testID="sales.sell.heldOpen"
          />
        )}
        {sale.locked ? null : (
          <TextButton
            label={emptyingCopy(sale).label}
            tone="danger"
            onPress={onClear}
            edge="start"
            testID={`${testID}.clearCart`}
          />
        )}
      </View>
    </Sheet>
  );
}

/** The bottom bar: what is in the cart and its total, pressed to see it, and the way to pay. */
function CartBar({
  sale,
  onOpen,
  onOpenHeld,
  onPay,
  testID,
}: {
  readonly sale: Sale;
  readonly onOpen: () => void;
  /** The carts set aside, offered where the cart was while there is none in hand. */
  readonly onOpenHeld: () => void;
  readonly onPay: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const empty = sale.lines.length === 0;
  const { exchange } = sale;
  const said = empty
    ? tsales(exchange === null ? 'sales.sell.cartEmpty' : 'sales.exchange.pick')
    : cartSaid(sale);
  if (empty && exchange === null && sale.held.length > 0) {
    return (
      <View style={styles.cartBar} testID={testID}>
        <View style={styles.cartText}>
          <TextButton
            label={tsales('sales.held.openCount', { count: sale.held.length })}
            icon="hold"
            onPress={onOpenHeld}
            edge="start"
            testID="sales.sell.heldOpen"
          />
        </View>
        <Button label={toPayLabel(sale)} onPress={onPay} disabled testID={`${testID}.pay`} />
      </View>
    );
  }
  return (
    <View style={styles.cartBar} testID={testID}>
      <Pressable
        onPress={onOpen}
        disabled={empty}
        accessibilityRole={empty ? undefined : 'button'}
        accessibilityLabel={empty ? undefined : `${tsales('sales.sell.cart')}: ${said}`}
        style={({ pressed }) => [styles.cartText, pressed ? styles.pressed : null]}
        testID={`${testID}.open`}
      >
        <View style={styles.cartSaid}>
          <Text
            style={[styles.cartPieces, empty ? null : styles.cartPiecesOpen]}
            testID={`${testID}.pieces`}
          >
            {said}
          </Text>
          {empty ? null : <Icon name="collapse" size={size.iconInline} color={color.primary} />}
        </View>
        {empty ? null : (
          <Text style={styles.cartTotal} testID={`${testID}.total`}>
            {cartDue(sale)}
          </Text>
        )}
      </Pressable>
      <Button label={toPayLabel(sale)} onPress={onPay} disabled={empty} testID={`${testID}.pay`} />
    </View>
  );
}

/**
 * One product: its name, what it fits and its stock, the price in the customer's category, and under it
 * the plus that puts one in the cart (and the minus that takes it out). A lone item's words add one
 * too; a product's colours each tap on their own, and those in the cart are counted under them.
 */
const ProductRow = memo(function ProductRow({
  product,
  marked,
  inCart,
  onAdd,
  onTakeOne,
  testID,
}: {
  readonly product: CheckedProduct;
  readonly marked: string | null;
  readonly inCart: (itemId: string) => number;
  readonly onAdd: (pick: CartPick) => void;
  readonly onTakeOne: (itemId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const details = [product.code, product.fits].filter((s) => s !== null && s !== '').join(' · ');
  const price = product.prices?.find((one) => one.categoryId === marked)?.price ?? null;
  const lone = product.options === null;
  const words = (
    <View style={styles.words}>
      {/* The row's whole width and never cut: the model at the end of a name ("… Galaxy A14") is
          what tells two items apart, so a cut name could put the wrong one in the cart. */}
      <Text style={styles.name}>{product.name}</Text>
      {details === '' ? null : (
        <ValueText lines={2} style={styles.details}>
          {details}
        </ValueText>
      )}
      {product.consigned ? <ConsignedMark testID={`${testID}.consigned`} /> : null}
      <View style={[styles.money, lone && styles.besideStepper]}>
        <Text
          style={[styles.price, price === null ? styles.priceNone : null]}
          testID={`${testID}.price`}
        >
          {price === null ? tsales('sales.sell.noPriceShort') : formatMoney(price)}
        </Text>
        {lone ? (
          <Text
            style={[
              styles.stock,
              product.onHand === null || product.onHand === 0
                ? styles.stockOut
                : product.onHand < 0
                  ? styles.stockBelow
                  : null,
            ]}
          >
            {pickStock(product.onHand)}
          </Text>
        ) : null}
      </View>
    </View>
  );
  if (lone) {
    const pick = { itemId: product.key, name: product.name, onHand: product.onHand };
    const count = inCart(product.key);
    return (
      <View>
        <CoachedPressable
          filled={count > 0}
          onPress={() => onAdd(pick)}
          accessibilityRole="button"
          accessibilityLabel={tsales('sales.sell.add', { name: product.name })}
          style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
          testID={testID}
        >
          {words}
        </CoachedPressable>
        {/* Over the row, not inside its button: a screen reader reads one control at a time. Its box
            keeps the touches round it, so a finger that misses the minus adds nothing. */}
        <View style={styles.rowStepper}>
          <CartStepper
            pick={pick}
            count={count}
            onAdd={onAdd}
            onTakeOne={onTakeOne}
            testID={`${testID}.qty`}
          />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.row} testID={testID}>
      {words}
      <View style={styles.options}>
        {(product.options ?? []).map((option) => {
          const count = inCart(option.id);
          const name = `${product.name} ${option.label}`;
          return (
            <Pressable
              key={option.id}
              onPress={() => onAdd({ itemId: option.id, name, onHand: option.onHand })}
              accessibilityRole="button"
              accessibilityLabel={tsales('sales.sell.add', { name })}
              style={({ pressed }) => [
                styles.option,
                count > 0 ? styles.optionPicked : null,
                pressed ? styles.pressed : null,
              ]}
              testID={`${testID}.option.${option.id}`}
            >
              <Text style={[styles.optionLabel, option.onHand <= 0 ? styles.stockOut : null]}>
                {option.label}
              </Text>
              <Text style={[styles.optionStock, option.onHand <= 0 ? styles.stockOut : null]}>
                {tsales('sales.sell.stock', { stock: stockText(option.onHand) }) +
                  (option.ownPrice === null ? '' : ` · ${formatMoney(option.ownPrice)}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {(product.options ?? []).map((option) => {
        const count = inCart(option.id);
        return count === 0 ? null : (
          <View key={option.id} style={styles.optionCount}>
            <Text style={styles.optionCountLabel}>{option.label}</Text>
            <CartStepper
              pick={{
                itemId: option.id,
                name: `${product.name} ${option.label}`,
                onHand: option.onHand,
              }}
              count={count}
              onAdd={onAdd}
              onTakeOne={onTakeOne}
              testID={`${testID}.option.${option.id}.qty`}
            />
          </View>
        );
      })}
    </View>
  );
});

/**
 * The carts to carry on with: those paid by QR that their device lost, first, then those set aside
 * on this device. A tap carries on with one.
 */
/** "Paket": each paket on the list, with its price; one tap puts its items in the cart. */
function PaketStep({
  chrome,
  sale,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.paket.pickTitle')}
      help={tsales('sales.paket.pickHint')}
      dirty={false}
      onBack={onDone}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Rows>
        {sale.paketList.map((paket) => (
          <AmountRow
            key={paket.id}
            label={paket.name}
            named
            value={paket.price}
            detail={paketItemsText(paket.items)}
            detailWide
            flag={
              sale.paketOffered(paket)
                ? null
                : {
                    text: tsales('sales.paket.notOffered', { category: sale.categoryName }),
                    tone: 'warning',
                  }
            }
            onPress={() => {
              sale.addPaket(paket);
              onDone();
            }}
            testID={`${testID}.${paket.id}`}
          />
        ))}
      </Rows>
    </FlowScreen>
  );
}

function HeldStep({
  chrome,
  sale,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const carryOn = (key: string): void => {
    sale.resume(key);
    onDone();
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.held.title')}
      dirty={false}
      onBack={onDone}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Rows>
        {sale.held.map((cart) => (
          <AmountRow
            key={cart.key}
            label={heldLines(cart).title}
            named
            value={cart.total ?? ''}
            detail={[heldLines(cart).detail, heldWhen(cart)].join('\n')}
            detailWide
            onPress={() => carryOn(cart.key)}
            testID={`${testID}.${cart.key}`}
          />
        ))}
      </Rows>
    </FlowScreen>
  );
}

function CustomerStep({
  chrome,
  sale,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const settled = useSettledValue(text.trim());
  const customers = useSaleCustomers(text.trim() === '' ? '' : settled);
  const rows = customers.status === 'ready' ? customers.data : [];
  const [adding, setAdding] = useState(false);
  const form = useNewCustomer((customer) => {
    sale.setCustomer(customer);
    onDone();
  });
  if (adding) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tsales('sales.customers.newTitle')}
        dirty={form.dirty}
        onBack={() => {
          form.reset();
          setAdding(false);
        }}
        // Whoever has the number is most likely this same person, so picking them leads.
        {...(form.holder === null
          ? {
              primaryLabel: tsales('sales.customers.save'),
              onPrimary: form.save,
              primaryDisabled: !form.ready,
            }
          : {
              primaryLabel: tsales('sales.customers.pickHolder', { name: form.holder.name }),
              onPrimary: form.pickHolder,
              primaryDisabled: form.holderFresh,
              secondary: {
                label: tsales('sales.customers.saveNew'),
                onPress: form.save,
                disabled: !form.ready,
                testID: `${testID}.new.saveNew`,
              },
            })}
        busy={form.runner.busy}
        errorCode={form.runner.errorCode}
        onClearError={form.runner.clearError}
        testID={`${testID}.new`}
      >
        <NewCustomerFields form={form} testID={`${testID}.new`} />
      </FlowScreen>
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.customers.title')}
      dirty={false}
      onBack={onDone}
      busy={false}
      errorCode={customers.status === 'error' ? customers.code : null}
      onClearError={() => undefined}
      testID={testID}
    >
      <SearchField
        placeholder={tsales('sales.customers.search')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        value={text}
        onChangeText={setText}
        testID={`${testID}.search`}
      />
      {form.canAdd ? (
        <View style={styles.add}>
          <TextButton
            label={tsales('sales.customers.add')}
            icon="add"
            edge="start"
            onPress={() => {
              form.startFrom(text);
              setAdding(true);
            }}
            testID={`${testID}.add`}
          />
        </View>
      ) : null}
      <Rows style={styles.pickList}>
        {text.trim() === '' ? (
          <ListRow
            primaryText={tsales('sales.customers.anyone')}
            selected={sale.customer === null}
            onPress={() => {
              sale.setCustomer(null);
              onDone();
            }}
            testID={`${testID}.anyone`}
          />
        ) : null}
        {rows.map((row) => (
          <ListRow
            key={row.id}
            primaryText={row.name}
            item
            secondaryText={row.phone === null ? undefined : formatPhone(row.phone)}
            secondaryAside={
              row.atUmum ? undefined : <Text style={styles.rowCategory}>{row.categoryName}</Text>
            }
            selected={sale.customer?.id === row.id}
            onPress={() => {
              sale.setCustomer(row);
              onDone();
            }}
            testID={`${testID}.${row.id}`}
          />
        ))}
      </Rows>
      {customers.status === 'ready' && rows.length === 0 && text.trim() !== '' ? (
        <Text style={styles.muted} testID={`${testID}.none`}>
          {tsales('sales.customers.none')}
        </Text>
      ) : null}
    </FlowScreen>
  );
}

/** "Terima pembayaran" for the customer's old bon from the checkout, through Jual's own Kas. */
function OldBonStep({
  chrome,
  customer,
  printer,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customer: SaleCustomerRow;
  readonly printer: ReceiptPrinter | null;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const owed = useCustomerBonOwed(customer.id, customer.name);
  return (
    <CustomerPayStep
      chrome={chrome}
      owed={owed}
      money={null}
      customerId={customer.id}
      printer={printer}
      onDone={onDone}
      testID={testID}
    />
  );
}

/** "Tukar barang": whose goods this cart replaces and what they are worth, and the way out of it. */
function ExchangeBanner({
  sale,
  onDrop,
  testID,
}: {
  readonly sale: Sale;
  /** "Batalkan" beside the words; left out where the cart cannot let go of it now. */
  readonly onDrop: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const { exchange } = sale;
  if (exchange === null) return null;
  const line = exchangeLine(exchange);
  return (
    <View style={styles.quoteBanner}>
      <Banner
        variant={line.tone}
        message={line.message}
        actionLabel={onDrop === undefined ? undefined : tsales('sales.exchange.drop')}
        onAction={onDrop}
        testID={`${testID}.exchange`}
      />
    </View>
  );
}

/** "Simpan penawaran": like paying, it waits for a cart whose fields can all be read. */
function QuoteButton({
  label,
  fill,
  disabled,
  onPress,
  testID,
}: {
  /** Given from outside, so the row it shares can tell how wide it is. */
  readonly label: string;
  readonly fill?: boolean | undefined;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const unread = useHasUnread();
  return (
    <Button
      label={label}
      fill={fill}
      variant="secondary"
      size="compact"
      onPress={onPress}
      disabled={disabled || unread}
      testID={testID}
    />
  );
}

function CheckoutStep({
  chrome,
  sale,
  onBack,
  onPayBon,
  onReadKtp,
  onPickCustomer,
  onQuote,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly onBack: () => void;
  readonly onPayBon: (() => void) | null;
  /** "Foto KTP" for the customer taking a bon. */
  readonly onReadKtp: () => void;
  readonly onPickCustomer: () => void;
  /** "Simpan penawaran": the cart kept as a quote for its customer instead of sold. */
  readonly onQuote: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [dropping, setDropping] = useState(false);
  const fromQuote = sale.quote === null ? null : quoteCartLine(sale.quote);
  const [discounting, setDiscounting] = useState(false);
  const next = saleNextStep(sale);
  const missing = saleHintPart(sale);
  // A discount still to be asked for: the total it would come to stands over "Minta persetujuan".
  const asking = sale.discount.needsAsk;
  const swap = sale.exchange;
  // Goods swapped: what changes hands now leads, and the new goods' total is only a row above it.
  const swapEnd =
    swap === null || swap.blocked
      ? null
      : swap.left > 0
        ? {
            label: tsales('sales.exchange.doneBack'),
            amount: swap.left,
            testID: `${testID}.exchangeBack`,
          }
        : swap.due === null
          ? null
          : {
              label: tsales('sales.exchange.dueNow'),
              amount: dueNow(sale),
              testID: `${testID}.exchangeDue`,
            };
  const discounts = sale.pays && offersDiscount(sale, discounting);
  const quotes = offersQuote(sale);
  const [pickingServer, setPickingServer] = useState(false);
  const discountButton = (
    <Button
      label={tsales('sales.discount.open')}
      variant="secondary"
      size="compact"
      onPress={() => setDiscounting(true)}
      testID={`${testID}.discount.open`}
    />
  );
  const quoteButton = (
    <QuoteButton
      label={tsales('sales.quote.save')}
      disabled={!sale.canQuote}
      onPress={onQuote}
      testID={`${testID}.quoteOpen`}
    />
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales(sale.pays ? 'sales.checkout.title' : 'sales.counterOrder.review')}
      dirty={false}
      onBack={onBack}
      primaryLabel={next.label}
      onPrimary={next.run}
      primaryDisabled={next.disabled}
      // Set aside for the next customer, beside paying: the two ways a cart leaves the counter.
      secondary={
        sale.canHold && offersHold(sale)
          ? {
              label: tsales('sales.held.hold'),
              onPress: () => {
                sale.hold();
                onBack();
              },
              aside: true,
              testID: `${testID}.hold`,
            }
          : undefined
      }
      // The change to hand back, said over the save so it is never below the fold.
      question={(asking ? totalIfApproved(sale) : null) ?? checkoutLine(sale)}
      primaryHint={saleHint(sale) ?? undefined}
      busy={sale.runner.busy || sale.discount.runner.busy}
      errorCode={sale.runner.errorCode ?? sale.discount.runner.errorCode}
      onClearError={() => {
        sale.runner.clearError();
        sale.discount.runner.clearError();
      }}
      overlay={
        <>
          <ChangeCheckSheet check={sale.changeCheck} testID={testID} />
          {pickingServer ? (
            <ServedBySheet
              sale={sale}
              onClose={() => setPickingServer(false)}
              testID={`${testID}.servedBy`}
            />
          ) : null}
          {dropping && sale.exchange !== null ? (
            <ConfirmSheet
              title={tsales('sales.exchange.detachTitle')}
              message={tsales('sales.exchange.detachMessage')}
              confirmLabel={tsales('sales.exchange.detach')}
              tone="destructive"
              onConfirm={() => {
                setDropping(false);
                sale.exchange?.detach();
              }}
              cancelLabel={tsales('sales.exchange.detachKeep')}
              onCancel={() => setDropping(false)}
              testID={`${testID}.exchangeDrop`}
            />
          ) : null}
        </>
      }
      testID={testID}
    >
      <ExchangeBanner
        sale={sale}
        onDrop={sale.locked ? undefined : () => setDropping(true)}
        testID={testID}
      />
      <OrderBanner
        sale={sale}
        onGiveBack={() => {
          sale.giveBackOrder();
          onBack();
        }}
        testID={testID}
      />
      {/* A cart taken from a quote says whether its prices still hold, and lets go of it. */}
      {fromQuote === null ? null : (
        <View style={styles.quoteBanner}>
          <Banner
            variant={fromQuote.variant}
            message={fromQuote.message}
            footer={
              sale.locked || sale.quote?.detach == null ? undefined : (
                <TextButton
                  label={tsales('sales.quote.detach')}
                  onPress={sale.quote.detach}
                  edge="start"
                  testID={`${testID}.quoteDetach`}
                />
              )
            }
            testID={`${testID}.quote`}
          />
        </View>
      )}
      {/* Who buys, and so at which price: picked again here without going back to the list. */}
      {sale.picksCustomer ? (
        <CustomerLine sale={sale} onPick={onPickCustomer} testID={`${testID}.customer`} />
      ) : null}
      <AskedPart section asked={missing === 'items'}>
        <Section
          title={tsales('sales.checkout.items')}
          action={
            sale.locked ? undefined : (
              <TextButton
                label={tsales('sales.checkout.addMore')}
                icon="add"
                onPress={onBack}
                testID={`${testID}.addMore`}
              />
            )
          }
          testID={`${testID}.items`}
        >
          {sale.locked ? (
            <Text style={styles.details} testID={`${testID}.locked`}>
              {sale.lockedText}
            </Text>
          ) : null}
          <Rows>
            {sale.lines.map((line) => {
              const count = lineCount(line);
              return (
                <View
                  key={line.itemId}
                  style={styles.line}
                  testID={`${testID}.line.${line.itemId}`}
                >
                  {/* Never cut, as in the list: the model tells two items apart. */}
                  <NameLine
                    name={line.name}
                    end={
                      <Text
                        style={styles.lineAmount}
                        testID={`${testID}.line.${line.itemId}.amount`}
                      >
                        {line.amount === null ? '' : formatMoney(line.amount)}
                      </Text>
                    }
                  >
                    {sale.locked ? (
                      line.qty === 1 && line.unitPrice !== null ? null : (
                        // A paid cart cannot change: how many and at what price, on one line as in Riwayat;
                        // one piece needs none, its amount is the price.
                        <Text
                          style={[styles.details, styles.each]}
                          testID={`${testID}.line.${line.itemId}.qtyText`}
                        >
                          {line.unitPrice === null
                            ? tsales('sales.checkout.qtyLocked', { qty: line.qty })
                            : tsales('sales.receipt.lineDetail', {
                                qty: line.qty,
                                price: formatMoney(line.unitPrice),
                              })}
                        </Text>
                      )
                    ) : line.unitPrice === null ? null : (
                      <Text style={[styles.details, styles.each]}>
                        {line.onHand === null
                          ? formatMoney(line.unitPrice)
                          : tsales('sales.checkout.each', { price: formatMoney(line.unitPrice) })}
                      </Text>
                    )}
                  </NameLine>
                  {sale.locked || count.units.length === 0 ? null : (
                    <View style={styles.lineUnit}>
                      <SegmentedControl
                        options={count.units}
                        value={count.unit}
                        onChange={(unit) => sale.setUnit(line.itemId, unit)}
                        size="compact"
                        testID={`${testID}.line.${line.itemId}.unit`}
                      />
                    </View>
                  )}
                  {sale.locked ? null : (
                    <View style={styles.lineQty}>
                      <QuantityStepper
                        label={count.label}
                        labelShown={false}
                        value={count.value}
                        onChange={(typed) => sale.setQty(line.itemId, count.pieces(typed))}
                        min={1}
                        max={count.max}
                        decreaseLabel={ti('inventory.stepper.decrease')}
                        increaseLabel={ti('inventory.stepper.increase')}
                        testID={`${testID}.line.${line.itemId}.qty`}
                      />
                      <TextButton
                        label={tsales('sales.checkout.remove')}
                        accessibilityLabel={`${tsales('sales.checkout.remove')} ${line.name}`}
                        tone="danger"
                        onPress={() => sale.remove(line.itemId)}
                        edge="end"
                        testID={`${testID}.line.${line.itemId}.remove`}
                      />
                    </View>
                  )}
                  {sale.locked || count.total === null ? null : (
                    <Text style={styles.details} testID={`${testID}.line.${line.itemId}.pieces`}>
                      {count.total}
                    </Text>
                  )}
                  {line.unitPrice === null ? (
                    <Text style={styles.warning}>
                      {tsales(
                        sale.setsPrices ? 'sales.checkout.noPriceOwn' : 'sales.checkout.noPrice',
                        {
                          category: sale.categoryName,
                        },
                      )}
                    </Text>
                  ) : null}
                  {line.onHand !== null && overStock(line) ? (
                    <Text style={styles.warning} testID={`${testID}.line.${line.itemId}.overStock`}>
                      {tsales('sales.checkout.overStock', {
                        stock: shortText(line.onHand, line.qty),
                      })}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </Rows>
          <DiscountRows sale={sale} testID={testID} />
          {swapEnd === null || sale.total === null ? (
            <View style={styles.totalRow} testID={`${testID}.total`}>
              <Text style={styles.totalLabel}>{tsales('sales.checkout.total')}</Text>
              <Text style={styles.totalAmount}>
                {sale.total === null ? '…' : formatMoney(sale.total + sale.rounding)}
              </Text>
            </View>
          ) : (
            <AmountRow
              label={tsales('sales.exchange.newGoods')}
              value={sale.total + sale.rounding}
              testID={`${testID}.total`}
            />
          )}
          {sale.payment.fromDeposit === 0 ? null : (
            <AmountRow
              label={tsales('sales.deposit.label')}
              value={-sale.payment.fromDeposit}
              signed
              testID={`${testID}.fromDeposit`}
            />
          )}
          {/* The goods brought back pay first: taken off under the total, as money already in. */}
          {sale.exchange === null || sale.exchange.pays === 0 ? null : (
            <AmountRow
              label={tsales('sales.exchange.line')}
              value={-(sale.exchange.pays + sale.exchange.left)}
              signed
              testID={`${testID}.exchangePays`}
            />
          )}
          {swapEnd === null || sale.total === null ? null : (
            <View style={styles.totalRow} testID={swapEnd.testID}>
              <Text style={styles.totalLabel}>{swapEnd.label}</Text>
              <Text style={styles.totalAmount}>{formatMoney(swapEnd.amount)}</Text>
            </View>
          )}
          {asking || totalIfApproved(sale) === null ? null : (
            <Text style={styles.ifApproved} testID={`${testID}.ifApproved`}>
              {totalIfApproved(sale)}
            </Text>
          )}
          {/* What else is done with the cart as it stands: both share the row's width, a discount alone
            stays a quiet line. "Simpan penawaran" is for a named buyer who asks the price first: a
            reseller, a konter ordering stock. */}
          {quotes && discounts ? (
            <View style={styles.moves}>
              <ButtonRow>
                {discountButton}
                {quoteButton}
              </ButtonRow>
            </View>
          ) : quotes ? (
            <View style={[styles.moves, styles.lone]}>{quoteButton}</View>
          ) : discounts ? (
            <DiscountOpener onOpen={() => setDiscounting(true)} testID={`${testID}.discount`} />
          ) : null}
        </Section>
      </AskedPart>
      <AskedPart section asked={missing === 'discount'}>
        <DiscountSection
          sale={sale}
          opened={discounting}
          onClose={() => setDiscounting(false)}
          testID={`${testID}.discount`}
        />
      </AskedPart>
      {sale.pays ? (
        <AskedPart section asked={missing === 'bon'}>
          <BonSection
            sale={sale}
            onPayBon={onPayBon}
            onReadKtp={onReadKtp}
            testID={`${testID}.bon`}
          />
        </AskedPart>
      ) : null}
      {paymentShown(sale) ? (
        <AskedPart section asked={missing === 'payment'}>
          <Section
            title={
              sale.bon.applied > 0 && dueNow(sale) > 0
                ? tsales('sales.checkout.paymentNow', { amount: formatMoney(dueNow(sale)) })
                : tsales('sales.checkout.payment')
            }
            testID={`${testID}.payment`}
          >
            <PaymentLines
              lines={sale.payment.lines}
              entry={sale.payment.entry}
              accounts={sale.accounts}
              onChange={sale.payment.setLines}
              newKey={sale.payment.newKey}
              deposit={sale.payment.deposit}
              testID={`${testID}.pay`}
            />
          </Section>
        </AskedPart>
      ) : null}
      <ServedByLine
        sale={sale}
        onPick={() => setPickingServer(true)}
        testID={`${testID}.servedByOpen`}
      />
    </FlowScreen>
  );
}

function DoneStep({
  chrome,
  sale,
  printer,
  documents,
  onNew,
  onWrong,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onNew: () => void;
  /** Opens the sale just saved, where it is cancelled, exchanged or returned; null without Riwayat. */
  readonly onWrong: ((done: SaleDone) => void) | null;
  readonly testID: string;
}): React.JSX.Element {
  const done = sale.done!;
  // Goods worth less than those brought back: the rest is handed over.
  const back = done.exchange?.cashBack ?? 0;
  const receipt = useSaleReceipt(done.saleId, printer, documents);
  usePrintsAlone(done.saleId, receipt, printer);
  // It stands where the save was: the second tap of a double one must not take the change away
  // before it is read.
  const held = useJustOpened();
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.sell.title')}
      dirty={false}
      onBack={onNew}
      primaryLabel={tsales('sales.done.new')}
      onPrimary={onNew}
      primaryDisabled={held}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <OutcomeState
        tone="success"
        icon="check"
        title={tsales(done.exchange === null ? 'sales.done.title' : 'sales.exchange.saved')}
        message={tsales('sales.done.summary', {
          number: done.saleNumber,
          amount: formatMoney(done.total),
        })}
        testID={`${testID}.outcome`}
      >
        {done.change > 0 || done.cash || back > 0 ? (
          <View style={styles.change} testID={`${testID}.change`}>
            {done.change > 0 ? (
              <>
                <Text style={styles.changeLabel}>{tsales('sales.done.change')}</Text>
                <Text style={styles.changeAmount}>{formatMoney(done.change)}</Text>
              </>
            ) : back > 0 ? (
              <>
                <Text style={styles.changeLabel}>{tsales('sales.exchange.doneBack')}</Text>
                <Text style={styles.changeAmount}>{formatMoney(back)}</Text>
              </>
            ) : (
              <Text style={styles.changeLabel}>{tsales('sales.done.exact')}</Text>
            )}
          </View>
        ) : null}
        {done.exchange === null ? null : (
          <Text style={styles.bonLine} testID={`${testID}.exchange`}>
            {done.exchange.paid > 0
              ? `${tsales('sales.exchange.paid', { amount: formatMoney(done.exchange.paid) })}\n`
              : null}
            {tsales('sales.exchange.done', {
              amount: formatMoney(done.exchange.amount),
              number: keepCodeWhole(done.exchange.saleNumber),
            })}
            {done.exchange.waits === 0
              ? null
              : `\n${tsales('sales.return.confirmLater', { amount: formatMoney(done.exchange.waits) })}`}
          </Text>
        )}
        {done.bon > 0 ? (
          <Text style={styles.bonLine} testID={`${testID}.bon`}>
            {done.exchange === null && done.total > done.bon
              ? `${tsales('sales.exchange.paid', { amount: formatMoney(done.total - done.bon) })}\n`
              : null}
            {tsales('sales.done.bon', {
              amount: formatMoney(done.bon),
              name: done.customerName ?? '',
            })}
          </Text>
        ) : null}
      </OutcomeState>
      <ReceiptActions receipt={receipt} testID={testID} />
      {onWrong === null ? null : (
        <View style={styles.wrong}>
          <TextButton
            label={tsales('sales.done.wrong')}
            onPress={() => onWrong(done)}
            testID={`${testID}.wrong`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

/**
 * "Simpan penawaran": the cart, priced for its customer, kept as a quote until the day picked, with
 * a note for the buyer; nothing is sold and no stock moves.
 */
function QuoteSaveStep({
  chrome,
  sale,
  now,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [days, setDays] = useState<number>(7);
  const [note, setNote] = useState('');
  const validUntil = quoteValidUntil(now(), days);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.quote.save')}
      dirty={note.trim() !== '' || days !== 7}
      onBack={onBack}
      primaryLabel={tsales('sales.quote.save')}
      onPrimary={() => sale.saveQuote(validUntil, note)}
      primaryDisabled={!sale.canQuote}
      busy={sale.runner.busy}
      errorCode={sale.runner.errorCode}
      onClearError={sale.runner.clearError}
      testID={testID}
    >
      <Text style={styles.quoteBuyer} testID={`${testID}.buyer`}>
        {sale.customer?.name ?? ''}
      </Text>
      <Text style={styles.quoteTotal} testID={`${testID}.total`}>
        {sale.total === null ? '…' : formatMoney(sale.total)}
      </Text>
      <View style={styles.quoteFields}>
        <View>
          <Text style={styles.customerName}>{tsales('sales.quote.validFor')}</Text>
          <SegmentedControl<string>
            options={QUOTE_DAY_CHOICES.map((count) => ({
              value: String(count),
              label: tsales('sales.quote.days', { count }),
            }))}
            value={String(days)}
            onChange={(value) => setDays(Number(value))}
            testID={`${testID}.days`}
          />
          <Text style={styles.quoteUntil} testID={`${testID}.until`}>
            {tsales('sales.quote.validUntil', { date: formatDayInText(validUntil) })}
          </Text>
        </View>
        <TextInput
          label={tsales('sales.quote.note')}
          value={note}
          onChangeText={(text) => setNote(text.slice(0, MAX_QUOTE_NOTE))}
          placeholder={tsales('sales.quote.notePlaceholder')}
          multiline
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** The quote just saved: its number and total, printed or sent to the buyer, then a new cart. */
function QuoteSavedStep({
  chrome,
  sale,
  now,
  printer,
  documents,
  onNew,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly now: () => number;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onNew: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const saved = sale.quoteSaved!;
  const view = useQuoteView(saved.quoteId, now, printer, documents);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.sell.title')}
      dirty={false}
      onBack={onNew}
      primaryLabel={tsales('sales.quote.new')}
      onPrimary={onNew}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <OutcomeState
        tone="success"
        icon="check"
        title={tsales('sales.quote.saved')}
        message={tsales('sales.quote.savedSummary', {
          number: keepCodeWhole(saved.quoteNumber),
          amount: formatMoney(saved.total),
        })}
        testID={`${testID}.outcome`}
      >
        <Text style={styles.bonLine} testID={`${testID}.for`}>
          {tsales('sales.quote.savedFor', {
            name: saved.customerName,
            date: formatDayInText(saved.validUntil),
          })}
        </Text>
      </OutcomeState>
      <QuoteActions view={view} testID={testID} />
    </FlowScreen>
  );
}

/** What the plus, the minus and the count between them take beside a row's price. */
const STEPPER_ROOM = size.control * 3 + space.xs * 2 + space.sm;

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm, gap: space.sm },
  quoteBanner: { marginBottom: space.md },
  quoteBuyer: { ...type.heading, color: color.text },
  quoteTotal: { ...type.display, color: color.text, ...numeric, marginTop: space.xs },
  moves: { marginTop: space.md },
  lone: { alignItems: 'flex-start' },
  quoteFields: { gap: space.lg, marginTop: space.lg },
  quoteUntil: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  warning: { ...type.bodySm, color: color.warning, fontWeight: '600' },
  // A text button on its own line keeps its full height (a large font wraps it).
  addNew: { alignItems: 'flex-start' },
  paidBanner: { marginTop: space.sm },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
  customer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  customerText: { flex: 1 },
  customerName: { ...type.bodySm, fontWeight: '600', color: color.text },
  customerCategory: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  customerAction: { ...type.bodySm, fontWeight: '600', color: color.primary },
  pressed: { opacity: 0.7 },
  cartBar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  cartText: { flex: 1, minHeight: touch.min, justifyContent: 'center' },
  cartSaid: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  cartPieces: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  cartPiecesOpen: { color: color.primary, fontWeight: '600' },
  cartTotal: { ...type.heading, color: color.text, ...numeric },
  sheetPay: { gap: space.md },
  cartLine: { gap: space.xs, paddingVertical: space.md },
  cartLineBelow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  row: {
    minHeight: touch.rowMin,
    gap: space.sm,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
  },
  words: { gap: 2 },
  name: { ...type.name, color: color.text },
  details: { ...type.bodySm, color: color.textMuted },
  heldTotal: { ...type.name, ...numeric, color: color.text },
  price: { ...type.name, color: color.text, ...numeric },
  priceNone: { ...type.bodySm, color: color.textMuted },
  // As tall as the buttons beside it, so the price is level with them.
  money: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    columnGap: space.md,
    minHeight: size.control,
  },
  besideStepper: { marginRight: STEPPER_ROOM },
  rowStepper: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    paddingRight: 0,
    paddingLeft: space.sm,
    paddingVertical: space.md,
  },
  stock: { ...type.bodySm, color: color.text, ...numeric },
  stockOut: { color: color.textMuted },
  stockBelow: { color: color.danger, fontWeight: '700' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  option: {
    minHeight: touch.min,
    minWidth: 88,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    justifyContent: 'center',
  },
  optionPicked: { borderColor: color.primary, borderWidth: border.focus },
  optionCount: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  optionCountLabel: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  optionLabel: { ...type.bodyBold, color: color.text },
  optionStock: { ...type.caption, color: color.textMuted, ...numeric },
  pickList: { marginHorizontal: -space.lg, marginTop: space.sm },
  // A list under a section's text, its rows' own padding lining their text up with it.
  bleed: { marginHorizontal: -space.lg },
  add: { marginTop: space.sm },
  rowCategory: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  line: { paddingVertical: space.md, gap: space.sm },
  lineAmount: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.text,
    ...numeric,
    textAlign: 'right',
  },
  lineUnit: { marginTop: space.sm },
  lineQty: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  each: numeric,
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: space.md,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  totalLabel: { ...type.bodyBold, color: color.text },
  ifApproved: { ...type.bodySm, color: color.textMuted, textAlign: 'right', marginTop: space.xs },
  totalAmount: { ...type.heading, color: color.text, ...numeric },
  sheetMoves: {
    marginTop: space.md,
    alignItems: 'flex-start',
  },
  change: { alignItems: 'center', gap: space.xs, marginTop: space.md },
  changeLabel: { ...type.body, color: color.textMuted },
  changeAmount: { ...type.display, color: color.text, ...numeric },
  wrong: { alignItems: 'center', marginTop: space.xl },
  bonLine: { ...type.body, color: color.text, textAlign: 'center', marginTop: space.sm },
});
