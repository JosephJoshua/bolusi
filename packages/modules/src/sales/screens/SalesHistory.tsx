/**
 * Riwayat penjualan on the phone: the store's sales one day at a time, newest first. A sale opens
 * to what was sold and how it was paid, with "Cetak ulang" and "Kirim struk" for a customer who
 * comes back for the receipt. The day and the search live in `useSalesHistory`.
 */
import {
  formatDayInText,
  formatDayTime,
  formatMoney,
  formatTime,
  keepCodeWhole,
  t,
} from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  BottomActions,
  Button,
  color,
  ConfirmSheet,
  EmptyState,
  ListRow,
  Rows,
  size,
  space,
  SwitchRow,
  Text,
  Fact,
  TextButton,
  TextInput,
  type,
  numeric,
  pullControl,
  usePullRefresh,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { DocumentPrinter, PlaceStep, ReceiptPrinter } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';
import { ta } from '../../approvals/i18n.js';
import { ti } from '../../inventory/i18n.js';
import { RusakCausePicker } from '../../inventory/screens/RusakCausePicker.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  MoreSheet,
  QueryView,
  Section,
  type MoreMove,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import {
  saleItemsLine,
  rowAmount,
  saleFlagLine,
  saleRowDetail,
  returnedLine,
  saleWhoLines,
  servedLines,
  firstDayOf,
  useDayOfSale,
  useSalesDay,
  type SaleToOpen,
  useSaleByNumber,
  useSalesSearch,
} from '../history.js';
import { tsales } from '../i18n.js';
import { paketsSaving } from '../paket.js';
import { paketLabel } from '../paket-copy.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { takesPayments, useCustomerBonOwed } from '../customer-owed.js';
import { useMoneyRuntime } from '../../money/runtime.js';
import { CustomerPayStep } from './CustomerPayStep.js';
import { receiptChange } from '../receipt.js';
import { usePaymentCancelAsks } from '../payment-cancel-ask.js';
import { useSaleCancel, type ReturnBackLine, type SaleCancel } from '../sale-cancel.js';
import {
  pickedLine,
  returnActionLabel,
  returnByLine,
  returnHint,
  returnNeedsReason,
  returnsTitle,
  saleAfterReturns,
  useSaleReturn,
  type PiecesForm,
  type SaleReturn,
} from '../sale-return.js';
import {
  exchangeHint,
  useSaleExchange,
  type ExchangeStart,
  type SaleExchange,
} from '../sale-exchange.js';
import { rowTime, type DaySaleRow, type SaleClaimRow, type SaleReturnRow } from '../queries.js';
import {
  claimAsks,
  claimHint,
  claimTerm,
  useWarrantyClaim,
  type WarrantyClaim,
} from '../warranty-claim.js';
import { ReceiptActions } from './ReceiptActions.js';

export interface SalesHistorySurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** This device's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Published while a sale is open, so hardware back closes it; null on the list. */
  readonly onRegisterStep?: ((step: PlaceStep | null) => void) | undefined;
  /** Opens a sale's buyer in Pelanggan. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
  /** "Tukar barang": Jual picks what replaces the pieces; absent where this device does not sell. */
  readonly onExchange?: ((start: ExchangeStart) => void) | undefined;
  /** A sale to show from another place (a Kas record), on its own day. */
  readonly open?: (SaleToOpen & { readonly nonce: number }) | null | undefined;
  readonly testID?: string | undefined;
}

