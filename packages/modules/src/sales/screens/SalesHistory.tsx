/**
 * Riwayat penjualan on the phone: the store's sales one day at a time, newest first. A sale opens
 * to what was sold and how it was paid, with "Cetak ulang" and "Kirim struk" for a customer who
 * comes back for the receipt. The day and the search live in `useSalesHistory`.
 */
import { formatDateTime, formatMoney, formatTime, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  color,
  EmptyState,
  Rows,
  space,
  Text,
  TextButton,
  TextInput,
  type,
} from '@bolusi/ui';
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
import { useSaleCancel, type SaleCancel } from '../sale-cancel.js';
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
  const [cancelling, setCancelling] = useState(false);
  const [text, setText] = useState('');
  const history = useSalesDay(now, day, setDay);
  const rows = useSearchedSales(history.all, text);

  useEffect(() => {
    onRegisterStep?.(
      opened === null
        ? null
        : {
            back: () => (cancelling ? setCancelling(false) : setOpened(null)),
            listBeside: false,
          },
    );
  }, [opened, cancelling, onRegisterStep]);

  if (opened !== null) {
    return (
      <SaleDetailStep
        chrome={chrome}
        saleId={opened}
        printer={receiptPrinter}
        cancelling={cancelling}
        onCancelling={setCancelling}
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
                    flag={
                      row.cancelled ? { text: tsales('sales.cancel.badge'), tone: 'danger' } : null
                    }
                    value={row.total}
                    tone={row.cancelled ? 'struck' : undefined}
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
  cancelling,
  onCancelling,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  /** "Batalkan penjualan" open over the sale. */
  readonly cancelling: boolean;
  readonly onCancelling: (open: boolean) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const receipt = useSaleReceipt(saleId, printer);
  const cancel = useSaleCancel(saleId);
  const sale = receipt.sale;
  const change = sale === null ? 0 : receiptChange(sale);
  if (cancelling && sale !== null && cancel.status !== 'cancelled') {
    return (
      <CancelSaleStep
        chrome={chrome}
        cancel={cancel}
        onBack={() => onCancelling(false)}
        testID={`${testID}.cancel`}
      />
    );
  }
  const giveBack = cancel.giveBack;
  const cashBack = giveBack !== null && giveBack.cashTotal > 0;
  return (
    <FlowScreen
      chrome={chrome}
      // The number alone: a long title would split it at a large font.
      title={sale === null ? tsales('sales.history.title') : sale.saleNumber}
      onBack={onBack}
      primaryLabel={
        cashBack
          ? tsales('sales.cancel.giveBack', { amount: formatMoney(giveBack.cashTotal) })
          : undefined
      }
      onPrimary={cashBack ? cancel.giveCashBack : undefined}
      busy={cancel.runner.busy}
      errorCode={cancel.runner.errorCode}
      onClearError={cancel.runner.clearError}
      testID={testID}
    >
      {sale === null ? null : (
        <>
          <Text style={styles.facts} testID={`${testID}.facts`}>
            {`${formatDateTime(sale.soldAt)}\n${saleWhoLine(sale)}`}
          </Text>
          {cancel.cancelled === null ? null : (
            <View style={styles.cancelled} testID={`${testID}.cancelled`}>
              <Text style={styles.cancelledTitle}>
                {cancel.cancelled.byName === null
                  ? tsales('sales.cancel.cancelled')
                  : tsales('sales.cancel.cancelledBy', { name: cancel.cancelled.byName })}
              </Text>
              <Text style={styles.cancelledReason}>{cancel.cancelled.reason}</Text>
              {giveBack !== null && giveBack.other > 0 ? (
                <Text style={styles.cancelledReason} testID={`${testID}.giveBackOther`}>
                  {tsales('sales.cancel.giveBackOther', { amount: formatMoney(giveBack.other) })}
                </Text>
              ) : null}
            </View>
          )}
          {cancel.cancelled === null ? (
            <>
              <CancelStatus cancel={cancel} testID={`${testID}.cancelStatus`} />
              <ReceiptActions receipt={receipt} testID={testID} />
            </>
          ) : null}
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
          {cancel.status === 'unavailable' ||
          cancel.status === 'cancelled' ||
          cancel.status === 'waiting' ? null : (
            <View style={styles.cancelOpen}>
              <TextButton
                label={tsales('sales.cancel.action')}
                tone="danger"
                onPress={() => onCancelling(true)}
                testID={`${testID}.cancelOpen`}
              />
            </View>
          )}
        </>
      )}
    </FlowScreen>
  );
}

/**
 * "Batalkan penjualan": why, then the sale taken back at once (an owner, or a Manajer within their
 * limit) or asked of one of them.
 */
function CancelSaleStep({
  chrome,
  cancel,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly cancel: SaleCancel;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const own = cancel.status === 'own';
  const waiting = cancel.status === 'waiting';
  const empty = cancel.reason.trim() === '';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.cancel.title')}
      onBack={onBack}
      // The step is the confirm: one red press, as with a servisan's cancel. While an owner or
      // Manajer is asked, nothing more is pressed here.
      primaryLabel={
        waiting ? undefined : own ? tsales('sales.cancel.action') : tsales('sales.cancel.ask')
      }
      primaryVariant={own ? 'destructive' : 'primary'}
      onPrimary={waiting ? undefined : cancel.run}
      primaryDisabled={empty}
      primaryHint={tsales('sales.cancel.reasonHint')}
      busy={cancel.runner.busy}
      errorCode={cancel.runner.errorCode}
      onClearError={cancel.runner.clearError}
      testID={testID}
    >
      <CancelStatus cancel={cancel} testID={`${testID}.status`} />
      <Text style={styles.facts}>{tsales('sales.cancel.hint')}</Text>
      <View style={styles.reason}>
        <TextInput
          label={tsales('sales.cancel.reason')}
          value={cancel.reason}
          onChangeText={cancel.setReason}
          readOnly={waiting}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

/** An ask still waiting, or turned down, as a banner over the step or the sale. */
function CancelStatus({
  cancel,
  testID,
}: {
  readonly cancel: SaleCancel;
  readonly testID: string;
}): React.JSX.Element | null {
  if (cancel.status === 'waiting') {
    return (
      <View style={styles.banner}>
        <Banner variant="info" message={tsales('sales.cancel.waiting')} testID={testID} />
      </View>
    );
  }
  if (cancel.status !== 'rejected') return null;
  return (
    <View style={styles.banner}>
      <Banner
        variant="warning"
        message={
          cancel.note === null
            ? tsales('sales.cancel.rejectedNoNote')
            : tsales('sales.cancel.rejected', { note: cancel.note })
        }
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
  facts: { ...type.bodySm, color: color.textMuted },
  warning: { color: color.warning, fontWeight: '600' },
  reason: { marginTop: space.md, marginBottom: space.sm },
  banner: { marginBottom: space.md },
  // Apart from the receipt and its money, as a transfer's cancel is.
  cancelOpen: { marginTop: space['2xl'], alignItems: 'center' },
  cancelled: {
    marginTop: space.md,
    padding: space.md,
    gap: space.xs,
    borderRadius: 8,
    backgroundColor: color.dangerBg,
  },
  cancelledTitle: { ...type.body, color: color.onDangerBg, fontWeight: '600' },
  cancelledReason: { ...type.bodySm, color: color.onDangerBg },
  summary: { ...type.bodySm, color: color.textMuted, textAlign: 'center', marginBottom: space.sm },
});
