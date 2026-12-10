/**
 * Riwayat penjualan on the phone: the store's sales one day at a time, newest first. A sale opens
 * to what was sold and how it was paid, with "Cetak ulang" and "Kirim struk" for a customer who
 * comes back for the receipt. The day and the search live in `useSalesHistory`.
 */
import { formatDateTime, formatMoney, formatTime, t } from '@bolusi/i18n';
import { AmountRow, AppShell, color, EmptyState, Rows, space, Text, type } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PlaceStep, ReceiptPrinter } from '../../screen-kit/index.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import {
  saleItemsLine,
  saleRowDetail,
  saleWhoLine,
  useSalesDay,
  useSearchedSales,
} from '../history.js';
import { tsales } from '../i18n.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { receiptChange } from '../receipt.js';
import { ReceiptActions } from './ReceiptActions.js';

export interface SalesHistorySurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** This device's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** Published while a sale is open, so hardware back closes it; null on the list. */
  readonly onRegisterStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function SalesHistorySurface({
  chrome,
  place,
  now,
  receiptPrinter = null,
  onRegisterStep,
  testID = 'sales.history',
}: SalesHistorySurfaceProps): React.JSX.Element {
  const [day, setDay] = useState<number | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [text, setText] = useState('');
  const history = useSalesDay(now, day, setDay);
  const rows = useSearchedSales(history.all, text);

  useEffect(() => {
    onRegisterStep?.(opened === null ? null : { back: () => setOpened(null), listBeside: false });
  }, [opened, onRegisterStep]);

  if (opened !== null) {
    return (
      <SaleDetailStep
        chrome={chrome}
        saleId={opened}
        printer={receiptPrinter}
        onBack={() => setOpened(null)}
        testID={`${testID}.sale`}
      />
    );
  }
  return (
    <AppShell title={place.title} syncChip={chrome.syncChip} avatar={chrome.avatar} testID={testID}>
      {place.sections}
      <View style={styles.tools}>
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={tsales('sales.history.search')}
          clearLabel={t('core.action.clearSearch')}
          actions={[]}
          download={history.download(() => rows)}
          narrowed={text.trim() !== ''}
          testID={testID}
        />
      </View>
      <DayStepper
        label={history.dayLabel}
        previousLabel={tsales('sales.history.previousDay')}
        nextLabel={tsales('sales.history.nextDay')}
        onPrevious={history.previous}
        onNext={history.next}
        testID={testID}
      />
      {history.summary === null ? null : (
        <Text style={styles.summary} testID={`${testID}.summary`}>
          {history.summary}
        </Text>
      )}
      <QueryView
        query={history.query}
        onBack={place.onOpenSyncStatus}
        onRetry={history.retry}
        testID={testID}
      >
        {({ more }) =>
          history.all.length === 0 ? (
            <EmptyState title={history.emptyTitle} testID={`${testID}.empty`} />
          ) : rows.length === 0 ? (
            <EmptyState title={tsales('sales.history.noMatches')} testID={`${testID}.noMatches`} />
          ) : (
            <View>
              <Rows>
                {rows.map((row) => (
                  <AmountRow
                    key={row.id}
                    label={saleItemsLine(row)}
                    detail={`${row.saleNumber} · ${saleRowDetail(row, formatTime(row.soldAt))}`}
                    detailWide
                    value={row.total}
                    onPress={() => setOpened(row.id)}
                    freshId={row.id}
                    testID={`${testID}.row.${row.id}`}
                  />
                ))}
              </Rows>
              {more ? (
                <Text style={styles.muted} testID={`${testID}.more`}>
                  {tsales('sales.history.more')}
                </Text>
              ) : null}
            </View>
          )
        }
      </QueryView>
    </AppShell>
  );
}

/** One sale as it was rung up: its lines, its payments, and the receipt again. */
function SaleDetailStep({
  chrome,
  saleId,
  printer,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const receipt = useSaleReceipt(saleId, printer);
  const sale = receipt.sale;
  const change = sale === null ? 0 : receiptChange(sale);
  return (
    <FlowScreen
      chrome={chrome}
      // The number alone: a long title would split it at a large font.
      title={sale === null ? tsales('sales.history.title') : sale.saleNumber}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {sale === null ? null : (
        <>
          <Text style={styles.facts} testID={`${testID}.facts`}>
            {`${formatDateTime(sale.soldAt)}\n${saleWhoLine(sale)}`}
          </Text>
          <ReceiptActions receipt={receipt} testID={testID} />
          <Section title={tsales('sales.history.detail.items')} testID={`${testID}.items`}>
            <Rows>
              {sale.lines.map((line, index) => (
                <AmountRow
                  key={index}
                  label={line.name}
                  detail={tsales('sales.receipt.lineDetail', {
                    qty: line.qty,
                    price: formatMoney(line.unitPrice),
                  })}
                  value={line.qty * line.unitPrice}
                  testID={`${testID}.line.${String(index)}`}
                />
              ))}
              {sale.discount === 0 ? null : (
                <>
                  <AmountRow
                    label={tsales('sales.receipt.subtotal')}
                    value={sale.total + sale.discount}
                    testID={`${testID}.subtotal`}
                  />
                  <AmountRow
                    label={tsales('sales.receipt.discount')}
                    detail={sale.discountReason ?? undefined}
                    value={-sale.discount}
                    signed
                    testID={`${testID}.discount`}
                  />
                </>
              )}
              <AmountRow
                label={tsales('sales.receipt.total')}
                value={sale.total}
                strong
                testID={`${testID}.total`}
              />
            </Rows>
          </Section>
          <Section title={tsales('sales.history.detail.payments')} testID={`${testID}.payments`}>
            <Rows>
              {sale.payments.map((payment, index) => (
                <AmountRow
                  key={index}
                  label={payment.method}
                  // As the receipt says it: the cash handed over, the change under it.
                  value={payment.tendered ?? payment.amount}
                  testID={`${testID}.payment.${String(index)}`}
                />
              ))}
              {change > 0 ? (
                <AmountRow
                  label={tsales('sales.receipt.change')}
                  value={change}
                  testID={`${testID}.change`}
                />
              ) : null}
              {sale.bon > 0 ? (
                <AmountRow
                  label={tsales('sales.receipt.bon')}
                  value={sale.bon}
                  testID={`${testID}.bon`}
                />
              ) : null}
            </Rows>
          </Section>
        </>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
  facts: { ...type.bodySm, color: color.textMuted },
  summary: { ...type.bodySm, color: color.textMuted, textAlign: 'center', marginBottom: space.sm },
});