export function SalesHistorySurface({
  chrome,
  place,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  onRegisterStep,
  onOpenCustomer,
  onExchange,
  open = null,
  testID = 'sales.history',
}: SalesHistorySurfaceProps): React.JSX.Element {
  const pull = usePullRefresh();
  const [day, setDay] = useState<number | null>(null);
  // The sale open, with what is open over it ("Batalkan penjualan", "Retur barang"): one value, so
  // a step opened on one sale never stands over another.
  const [opened, setShown] = useState<OpenedSale | null>(null);
  const setOpened = (saleId: string | null): void =>
    setShown(saleId === null ? null : { saleId, over: null });
  // The host drops its ask once taken up; the day may still be on its way.
  const [asked, setAsked] = useState<SaleToOpen | null>(null);
  const [openedNonce, setOpenedNonce] = useState<number | null>(null);
  if (open !== null && open.nonce !== openedNonce) {
    setOpenedNonce(open.nonce);
    setDay(firstDayOf(open));
    setOpened(open.saleId);
    setAsked(open);
  }
  useDayOfSale(asked, setDay);
  const [text, setText] = useState('');
  const history = useSalesDay(now, day, setDay);
  const search = useSalesSearch(history, text);
  const openNumber = useSaleByNumber(setOpened);
  const scan = useInventoryRuntime().scanCode;
  const rows = search.rows;
  const saleRow = (row: DaySaleRow, when: string, rowTestID: string) => (
    <AmountRow
      key={row.id}
      label={saleItemsLine(row)}
      named
      detail={`${row.saleNumber} · ${saleRowDetail(row, when)}`}
      detailWide
      flag={saleFlagLine(row, history.owed.get(row.id) ?? 0)}
      value={rowAmount(row)}
      signed={row.back !== undefined}
      tone={row.cancelled ? 'struck' : undefined}
      onPress={() => setOpened(row.id)}
      freshId={row.id}
      testID={rowTestID}
    />
  );

  useEffect(() => {
    onRegisterStep?.(
      opened === null
        ? null
        : {
            back: () => setShown(opened.over === null ? null : { ...opened, over: null }),
            listBeside: false,
          },
    );
  }, [opened, onRegisterStep]);

  if (opened !== null) {
    return (
      <SaleDetailStep
        chrome={chrome}
        saleId={opened.saleId}
        printer={receiptPrinter}
        documents={documentPrinter}
        now={now}
        over={opened.over}
        onOver={(over) => setShown((now) => overSale(now, opened.saleId, over))}
        onBack={() => setOpened(null)}
        onOpenCustomer={onOpenCustomer}
        onExchange={onExchange}
        onOpenSale={setOpened}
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
          actions={
            scan === undefined
              ? []
              : [
                  {
                    icon: 'scan',
                    label: tsales('sales.history.scan'),
                    onPress: () => {
                      void scan()
                        .then(async (code) => {
                          if (code === null || code.trim() === '') return;
                          if (!(await openNumber(code))) setText(code.trim());
                        })
                        // Nothing read: the search stays as it was.
                        .catch(() => undefined);
                    },
                    testID: `${testID}.scan`,
                  },
                ]
          }
          download={history.download(() => rows, search.on)}
          narrowed={text.trim() !== ''}
          testID={testID}
        />
      </View>
      {/* A search looks through every day, so the day's stepper gives way. */}
      {search.on ? (
        <View style={styles.allDaysRow}>
          <Text style={styles.allDays} testID={`${testID}.allDays`}>
            {rows.length === 0 || search.more
              ? tsales('sales.history.allDays')
              : tsales('sales.history.allDaysFound', { count: rows.length })}
          </Text>
        </View>
      ) : (
        <DayStepper
          label={history.dayLabel}
          previousLabel={tsales('sales.history.previousDay')}
          nextLabel={tsales('sales.history.nextDay')}
          onPrevious={history.previous}
          onNext={history.next}
          testID={testID}
        />
      )}
      {search.on || history.summary === null ? null : (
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
          rows.length === 0 ? (
            search.on ? (
              search.busy ? null : (
                <EmptyState
                  title={tsales('sales.history.noMatches')}
                  testID={`${testID}.noMatches`}
                />
              )
            ) : (
              <EmptyState title={history.emptyTitle} testID={`${testID}.empty`} />
            )
          ) : (
            // The slot under the search does not scroll: the day's rows scroll in what is left of
            // it, clipped above the tabs.
            <ScrollView
              style={styles.list}
              contentContainerStyle={styles.listContent}
              refreshControl={pullControl(pull)}
              testID={`${testID}.list`}
            >
              <Rows>
                {rows.map((row) =>
                  saleRow(
                    row,
                    search.on ? formatDayTime(rowTime(row), now()) : formatTime(rowTime(row)),
                    `${testID}.row.${row.id}`,
                  ),
                )}
              </Rows>
              {(search.on ? search.more : more) ? (
                <Text style={styles.muted} testID={`${testID}.more`}>
                  {search.on
                    ? tsales('sales.history.foundMore', { count: rows.length })
                    : tsales('sales.history.more')}
                </Text>
              ) : null}
            </ScrollView>
          )
        }
      </QueryView>
    </AppShell>
  );
}

export type SaleStep = 'cancel' | 'return' | 'exchange' | 'claim' | 'pay';

export interface OpenedSale {
  readonly saleId: string;
  readonly over: SaleStep | null;
}

interface SaleDetailProps {
  readonly chrome: ScreenChrome;
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly now: () => number;
  /** "Batalkan penjualan" or "Retur barang" open over the sale. */
  readonly over: SaleStep | null;
  readonly onOver: (step: SaleStep | null) => void;
  readonly onBack: () => void;
  /** Opens the buyer's page in Pelanggan; left out where that page is what opened the sale. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
  /** Takes the pieces brought back to Jual to pick what replaces them; absent where none is sold. */
  readonly onExchange?: ((start: ExchangeStart) => void) | undefined;
  /** Opens the other sale of an exchange. */
  readonly onOpenSale: (saleId: string) => void;
  readonly testID: string;
}

/** Opens or closes a step over a sale; one that ends after its sale was left changes nothing. */
export function overSale<T extends OpenedSale>(
  now: T | null,
  saleId: string,
  over: SaleStep | null,
): T | null {
  return now?.saleId === saleId ? { ...now, over } : now;
}

/**
 * One sale as it was rung up: its lines, its payments, and the receipt again. What is typed on it
 * (a reason, the pieces that came back) is that sale's alone, so each sale starts afresh.
 */
export function SaleDetailStep(props: SaleDetailProps): React.JSX.Element {
  return <SaleDetail key={props.saleId} {...props} />;
}

function SaleDetail({
  chrome,
  saleId,
  printer,
  documents,
  now,
  over,
  onOver,
  onBack,
  onOpenCustomer,
  onExchange,
  onOpenSale,
  testID,
}: SaleDetailProps): React.JSX.Element {
  const receipt = useSaleReceipt(saleId, printer, documents);
  const cancel = useSaleCancel(saleId);
  const paymentCancels = usePaymentCancelAsks(saleId);
  const giveBackGoods = useSaleReturn(saleId, now());
  const exchange = useSaleExchange(saleId, now());
  const claim = useWarrantyClaim(saleId, now());
  const [moreOpen, setMoreOpen] = useState(false);
  // A cancel or a return waiting for its answer: no other correction of this sale meanwhile.
  const asked = cancel.status === 'waiting' || giveBackGoods.status === 'waiting';
  const sale = receipt.sale;
  const change = sale === null ? 0 : receiptChange(sale);
  const canTake = takesPayments(useMoneyRuntime().hasPermission);
  // "Terima pembayaran" for what is still owed on its bon, the page's main step while it is.
  const takesBon =
    canTake && receipt.bonLeft > 0 && receipt.customerId !== null && cancel.cancelled === null;
  if (over === 'pay' && sale !== null) {
    return (
      <SaleBonPayStep
        printer={printer}
        chrome={chrome}
        customerId={receipt.customerId!}
        customerName={sale.customerName ?? ''}
        saleId={saleId}
        onBack={() => onOver(null)}
        testID={`${testID}.pay`}
      />
    );
  }
  if (over === 'cancel' && sale !== null && cancel.status !== 'cancelled') {
    return (
      <CancelSaleStep
        chrome={chrome}
        cancel={cancel}
        onBack={() => onOver(null)}
        testID={`${testID}.cancel`}
      />
    );
  }
  if (over === 'claim' && sale !== null && claim.available) {
    return (
      <ClaimStep
        chrome={chrome}
        claim={claim}
        onBack={() => onOver(null)}
        testID={`${testID}.claim`}
      />
    );
  }
  if (over === 'return' && sale !== null && giveBackGoods.status !== 'unavailable') {
    return (
      <ReturnSaleStep
        chrome={chrome}
        sale={giveBackGoods}
        onBack={() => onOver(null)}
        testID={`${testID}.return`}
      />
    );
  }
  if (over === 'exchange' && sale !== null && exchange.available && onExchange !== undefined) {
    return (
      <ExchangeStep
        chrome={chrome}
        exchange={exchange}
        onBack={() => onOver(null)}
        onNext={(start) => {
          onOver(null);
          onExchange(start);
        }}
        testID={`${testID}.exchange`}
      />
    );
  }
  const giveBack = cancel.giveBack;
  const after = sale === null ? null : saleAfterReturns(giveBackGoods.done, cancel);
  const cashBack = giveBack !== null && giveBack.cashTotal > 0;
  const dueText =
    receipt.bonDueAt === null
      ? undefined
      : tsales(receipt.bonDueAt < now() ? 'sales.customerList.overdue' : 'sales.customerList.due', {
          date: formatDayInText(receipt.bonDueAt),
        });
  const next = cashBack
    ? {
        label: tsales('sales.cancel.giveBack', { amount: formatMoney(giveBack.cashTotal) }),
        onPress: cancel.giveCashBack,
      }
    : takesBon
      ? { label: tsales('sales.customerList.pay'), onPress: () => onOver('pay') }
      : null;
  // What may be taken back from the sale, the likeliest first. While a cancel or a return is asked,
  // nothing else is: the answer comes first, so two approvals never pay out or move the same pieces
  // twice.
  const corrections: readonly SaleMove[] =
    sale === null || asked
      ? []
      : [
          ...(giveBackGoods.status === 'unavailable'
            ? []
            : [
                {
                  key: 'return' as const,
                  label: tsales('sales.return.action'),
                  detail: tsales('sales.return.what'),
                },
              ]),
          ...(exchange.available && onExchange !== undefined
            ? [
                {
                  key: 'exchange' as const,
                  label: tsales('sales.exchange.action'),
                  detail: tsales('sales.exchange.what'),
                },
              ]
            : []),
          ...(claim.available
            ? [
                {
                  key: 'claim' as const,
                  label: tsales('sales.claim.action'),
                  detail: tsales('sales.claim.what'),
                },
              ]
            : []),
          ...(cancel.status === 'unavailable' || cancel.status === 'cancelled'
            ? []
            : [{ key: 'cancel' as const, label: tsales('sales.cancel.action'), danger: true }]),
        ].map((move) => ({ ...move, onPress: () => onOver(move.key) }));
  // With nothing left to pay or give back, the likeliest correction stands in the bar itself.
  const leading = next === null ? corrections[0] : undefined;
  const others = leading === undefined ? corrections : corrections.slice(1);
  return (
    <FlowScreen
      chrome={chrome}
      // The number alone: a long title would split it at a large font.
      title={sale === null ? tsales('sales.history.title') : sale.saleNumber}
      dirty={false}
      onBack={onBack}
      bottomAction={
        next === null && leading === undefined ? undefined : (
          <BottomActions
            primary={
              next !== null ? (
                <Button
                  label={next.label}
                  onPress={next.onPress}
                  busy={cancel.runner.busy}
                  disabled={cancel.runner.busy}
                  testID={`${testID}.primary`}
                />
              ) : leading === undefined ? undefined : (
                <Button
                  label={leading.label}
                  variant="secondary"
                  onPress={leading.onPress}
                  testID={`${testID}.${leading.key}Open`}
                />
              )
            }
            more={
              others.length === 0 ? undefined : (
                <Button
                  label={t('core.action.more')}
                  variant="secondary"
                  onPress={() => setMoreOpen(true)}
                  disabled={cancel.runner.busy}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      busy={cancel.runner.busy}
      errorCode={
        cancel.runner.errorCode ??
        cancel.withdraw.runner.errorCode ??
        giveBackGoods.withdraw.runner.errorCode ??
        paymentCancels.withdraw.runner.errorCode
      }
      onClearError={() => {
        cancel.runner.clearError();
        cancel.withdraw.runner.clearError();
        giveBackGoods.withdraw.runner.clearError();
        paymentCancels.withdraw.runner.clearError();
      }}
      overlay={
        moreOpen && others.length > 0 ? (
          <MoreSheet
            title={t('core.action.more')}
            moves={others}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : cancel.withdraw.confirming !== null ? (
          <WithdrawConfirm withdraw={cancel.withdraw} testID={`${testID}.cancelWithdrawConfirm`} />
        ) : paymentCancels.withdraw.confirming !== null ? (
          <WithdrawConfirm
            withdraw={paymentCancels.withdraw}
            testID={`${testID}.paymentCancelWithdrawConfirm`}
          />
        ) : (
          <WithdrawConfirm
            withdraw={giveBackGoods.withdraw}
            testID={`${testID}.returnWithdrawConfirm`}
          />
        )
      }
      testID={testID}
    >
      {sale === null ? null : (
        <>
          <Text style={styles.leadTotal} testID={`${testID}.lead`}>
            {formatMoney(sale.total)}
          </Text>
          {cancel.cancelled !== null || after !== null || !receipt.settled ? null : (
            <Text style={styles.leadSettled} testID={`${testID}.settled`}>
              {tsales('sales.history.detail.settled')}
            </Text>
          )}
          {cancel.cancelled !== null || receipt.bonLeft <= 0 ? null : (
            <Text style={styles.leadOwed} testID={`${testID}.unpaid`}>
              {[
                tsales('sales.history.detail.unpaid', { amount: formatMoney(receipt.bonLeft) }),
                dueText,
              ]
                .filter((line) => line !== undefined)
                .join('\n')}
            </Text>
          )}
          {cancel.cancelled !== null || giveBackGoods.done.length === 0 ? null : (
            <Text style={styles.leadOwed} testID={`${testID}.returned`}>
              {returnedLine(giveBackGoods.done)}
            </Text>
          )}
          {receipt.customerId === null || onOpenCustomer === undefined ? (
            <Text style={styles.facts} testID={`${testID}.facts`}>
              {[
                formatDayTime(sale.soldAt, now()),
                ...saleWhoLines(sale),
                ...servedLines(receipt.served),
              ].join('\n')}
            </Text>
          ) : (
            <>
              <Text style={styles.facts} testID={`${testID}.facts`}>
                {[
                  formatDayTime(sale.soldAt, now()),
                  ...saleWhoLines({ ...sale, customerName: null }),
                  ...servedLines(receipt.served),
                ].join('\n')}
              </Text>
              {/* The buyer on a line of their own, opening their page in Pelanggan. */}
              <View style={styles.customer}>
                <Fact
                  label={tsales('sales.receipt.customer')}
                  value={sale.customerName ?? ''}
                  opens={{
                    label: tsales('sales.history.detail.customer'),
                    onPress: () => onOpenCustomer(receipt.customerId!),
                    testID: `${testID}.customer`,
                  }}
                  wide
                  testID={`${testID}.buyer`}
                />
              </View>
            </>
          )}
          {exchange.from === null ? null : (
            <View style={styles.customer}>
              <Fact
                label={tsales('sales.exchange.fromLabel')}
                value={exchange.from.saleNumber}
                opens={{
                  label: `${tsales('sales.history.detail.open')} ${exchange.from.saleNumber}`,
                  onPress: () => onOpenSale(exchange.from!.saleId),
                  testID: `${testID}.exchangedFromOpen`,
                }}
                wide
                testID={`${testID}.exchangedFrom`}
              />
            </View>
          )}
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
              <ReturnStatus sale={giveBackGoods} testID={`${testID}.returnStatus`} />
            </>
          ) : null}
          {paymentCancels.waiting.map((ask, index) => (
            <AskWaiting
              key={ask.id}
              message={ask.message}
              onWithdraw={ask.onWithdraw}
              testID={`${testID}.paymentCancel.${String(index)}`}
            />
          ))}
          <Section title={tsales('sales.history.detail.items')} testID={`${testID}.items`}>
            <Rows>
              {sale.lines.map((line, index) => (
                <AmountRow
                  key={index}
                  label={line.name}
                  named
                  detail={tsales('sales.receipt.lineDetail', {
                    qty: line.qty,
                    price: formatMoney(line.unitPrice),
                  })}
                  value={line.qty * line.unitPrice}
                  testID={`${testID}.line.${String(index)}`}
                />
              ))}
              {sale.discount === 0 && sale.rounding === 0 && sale.pakets.length === 0 ? null : (
                <AmountRow
                  label={tsales('sales.receipt.subtotal')}
                  value={sale.total + paketsSaving(sale.pakets) + sale.discount - sale.rounding}
                  testID={`${testID}.subtotal`}
                />
              )}
              {sale.pakets.map((paket, at) => (
                <AmountRow
                  key={String(at)}
                  label={paketLabel(paket)}
                  value={-paket.saving * paket.count}
                  signed
                  testID={`${testID}.paket.${String(at)}`}
                />
              ))}
              {sale.discount === 0 ? null : (
                <AmountRow
                  label={tsales('sales.receipt.discount')}
                  detail={sale.discountReason ?? undefined}
                  value={-sale.discount}
                  signed
                  testID={`${testID}.discount`}
                />
              )}
              {sale.rounding === 0 ? null : (
                <AmountRow
                  label={tsales('sales.receipt.rounding')}
                  value={sale.rounding}
                  signed
                  testID={`${testID}.rounding`}
                />
              )}
              <AmountRow
                label={tsales('sales.receipt.total')}
                value={sale.total}
                strong
                testID={`${testID}.total`}
              />
              {after === null ? null : (
                <>
                  <AmountRow
                    label={after.label}
                    value={-after.returned}
                    signed
                    testID={`${testID}.returned`}
                  />
                  <AmountRow
                    label={tsales('sales.history.afterReturns')}
                    value={after.left}
                    strong
                    testID={`${testID}.afterReturns`}
                  />
                </>
              )}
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
                  detail={receipt.leftLabel === null ? dueText : undefined}
                  value={sale.bon}
                  testID={`${testID}.bon`}
                />
              ) : null}
              {receipt.reducedAmount > 0 ? (
                <AmountRow
                  label={tsales('sales.receipt.reduced')}
                  value={-receipt.reducedAmount}
                  signed
                  testID={`${testID}.reduced`}
                />
              ) : null}
              {receipt.bonPaid.map((payment, index) => (
                <AmountRow
                  key={index}
                  label={tsales('sales.history.detail.bonPaid', {
                    date: formatDayInText(payment.at),
                    method: payment.method,
                  })}
                  value={payment.amount}
                  testID={`${testID}.bonPaid.${String(index)}`}
                />
              ))}
              {receipt.leftLabel !== null ? (
                <AmountRow
                  label={receipt.leftLabel}
                  detail={dueText}
                  value={receipt.bonLeft}
                  strong
                  testID={`${testID}.bonLeft`}
                />
              ) : null}
              {receipt.refunds.map((refund, index) => (
                <AmountRow
                  key={`refund-${String(index)}`}
                  label={
                    refund.moved
                      ? tsales('sales.exchange.moved')
                      : tsales('sales.history.detail.refunded', {
                          date: formatDayInText(refund.at),
                          method: refund.method,
                        })
                  }
                  value={-refund.amount}
                  signed
                  testID={`${testID}.refund.${String(index)}`}
                />
              ))}
              {after === null || after.toGiveBack === 0 ? null : (
                <AmountRow
                  label={tsales('sales.history.detail.toGiveBack')}
                  value={after.toGiveBack}
                  strong
                  testID={`${testID}.toGiveBack`}
                />
              )}
            </Rows>
          </Section>
          <ReceiptActions receipt={receipt} testID={testID} />
          <SaleReturns returns={giveBackGoods.done} onOpenSale={onOpenSale} testID={testID} />
          <SaleClaims claims={claim.done} testID={testID} />
        </>
      )}
    </FlowScreen>
  );
}

/** A correction of the sale: its key is also the step it opens. */
type SaleMove = MoreMove & { readonly key: Exclude<SaleStep, 'pay'> };

/** "Terima pembayaran" for what one sale still owes on bon, through the screen's own Kas. */
function SaleBonPayStep({
  chrome,
  customerId,
  customerName,
  saleId,
  printer,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly customerName: string;
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const owed = useCustomerBonOwed(customerId, customerName);
  return (
    <CustomerPayStep
      chrome={chrome}
      owed={
        owed.status === 'ready'
          ? { status: 'ready', data: owed.data.filter((row) => row.documentId === saleId) }
          : owed
      }
      money={null}
      customerId={customerId}
      printer={printer}
      onDone={onBack}
      testID={testID}
    />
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
  // Another's ask is this person's to answer first: nothing to press here meanwhile.
  const held = waiting || cancel.status === 'answerFirst';
  const empty = cancel.reason.trim() === '';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.cancel.title')}
      dirty={cancel.dirty}
      onBack={() => {
        cancel.clear();
        onBack();
      }}
      // The step is the confirm: one red press, as with a servisan's cancel. While an owner or
      // Manajer is asked, nothing more is pressed here.
      primaryLabel={
        held ? undefined : own ? tsales('sales.cancel.action') : tsales('sales.cancel.ask')
      }
      primaryVariant={own ? 'destructive' : 'primary'}
      onPrimary={held ? undefined : () => cancel.run(onBack)}
      primaryDisabled={empty}
      primaryHint={tsales('sales.cancel.reasonHint')}
      busy={cancel.runner.busy || cancel.withdraw.runner.busy}
      errorCode={cancel.runner.errorCode ?? cancel.withdraw.runner.errorCode}
      onClearError={() => {
        cancel.runner.clearError();
        cancel.withdraw.runner.clearError();
      }}
      overlay={<WithdrawConfirm withdraw={cancel.withdraw} testID={`${testID}.withdrawConfirm`} />}
      testID={testID}
    >
      <CancelStatus cancel={cancel} testID={`${testID}.status`} />
      {cancel.what === null ? null : (
        <Text style={styles.cancelWhat} testID={`${testID}.what`}>
          {cancel.what}
        </Text>
      )}
      <Text style={styles.facts}>{cancel.hint}</Text>
      <BackByList lines={cancel.backBy} amounts testID={`${testID}.backBy`} />
      <View style={styles.reason}>
        <TextInput
          label={tsales('sales.cancel.reason')}
          value={cancel.reason}
          onChangeText={cancel.setReason}
          readOnly={waiting}
          multiline
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

/**
 * "Retur barang": how many of each item came back and whether it is damaged, why, and what goes
 * back to the customer; taken at once (an owner, or a Manajer within their limit and the return
 * days) or asked of one of them.
 */
function ReturnSaleStep({
  chrome,
  sale,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: SaleReturn;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const waiting = sale.status === 'waiting';
  // Another's ask is this person's to answer first: the pieces can be picked, not asked for.
  const held = waiting || sale.status === 'answerFirst';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.return.title')}
      dirty={sale.dirty}
      onBack={() => {
        sale.clear();
        onBack();
      }}
      primaryLabel={held ? undefined : returnActionLabel(sale)}
      onPrimary={held ? undefined : () => sale.run(onBack)}
      primaryDisabled={!sale.ready}
      // Names only what is still missing: with a reason written, the pieces.
      primaryHint={returnHint(sale)}
      busy={sale.runner.busy || sale.withdraw.runner.busy}
      errorCode={sale.runner.errorCode ?? sale.withdraw.runner.errorCode}
      onClearError={() => {
        sale.runner.clearError();
        sale.withdraw.runner.clearError();
      }}
      overlay={
        sale.confirming === null ? (
          <WithdrawConfirm withdraw={sale.withdraw} testID={`${testID}.withdrawConfirm`} />
        ) : (
          <ConfirmSheet
            title={sale.confirming.title}
            message={sale.confirming.message}
            confirmLabel={sale.confirming.confirmLabel}
            tone="primary"
            onConfirm={sale.confirm}
            cancelLabel={tsales('sales.return.keep')}
            onCancel={sale.keep}
            testID={`${testID}.confirm`}
          />
        )
      }
      testID={testID}
    >
      <ReturnStatus sale={sale} testID={`${testID}.status`} />
      {sale.late ? (
        <View style={styles.banner}>
          <Banner
            variant="warning"
            message={tsales('sales.return.late')}
            testID={`${testID}.late`}
          />
        </View>
      ) : null}
      <View style={styles.returnLines}>
        <AskedPart asked={!held && !sale.ready && !returnNeedsReason(sale)}>
          <Rows>
            {/* While the ask waits, only what it asked for, as words: nothing here can change. */}
            {waiting
              ? sale.lines
                  .filter((line) => line.qty > 0)
                  .map((line) => (
                    <Text
                      key={line.itemId}
                      style={styles.askedLine}
                      testID={`${testID}.line.${line.itemId}`}
                    >
                      {pickedLine(line)}
                    </Text>
                  ))
              : null}
            {waiting ? null : <PieceRows form={sale} testID={testID} />}
          </Rows>
        </AskedPart>
      </View>
      <View style={styles.reason}>
        {waiting ? (
          <Fact
            label={tsales('sales.return.reason')}
            value={sale.reason}
            wide
            testID={`${testID}.reason`}
          />
        ) : (
          <AskedPart asked={!held && returnNeedsReason(sale)}>
            <TextInput
              label={tsales('sales.return.reason')}
              value={sale.reason}
              onChangeText={sale.setReason}
              multiline
              testID={`${testID}.reason`}
            />
          </AskedPart>
        )}
      </View>
      <View style={styles.returnTotal}>
        <PieceTotals form={sale} testID={testID} />
        {/* How what goes back goes: each way the sale was paid. */}
        <BackByList lines={sale.backBy} testID={`${testID}.backBy`} />
      </View>
    </FlowScreen>
  );
}

/** The sale's items, each with how many came back, whether damaged, and why. */
function PieceRows({
  form,
  testID,
}: {
  readonly form: PiecesForm;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      {form.lines.map((line) => (
        <View key={line.itemId} style={styles.returnLine} testID={`${testID}.line.${line.itemId}`}>
          <Text style={styles.returnName}>{line.name}</Text>
          <QuantityStepper
            label={line.name}
            labelShown={false}
            value={line.qty}
            onChange={(qty) => form.setQty(line.itemId, qty)}
            min={0}
            max={line.left}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            caption={
              line.returnedBefore > 0
                ? `${tsales('sales.return.sold', { count: line.sold })} · ${tsales(
                    'sales.return.returnedBefore',
                    { count: line.returnedBefore },
                  )}`
                : tsales('sales.return.sold', { count: line.sold })
            }
            testID={`${testID}.line.${line.itemId}.qty`}
          />
          {line.qty > 0 && !line.service ? (
            <SwitchRow
              label={tsales('sales.return.damaged')}
              caption={tsales(
                line.damaged ? 'sales.return.damagedHint' : 'sales.return.undamagedHint',
              )}
              value={line.damaged}
              onValueChange={(damaged) => form.setDamaged(line.itemId, damaged)}
              testID={`${testID}.line.${line.itemId}.damaged`}
            />
          ) : null}
          {line.qty > 0 && line.damaged ? (
            <View style={styles.cause}>
              <RusakCausePicker
                value={line.cause}
                onChange={(cause) => form.setCause(line.itemId, cause)}
                testID={`${testID}.line.${line.itemId}.cause`}
              />
            </View>
          ) : null}
        </View>
      ))}
    </>
  );
}

/** What the pieces picked add up to; the last figure is what the counter acts on. */
function PieceTotals({
  form,
  testID,
}: {
  readonly form: PiecesForm;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      {form.paketNote === null ? null : (
        <Text style={styles.paketNote} testID={`${testID}.paketBroken`}>
          {form.paketNote}
        </Text>
      )}
      {/* The last line is what the counter acts on; any lines above it explain it. */}
      {form.totals.map((total, index) => (
        <View key={total.key} style={styles.returnTotalRow}>
          <Text
            style={
              index === form.totals.length - 1 ? styles.returnTotalLabel : styles.returnPartLabel
            }
          >
            {total.label}
          </Text>
          <Text
            style={
              index === form.totals.length - 1 ? styles.returnTotalAmount : styles.returnPartAmount
            }
            testID={`${testID}.${total.key}`}
          >
            {formatMoney(total.amount)}
          </Text>
        </View>
      ))}
    </>
  );
}

/**
 * "Tukar barang": the pieces brought back and why, then Jual opens to pick what replaces them. No
 * approval: no money leaves the drawer.
 */
function ExchangeStep({
  chrome,
  exchange,
  onBack,
  onNext,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly exchange: SaleExchange;
  readonly onBack: () => void;
  readonly onNext: (start: ExchangeStart) => void;
  readonly testID: string;
}): React.JSX.Element {
  const { start } = exchange;
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.exchange.title')}
      dirty={exchange.dirty}
      onBack={() => {
        exchange.clear();
        onBack();
      }}
      primaryLabel={tsales('sales.exchange.next')}
      onPrimary={() => {
        if (start !== null) onNext(start);
      }}
      primaryDisabled={start === null}
      primaryHint={start === null ? exchangeHint(exchange) : undefined}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Text style={styles.facts}>{tsales('sales.exchange.hint')}</Text>
      <View style={styles.returnLines}>
        <Rows>
          <PieceRows form={exchange} testID={testID} />
        </Rows>
      </View>
      <View style={styles.reason}>
        <TextInput
          label={tsales('sales.return.reason')}
          value={exchange.reason}
          onChangeText={exchange.setReason}
          multiline
          testID={`${testID}.reason`}
        />
      </View>
      <View style={styles.returnTotal}>
        <PieceTotals form={exchange} testID={testID} />
      </View>
    </FlowScreen>
  );
}

/** The returns already taken off a sale: who, when, why, which pieces and how much. */
function SaleReturns({
  returns,
  onOpenSale,
  testID,
}: {
  readonly returns: readonly SaleReturnRow[];
  readonly onOpenSale: (saleId: string) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (returns.length === 0) return null;
  return (
    <Section title={returnsTitle(returns)} testID={`${testID}.returns`}>
      <Rows>
        {returns.map((row, index) => (
          <AmountRow
            key={row.id}
            label={returnByLine(row)}
            named
            detail={[
              formatDayTime(row.at),
              row.reason,
              ...row.lines.map((line) =>
                tsales(line.damaged ? 'sales.return.lineDamaged' : 'sales.return.line', {
                  qty: line.qty,
                  name: line.name,
                }),
              ),
            ].join('\n')}
            value={-row.amount}
            signed
            testID={`${testID}.return.${String(index)}`}
          />
        ))}
      </Rows>
      {/* An exchange opens the sale of the goods taken instead. */}
      {returns.map(({ id, exchange }) =>
        exchange === null ? null : (
          <View key={id} style={styles.link}>
            <TextButton
              label={tsales('sales.exchange.to', { number: keepCodeWhole(exchange.saleNumber) })}
              onPress={() => onOpenSale(exchange.saleId)}
              edge="start"
              testID={`${testID}.exchangeTo`}
            />
          </View>
        ),
      )}
    </Section>
  );
}

/**
 * "Klaim garansi": the faulty item, how many and what is wrong; the same item is swapped at once
 * and the faulty piece goes to Rusak.
 */
function ClaimStep({
  chrome,
  claim,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly claim: WarrantyClaim;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const chosen = claim.lines.find((line) => line.itemId === claim.itemId) ?? null;
  const asks = claim.ready ? null : claimAsks(claim);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.claim.title')}
      dirty={claim.dirty}
      onBack={() => {
        claim.clear();
        onBack();
      }}
      primaryLabel={tsales('sales.claim.primary')}
      onPrimary={() => claim.run(onBack)}
      primaryDisabled={!claim.ready}
      primaryHint={claimHint(claim)}
      busy={claim.runner.busy}
      errorCode={claim.runner.errorCode}
      onClearError={claim.runner.clearError}
      testID={testID}
    >
      <Text style={styles.facts}>{tsales('sales.claim.hint')}</Text>
      <View style={[styles.returnLines, styles.bleed]}>
        <AskedPart asked={asks === 'item'}>
          <Rows>
            {claim.lines.map((line) => (
              <ListRow
                key={line.itemId}
                primaryText={line.name}
                item
                secondaryText={claimTerm(line)}
                selected={line.itemId === claim.itemId}
                onPress={line.open ? () => claim.pick(line.itemId) : undefined}
                testID={`${testID}.line.${line.itemId}`}
              />
            ))}
          </Rows>
        </AskedPart>
      </View>
      {chosen !== null && chosen.held > 1 ? (
        <View style={styles.reason}>
          <QuantityStepper
            label={tsales('sales.claim.qty')}
            value={claim.qty}
            onChange={claim.setQty}
            min={1}
            max={chosen.held}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            caption={tsales('sales.claim.held', { count: chosen.held })}
            testID={`${testID}.qty`}
          />
        </View>
      ) : null}
      {chosen === null ? null : (
        <View style={styles.reason}>
          <AskedPart asked={asks === 'cause'}>
            <RusakCausePicker
              value={claim.cause}
              onChange={claim.setCause}
              testID={`${testID}.cause`}
            />
          </AskedPart>
        </View>
      )}
      <View style={styles.reason}>
        <AskedPart asked={asks === 'reason'}>
          <TextInput
            label={tsales('sales.claim.reason')}
            value={claim.reason}
            onChangeText={claim.setReason}
            multiline
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
    </FlowScreen>
  );
}

/** The warranty swaps made on a sale: who, when, what was wrong and which pieces. */
function SaleClaims({
  claims,
  testID,
}: {
  readonly claims: readonly SaleClaimRow[];
  readonly testID: string;
}): React.JSX.Element | null {
  if (claims.length === 0) return null;
  return (
    <Section title={tsales('sales.claim.section')} testID={`${testID}.claims`}>
      <View style={styles.bleed}>
        <Rows>
          {claims.map((row) => (
            <ListRow
              key={row.id}
              primaryText={tsales('sales.claim.line', { qty: row.qty, name: row.name })}
              item
              secondaryText={[
                [
                  row.byName === null
                    ? tsales('sales.claim.byLineUnknown')
                    : tsales('sales.claim.byLine', { name: row.byName }),
                  formatDayTime(row.at),
                ].join(' · '),
                tsales('sales.claim.reasonLine', { reason: row.reason }),
              ].join('\n')}
              testID={`${testID}.claim.${row.id}`}
            />
          ))}
        </Rows>
      </View>
    </Section>
  );
}

/** The confirm before taking a waiting ask back, over the sale or the step that asked. */
function WithdrawConfirm({
  withdraw,
  testID,
}: {
  readonly withdraw: SaleReturn['withdraw'];
  readonly testID: string;
}): React.JSX.Element | null {
  if (withdraw.confirming === null) return null;
  return (
    <ConfirmSheet
      title={withdraw.copy.title}
      message={withdraw.copy.message}
      confirmLabel={withdraw.copy.confirm}
      onConfirm={withdraw.confirm}
      cancelLabel={t('core.action.back')}
      onCancel={withdraw.cancel}
      testID={testID}
    />
  );
}

/** An ask waiting for its answer, as a banner; its asker takes it back from under the words. */
function AskWaiting({
  message,
  onWithdraw,
  testID,
}: {
  readonly message: string;
  readonly onWithdraw: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.banner}>
      <Banner
        // Waiting on someone, as a kasbon asked for reads: amber, with a clock.
        variant="warning"
        icon="clock"
        message={message}
        footer={
          onWithdraw === undefined ? undefined : (
            <TextButton
              label={ta('approvals.action.withdraw')}
              tone="danger"
              edge="start"
              onPress={onWithdraw}
              testID={`${testID}.withdraw`}
            />
          )
        }
        testID={testID}
      />
    </View>
  );
}

/** An ask still waiting, or turned down, as a banner over the step or the sale. */
function AskStatus({
  status,
  note,
  copy,
  testID,
  onWithdraw,
}: {
  readonly status: string;
  readonly note: string | null;
  readonly copy: {
    readonly waiting: string;
    readonly answerFirst: string;
    readonly rejected: (note: string) => string;
    readonly rejectedNoNote: string;
  };
  /** Takes back this person's waiting ask, under the words. */
  readonly onWithdraw?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  if (status === 'waiting') {
    return <AskWaiting message={copy.waiting} onWithdraw={onWithdraw} testID={testID} />;
  }
  if (status === 'answerFirst') {
    return (
      <View style={styles.banner}>
        <Banner variant="warning" icon="clock" message={copy.answerFirst} testID={testID} />
      </View>
    );
  }
  if (status !== 'rejected') return null;
  return (
    <View style={styles.banner}>
      <Banner
        variant="warning"
        message={note === null ? copy.rejectedNoNote : copy.rejected(note)}
        testID={testID}
      />
    </View>
  );
}

function CancelStatus({
  cancel,
  testID,
}: {
  readonly cancel: SaleCancel;
  readonly testID: string;
}): React.JSX.Element | null {
  return (
    <AskStatus
      status={cancel.status}
      note={cancel.note}
      copy={{
        waiting: tsales('sales.cancel.waiting'),
        answerFirst: tsales('sales.cancel.answerFirst'),
        rejected: (note) => tsales('sales.cancel.rejected', { note }),
        rejectedNoNote: tsales('sales.cancel.rejectedNoNote'),
      }}
      onWithdraw={cancel.askWithdraw}
      testID={testID}
    />
  );
}

function ReturnStatus({
  sale,
  testID,
}: {
  readonly sale: SaleReturn;
  readonly testID: string;
}): React.JSX.Element | null {
  return (
    <AskStatus
      status={sale.status}
      note={sale.note}
      copy={{
        waiting: tsales('sales.return.waiting'),
        answerFirst: tsales('sales.return.answerFirst'),
        rejected: (note) => tsales('sales.return.rejected', { note }),
        rejectedNoNote: tsales('sales.return.rejectedNoNote'),
      }}
      onWithdraw={sale.askWithdraw}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
  facts: { ...type.bodySm, color: color.textMuted },
  customer: { marginTop: space.md },
  leadTotal: { ...type.title, color: color.text, ...numeric },
  leadOwed: { ...type.bodySm, color: color.warning, fontWeight: '600', marginBottom: space.xs },
  leadSettled: { ...type.bodySm, color: color.success, fontWeight: '600', marginBottom: space.xs },
  cancelWhat: { ...type.bodyBold, color: color.text, marginBottom: space.sm },
  warning: { color: color.warning, fontWeight: '600' },
  reason: { marginTop: space.md, marginBottom: space.sm },
  cause: { marginTop: space.sm, marginBottom: space.md },
  banner: { marginTop: space.sm, marginBottom: space.md },
  link: { alignItems: 'flex-start' },
  returnLines: { marginTop: space.md },
  askedLine: { ...type.body, color: color.text, paddingVertical: space.sm },
  // Rows run edge to edge, their text in line with the screen's.
  bleed: { marginHorizontal: -space.lg },
  // A scroller clips what reaches past it: widened through the gutter and padded back, as List does.
  list: { flex: 1, marginHorizontal: -space.lg },
  listContent: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  returnLine: { paddingVertical: space.sm, gap: space.sm },
  returnName: { ...type.bodySm, fontWeight: '600', color: color.text },
  returnTotal: {
    marginTop: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    paddingVertical: space.md,
    gap: space.xs,
  },
  // At a large font an amount that no longer fits beside its label moves under it, to the right.
  backBy: { marginTop: space.sm, gap: space.xs },
  backByCaption: { ...type.bodySm, color: color.textMuted },
  returnTotalRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  returnTotalLabel: { ...type.body, color: color.text, fontWeight: '600' },
  returnPartLabel: { ...type.body, color: color.textMuted },
  paketNote: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  // The one amount of a cancel: it leads, as a sum does.
  backLabel: { ...type.bodyBold, color: color.text },
  backAmount: { ...type.heading, color: color.text, ...numeric, marginLeft: 'auto' },
  returnPartAmount: { ...type.body, color: color.textMuted, marginLeft: 'auto' },
  returnTotalAmount: { ...type.body, color: color.text, fontWeight: '600', marginLeft: 'auto' },
  cancelled: {
    marginTop: space.md,
    padding: space.md,
    gap: space.xs,
    borderRadius: 8,
    backgroundColor: color.dangerBg,
  },
  cancelledTitle: { ...type.body, color: color.onDangerBg, fontWeight: '600' },
  cancelledReason: { ...type.bodySm, color: color.onDangerBg },
  // As tall as the day's stepper it stands in for, so the list keeps its place.
  allDaysRow: { minHeight: size.control, justifyContent: 'center' },
  allDays: { ...type.body, fontWeight: '600', color: color.text },
  summary: { ...type.bodySm, color: color.textMuted, textAlign: 'center', marginBottom: space.sm },
});

/** How money taken off a sale goes back, by way, as a return or a cancel says it beforehand. */
function BackByList({
  lines,
  amounts = false,
  testID,
}: {
  readonly lines: readonly ReturnBackLine[];
  /** No sum stands above it: each amount is said, even of a single way, and leads. */
  readonly amounts?: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  if (lines.length === 0) return null;
  // One way back needs no amount: it is the whole sum just above.
  const [only] = lines;
  if (!amounts && lines.length === 1 && only !== undefined) {
    return (
      // Right under the sum (the block's own small gap), as that sum's caption.
      <View testID={testID}>
        <Text style={styles.backByCaption} testID={`${testID}.${only.key}`}>
          {tsales('sales.return.backByOne', { method: only.label })}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.backBy} testID={testID}>
      <Text style={styles.backByCaption}>{tsales('sales.return.backBy')}</Text>
      {lines.map((line) => (
        <View key={line.key} style={styles.returnTotalRow}>
          <Text style={amounts ? styles.backLabel : styles.returnPartLabel}>{line.label}</Text>
          <Text
            style={amounts ? styles.backAmount : styles.returnPartAmount}
            testID={`${testID}.${line.key}`}
          >
            {formatMoney(line.amount)}
          </Text>
        </View>
      ))}
    </View>
  );
}
