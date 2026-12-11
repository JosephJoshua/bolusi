/**
 * SellHome — the Jual place at the shell's Jual tab: the counter sale, with the item list it reads
 * from Barang and the drawer it pays into from Kas; Riwayat, the store's sales by day; and Pelanggan,
 * the store's customers. It stays mounted once opened, so a cart is still there after a look at
 * another place, the history or a customer. While
 * a step is open it publishes its back to the shell.
 */
import { InventoryRuntimeProvider, type InventoryRuntime } from '@bolusi/modules/inventory/screens';
import { MoneyRuntimeProvider, type MoneyRuntime } from '@bolusi/modules/money/screens';
import {
  type DocumentPrinter,
  type PlaceStep,
  type ReceiptPrinter,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import { RepairRuntimeProvider, type RepairRuntime } from '@bolusi/modules/repair/screens';
import {
  CustomersSurface,
  SaleSurface,
  SalesHistorySurface,
  SalesRuntimeProvider,
  tsales,
  type SaleCustomerRow,
  type SellTo,
  type SaleDraftKeeping,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import { SegmentedControl, space } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';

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
  /** A customer opened on their page from another place (the search); back returns to the list. */
  readonly openCustomer?:
    { readonly nonce: number; readonly customerId: string } | null | undefined;
  readonly onOpenTicket: (ticketId: string) => void;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpenSyncStatus: () => void;
  /** The phone's kept carts: the one in hand and those held. */
  readonly keeping?: SaleDraftKeeping | undefined;
  /**
   * Whether this device sells here: false on a store visit, which reads the store's sales and
   * customers but sells only on the store's own devices.
   */
  readonly sells?: boolean | undefined;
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
  openSale = null,
  openCustomer: customerAsked = null,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  keeping,
  receiptPrinter = null,
  documentPrinter = null,
  sells = true,
}: SellHomeProps): React.JSX.Element {
  useToastScope('sell');
  const [section, setSection] = useState<Section>(sells ? 'sale' : 'history');
  const [saleNonce, setSaleNonce] = useState<number | null>(null);
  if (openSale !== null && openSale.nonce !== saleNonce) {
    setSaleNonce(openSale.nonce);
    setSection('history');
  }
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
    setCustomerOpen((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      customerId: customerAsked.customerId,
      onBack: () => setSection('customers'),
    }));
    setSection('customers');
  }
  // A customer's page starts a sale to them: Jual takes them as the buyer.
  const [sellTo, setSellTo] = useState<SellTo | null>(null);
  const sellToCustomer = useCallback((customer: SaleCustomerRow) => {
    setSellTo({ nonce: Date.now(), customer });
    setSection('sale');
  }, []);
  const [steps, setSteps] = useState<Readonly<Record<Section, PlaceStep | null>>>(NO_STEPS);
  const registerSaleStep = useCallback(
    (step: PlaceStep | null) => setSteps((current) => ({ ...current, sale: step })),
    [],
  );
  const registerHistoryStep = useCallback(
    (step: PlaceStep | null) => setSteps((current) => ({ ...current, history: step })),
    [],
  );
  const registerCustomersStep = useCallback(
    (step: PlaceStep | null) => setSteps((current) => ({ ...current, customers: step })),
    [],
  );
  // The section shown publishes its open step to the shell, so back closes it.
  const step = steps[section];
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
        options={[
          ...(sells ? [{ value: 'sale' as const, label: tsales('sales.sell.title') }] : []),
          { value: 'history', label: tsales('sales.history.short') },
          { value: 'customers', label: tsales('sales.customerList.title') },
        ]}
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
            <View style={section === 'sale' ? styles.fill : styles.hidden}>
              <SaleSurface
                chrome={chrome}
                place={place}
                now={now}
                onRegisterStep={registerSaleStep}
                sellTo={sellTo}
                keeping={keeping}
                receiptPrinter={receiptPrinter}
                documentPrinter={documentPrinter}
              />
            </View>
          ) : null}
          <View style={section === 'history' ? styles.fill : styles.hidden}>
            <SalesHistorySurface
              chrome={chrome}
              place={place}
              now={now}
              receiptPrinter={receiptPrinter}
              documentPrinter={documentPrinter}
              onRegisterStep={registerHistoryStep}
              onOpenCustomer={openCustomer}
              open={openSale}
            />
          </View>
          <View style={section === 'customers' ? styles.fill : styles.hidden}>
            <RepairRuntimeProvider runtime={repair}>
              <CustomersSurface
                chrome={chrome}
                place={place}
                onOpenTicket={onOpenTicket}
                now={now}
                receiptPrinter={receiptPrinter}
                documentPrinter={documentPrinter}
                open={customerOpen}
                onRegisterStep={registerCustomersStep}
                onSell={sells ? sellToCustomer : undefined}
              />
            </RepairRuntimeProvider>
          </View>
        </SalesRuntimeProvider>
      </InventoryRuntimeProvider>
    </MoneyRuntimeProvider>
  );
}

type Section = 'sale' | 'history' | 'customers';

const NO_STEPS: Readonly<Record<Section, PlaceStep | null>> = {
  sale: null,
  history: null,
  customers: null,
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  sections: { marginBottom: space.md },
});
