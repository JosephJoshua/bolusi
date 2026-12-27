/**
 * SellHome — the Jual place at the shell's Jual tab: the counter sale, with the item list it reads
 * from Barang and the drawer it pays into from Kas; Pesanan, the quotes written for named buyers;
 * Cek harga, a customer's price question;
 * Riwayat, the store's sales by day; and Pelanggan,
 * the store's customers. It stays mounted once opened, so a cart is still there after a look at
 * another place, the history or a customer. While
 * a step is open it publishes its back to the shell.
 */
import {
  InventoryRuntimeProvider,
  PriceCheck,
  ti,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/screens';
import type { KasOpenTarget } from '@bolusi/modules/money';
import type { PlaceSections } from '@bolusi/modules/repair';
import { MoneyRuntimeProvider, type MoneyRuntime } from '@bolusi/modules/money/screens';
import {
  type DocumentPrinter,
  type PlaceOpen,
  type PlaceStep,
  type ReceiptPrinter,
  usePlaceOpen,
  useReturnToOpener,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import { Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import { RepairRuntimeProvider, type RepairRuntime } from '@bolusi/modules/repair/screens';
import {
  CustomersSurface,
  QuotesSurface,
  SaleSurface,
  SalesHistorySurface,
  SalesRuntimeProvider,
  tsales,
  type QuoteDetail,
  type SaleCustomerRow,
  type ExchangeStart,
  type CartDraft,
  type SellTo,
  type SaleDraftKeeping,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import { SegmentedControl, space } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';

/** A section, Pelanggan on those who have not paid, or Jual with a refused sale's cart in it. */
export type SellOpenTarget = PlaceSections['sell'] | 'owing' | { readonly refused: CartDraft };

export interface SellHomeProps {
  readonly sales: SalesRuntime;
  readonly inventory: InventoryRuntime;
  readonly money: MoneyRuntime;
  /** The clock Riwayat counts its store days from. */
  readonly now: () => number;
  /** The customers' servisan, on their page. */
  readonly repair: RepairRuntime;
  /** Opens one of a customer's servisan in Servisan. */
  /** A sale opened from another place (a Kas record): Riwayat shows it on its day. */
  readonly openSale?:
    { readonly nonce: number; readonly saleId: string; readonly soldAt: number } | null | undefined;
  /** A customer opened on their page from another place (the search, Perlu dicek). */
  readonly openCustomer?:
    { readonly nonce: number; readonly customerId: string } | null | undefined;
  /** Back from such a sale's or customer's page: to the place that opened it, if one did. */
  readonly onReturn?: (() => void) | undefined;
  /** A quote to open in Pesanan, once per nonce (a tapped link-order notification). */
  readonly openQuote?: { readonly nonce: number; readonly quoteId: string } | null | undefined;
  /** A section another place asks for. */
  readonly openSection?: PlaceOpen<SellOpenTarget> | null | undefined;
  /** Link orders and agreed quotes waiting in Pesanan, counted on its section. */
  readonly ordersWaiting?: number | undefined;
  readonly onOpenTicket: (ticketId: string) => void;
  /** Takes in a phone of a customer's from their page; absent where this person takes none in. */
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Opens Kas from a customer's page; absent where this person has no Kas here. */
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpenSyncStatus: () => void;
  /** The phone's kept carts: the one in hand and those held. */
  readonly keeping?: SaleDraftKeeping | undefined;
  /**
   * The sections the place map shows here. A store visit has no counter sale: it reads the store's
   * sales and customers, and sells only on the store's own devices.
   */
  readonly sections: readonly Section[];
  /** The phone's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The phone's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Published while a step is open; null on the list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function SellHome({
  sales,
  inventory,
  money,
  now,
  repair,
  onOpenTicket,
  onNewServisan,
  onOpenKas,
  openSale = null,
  openCustomer: customerAsked = null,
  onReturn,
  openQuote = null,
  ordersWaiting = 0,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  openSection = null,
  keeping,
  receiptPrinter = null,
  documentPrinter = null,
  sections: shown,
}: SellHomeProps): React.JSX.Element {
  useToastScope('sell');
  const sells = shown.includes('sale');
  const [picked, setSection] = useState<Section>(shown[0] ?? 'history');
  // A section taken away (a grant changed) falls back to one still here.
  const section: Section = shown.includes(picked) ? picked : (shown[0] ?? 'history');
  // The sale opened in Riwayat, and where back from it goes.
  const [saleAsk, setSaleAsk] = useState<{
    readonly nonce: number;
    readonly saleId: string;
    readonly soldAt: number;
    readonly onBack: (() => void) | undefined;
  } | null>(null);
  const [saleNonce, setSaleNonce] = useState<number | null>(null);
  if (openSale !== null && openSale.nonce !== saleNonce) {
    setSaleNonce(openSale.nonce);
    const { saleId, soldAt } = openSale;
    setSaleAsk((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      saleId,
      soldAt,
      onBack: onReturn,
    }));
    setSection('history');
  }
  // A struk scanned in Jual: Riwayat shows its sale, back returning to the cart.
  const openScannedSale = useCallback((saleId: string, soldAt: number) => {
    setSaleAsk((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      saleId,
      soldAt,
      onBack: () => setSection('sale'),
    }));
    setSection('history');
  }, []);
  const [customersOwing, setCustomersOwing] = useState<PlaceOpen<'owing'> | null>(null);
  usePlaceOpen(openSection, (target) => {
    if (typeof target === 'object') {
      setSellTo({ nonce: Date.now(), refused: target.refused });
      setSection('sale');
      return;
    }
    if (target !== 'owing') {
      setSection(target);
      return;
    }
    setCustomersOwing((current) => ({ nonce: (current?.nonce ?? 0) + 1, target }));
    setSection('customers');
  });
  // The quote opened in Pesanan, and where back from it goes.
  const [quoteAsk, setQuoteAsk] = useState<{
    readonly nonce: number;
    readonly quoteId: string;
    readonly onBack: (() => void) | undefined;
  } | null>(null);
  const [quoteNonce, setQuoteNonce] = useState<number | null>(null);
  if (openQuote !== null && openQuote.nonce !== quoteNonce && shown.includes('quotes')) {
    setQuoteNonce(openQuote.nonce);
    setQuoteAsk((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      quoteId: openQuote.quoteId,
      onBack: onReturn,
    }));
    setSection('quotes');
  }
  const openCustomerQuote = useCallback((quoteId: string) => {
    setQuoteAsk((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      quoteId,
      onBack: () => setSection('customers'),
    }));
    setSection('quotes');
  }, []);
  const [steps, setSteps] = useState<Readonly<Record<Section, PlaceStep | null>>>(NO_STEPS);
  // A sale's buyer opened from Riwayat: Pelanggan shows them, back returning to the sale.
  const [customerOpen, setCustomerOpen] = useState<{
    readonly nonce: number;
    readonly customerId: string;
    readonly onBack: () => void;
  } | null>(null);
  const openCustomer = useCallback((customerId: string) => {
    setCustomerOpen((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      customerId,
      onBack: () => setSection('history'),
    }));
    setSection('customers');
  }, []);
  const [askedNonce, setAskedNonce] = useState<number | null>(null);
  if (customerAsked !== null && customerAsked.nonce !== askedNonce) {
    setAskedNonce(customerAsked.nonce);
    // From a quote's page, back shows the quote again.
    const opener: Section = section === 'quotes' && steps.quotes !== null ? 'quotes' : 'customers';
    setCustomerOpen((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      customerId: customerAsked.customerId,
      onBack: () => {
        setSection(opener);
        onReturn?.();
      },
    }));
    setSection('customers');
  }
  // A customer's page starts a sale to them: Jual takes them as the buyer.
  const [sellTo, setSellTo] = useState<SellTo | null>(null);
  const sellToCustomer = useCallback((customer: SaleCustomerRow) => {
    setSellTo({ nonce: Date.now(), customer });
    setSection('sale');
  }, []);
  // A quote in Pesanan turned into a sale: Jual takes it into the cart.
  const sellQuote = useCallback((quote: QuoteDetail) => {
    setSellTo({ nonce: Date.now(), quote });
    // Its page closes because it is being sold, not to go back.
    setQuoteAsk(null);
    setSection('sale');
  }, []);
  // "Tukar barang" on a sale: Jual picks what replaces the pieces brought back.
  const sellExchange = useCallback((exchange: ExchangeStart) => {
    setSellTo({ nonce: Date.now(), exchange });
    setSection('sale');
  }, []);
  const registerSaleStep = useCallback(
    (step: PlaceStep | null) =>
      setSteps((current) => (current.sale === step ? current : { ...current, sale: step })),
    [],
  );
  const registerQuotesStep = useCallback(
    (step: PlaceStep | null) => setSteps((current) => ({ ...current, quotes: step })),
    [],
  );
  const registerHistoryStep = useCallback(
    (step: PlaceStep | null) =>
      setSteps((current) => (current.history === step ? current : { ...current, history: step })),
    [],
  );
  const registerCustomersStep = useCallback(
    (step: PlaceStep | null) =>
      setSteps((current) =>
        current.customers === step ? current : { ...current, customers: step },
      ),
    [],
  );
  // The section shown publishes its open step to the shell, so back closes it.
  const step = steps[section];
  useReturnToOpener(
    saleAsk === null ? null : { nonce: saleAsk.nonce, page: true },
    steps.history,
    saleAsk?.onBack,
  );
  useReturnToOpener(
    quoteAsk === null ? null : { nonce: quoteAsk.nonce, page: true },
    steps.quotes,
    quoteAsk?.onBack,
  );
  useEffect(() => {
    onRegisterSurfaceNav?.(
      step === null
        ? null
        : {
            handleBack: () => {
              step.back();
              return true;
            },
            // Both sections stay mounted: nothing is lost by leaving.
            requestLeave: (proceed) => proceed(),
            listBeside: step.listBeside,
          },
    );
  }, [step, onRegisterSurfaceNav]);
  useEffect(() => () => onRegisterSurfaceNav?.(null), [onRegisterSurfaceNav]);
  const sections = (
    <View key={section} style={styles.sections}>
      <SegmentedControl<Section>
        options={shown.map((value) => ({
          value,
          label: SECTION_LABEL[value](),
          ...(value === 'quotes' && ordersWaiting > 0 ? { count: ordersWaiting } : {}),
        }))}
        value={section}
        onChange={setSection}
        layout="sections"
        testID="sell.sections"
      />
    </View>
  );
  const title = tsales('sales.sell.title');
  const place = useMemo(
    () => ({ title, sections, onOpenSyncStatus }),
    [title, sections, onOpenSyncStatus],
  );
  const chrome = useMemo(() => ({ syncChip, avatar }), [syncChip, avatar]);
  return (
    <MoneyRuntimeProvider runtime={money}>
      <InventoryRuntimeProvider runtime={inventory}>
        <SalesRuntimeProvider runtime={sales}>
          {sells ? (
            <Shown when={section === 'sale'}>
              <SaleSurface
                chrome={chrome}
                place={place}
                now={now}
                onRegisterStep={registerSaleStep}
                sellTo={sellTo}
                keeping={keeping}
                receiptPrinter={receiptPrinter}
                documentPrinter={documentPrinter}
                onOpenSale={shown.includes('history') ? openScannedSale : undefined}
              />
            </Shown>
          ) : null}
          {shown.includes('quotes') ? (
            <Shown when={section === 'quotes'}>
              <RepairRuntimeProvider runtime={repair}>
                <QuotesSurface
                  chrome={chrome}
                  place={place}
                  now={now}
                  receiptPrinter={receiptPrinter}
                  documentPrinter={documentPrinter}
                  onRegisterStep={registerQuotesStep}
                  onSell={sells ? sellQuote : undefined}
                  open={quoteAsk}
                />
              </RepairRuntimeProvider>
            </Shown>
          ) : null}
          {shown.includes('prices') ? (
            <Shown when={section === 'prices'}>
              <PriceCheck chrome={chrome} place={place} />
            </Shown>
          ) : null}
          <Shown when={section === 'history'}>
            <SalesHistorySurface
              chrome={chrome}
              place={place}
              now={now}
              receiptPrinter={receiptPrinter}
              documentPrinter={documentPrinter}
              onRegisterStep={registerHistoryStep}
              onOpenCustomer={openCustomer}
              onExchange={sells ? sellExchange : undefined}
              open={saleAsk}
            />
          </Shown>
          <Shown when={section === 'customers'}>
            <RepairRuntimeProvider runtime={repair}>
              <CustomersSurface
                chrome={chrome}
                place={place}
                onOpenTicket={onOpenTicket}
                onNewServisan={onNewServisan}
                onOpenKas={onOpenKas}
                onOpenQuote={shown.includes('quotes') ? openCustomerQuote : undefined}
                now={now}
                receiptPrinter={receiptPrinter}
                documentPrinter={documentPrinter}
                open={customerOpen}
                openList={customersOwing}
                onRegisterStep={registerCustomersStep}
                onSell={sells ? sellToCustomer : undefined}
                onExchange={sells ? sellExchange : undefined}
              />
            </RepairRuntimeProvider>
          </Shown>
        </SalesRuntimeProvider>
      </InventoryRuntimeProvider>
    </MoneyRuntimeProvider>
  );
}

type Section = PlaceSections['sell'];

const SECTION_LABEL: Readonly<Record<Section, () => string>> = {
  sale: () => tsales('sales.sell.title'),
  quotes: () => tsales('sales.quotes.title'),
  prices: () => ti('inventory.priceCheck.section'),
  history: () => tsales('sales.history.short'),
  customers: () => tsales('sales.customerList.title'),
};

const NO_STEPS: Readonly<Record<Section, PlaceStep | null>> = {
  sale: null,
  quotes: null,
  prices: null,
  history: null,
  customers: null,
};

const styles = StyleSheet.create({
  sections: { marginBottom: space.md },
});
