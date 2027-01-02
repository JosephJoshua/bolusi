/**
 * Pesanan on the phone: the store's quotes, those still waiting first, searched by number, buyer
 * or amount. A quote opens to its lines and its last day, prints or goes to the buyer by WhatsApp,
 * is taken into Jual to be sold, or is withdrawn with a reason. The rules live in `useQuotes` and
 * `useQuoteView`.
 */
import { formatDayInText, formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  BottomActions,
  Button,
  color,
  EmptyState,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextInput,
  type,
  pullControl,
  usePullRefresh,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { DocumentPrinter, PlaceStep, ReceiptPrinter } from '../../screen-kit/index.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import {
  FlowScreen,
  MoreSheet,
  QueryView,
  Section,
  type MoreMove,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import type { DownPaymentFor } from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import { paketLabel } from '../paket-copy.js';
import { paketsSaving } from '../paket.js';
import {
  QUOTE_FILTERS,
  quoteFilterLabel,
  quoteBuyerLines,
  quoteCancelLabel,
  quoteCancelWhat,
  quoteRowDetail,
  quoteRowFlag,
  quoteShipping,
  quoteShort,
  quoteShortItems,
  quoteStatusLabel,
  quoteWrittenLine,
  useQuotes,
  useQuoteView,
  type QuoteView,
} from '../quote-list.js';
import { quoteLeft, type QuoteDetail } from '../quotes.js';
import { DepositTakeStep } from './CustomerDeposit.js';
import { QuoteActions } from './QuoteActions.js';
import { ITEM_RECORD_KIND } from '../../inventory/everywhere.js';
import { CUSTOMER_RECORD_KIND } from '../../repair/everywhere.js';
import { useRecordPress } from '../../screen-kit/record-links.js';
import { RecordName } from '../../screen-kit/screens/record-name.js';
import { SALES_DOCUMENT_KIND } from '../constants.js';

export interface QuotesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for the quote on paper; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Published while a quote is open, so hardware back closes it; null on the list. */
  readonly onRegisterStep?: ((step: PlaceStep | null) => void) | undefined;
  /** "Jadikan penjualan": the quote taken into Jual. Absent where this person does not sell. */
  readonly onSell?: ((quote: QuoteDetail) => void) | undefined;
  /** A quote to open, once per nonce (a tapped notification of a link order). */
  readonly open?: { readonly nonce: number; readonly quoteId: string } | null | undefined;
  readonly testID?: string | undefined;
}

export function QuotesSurface({
  chrome,
  place,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  onRegisterStep,
  onSell,
  open = null,
  testID = 'sales.quotes',
}: QuotesSurfaceProps): React.JSX.Element {
  const pull = usePullRefresh();
  const quotes = useQuotes(now);
  const [opened, setOpened] = useState<string | null>(null);
  /** Over the open quote: withdrawing it, or taking a DP on it. */
  const [step, setStep] = useState<QuoteStepOpen | null>(null);
  const [openNonce, setOpenNonce] = useState<number | null>(null);
  if (open !== null && open.nonce !== openNonce) {
    setOpenNonce(open.nonce);
    setStep(null);
    setOpened(open.quoteId);
  }

  useEffect(() => {
    onRegisterStep?.(
      opened === null
        ? null
        : {
            back: () => (step !== null ? setStep(null) : setOpened(null)),
            listBeside: false,
          },
    );
    // Asked again for the quote already open, its step is told anew: back goes to the newer asker.
  }, [opened, openNonce, step, onRegisterStep]);

  if (opened !== null) {
    return (
      <QuoteDetailStep
        chrome={chrome}
        quoteId={opened}
        now={now}
        printer={receiptPrinter}
        documents={documentPrinter}
        step={step}
        onStep={setStep}
        onBack={() => {
          setOpened(null);
          quotes.retry();
        }}
        onSell={
          onSell === undefined
            ? undefined
            : (quote) => {
                setOpened(null);
                onSell(quote);
              }
        }
        testID={`${testID}.quote`}
      />
    );
  }
  const searching = quotes.search.trim() !== '';
  return (
    <AppShell title={place.title} syncChip={chrome.syncChip} avatar={chrome.avatar} testID={testID}>
      {place.sections}
      <View style={styles.tools}>
        <ListSearchBar
          value={quotes.search}
          onChangeText={quotes.setSearch}
          placeholder={tsales('sales.quotes.search')}
          clearLabel={t('core.action.clearSearch')}
          actions={[]}
          download={null}
          narrowed={searching || quotes.filter !== 'active'}
          testID={testID}
        />
        <SegmentedControl
          size="compact"
          layout="scroll"
          options={QUOTE_FILTERS.map((value) => ({
            value,
            label: quoteFilterLabel(value),
            count: quotes.counts[value],
          }))}
          value={quotes.filter}
          onChange={quotes.setFilter}
          testID={`${testID}.filter`}
        />
      </View>
      <QueryView
        query={quotes.query}
        onBack={place.onOpenSyncStatus}
        onRetry={quotes.retry}
        testID={testID}
      >
        {() =>
          quotes.counts.all === 0 ? (
            <EmptyState
              title={tsales('sales.quotes.none')}
              hint={onSell === undefined ? undefined : tsales('sales.quotes.noneHint')}
              testID={`${testID}.empty`}
            />
          ) : quotes.rows.length === 0 ? (
            <EmptyState
              title={
                searching
                  ? tsales('sales.quotes.noMatches')
                  : tsales(`sales.quotes.noneIn.${quotes.filter}`)
              }
              testID={`${testID}.noMatches`}
            />
          ) : (
            <ScrollView
              style={styles.list}
              contentContainerStyle={styles.listContent}
              refreshControl={pullControl(pull)}
              testID={`${testID}.list`}
            >
              <Rows>
                {quotes.rows.map((row) => (
                  <AmountRow
                    key={row.id}
                    label={row.customerName}
                    named
                    detail={`${keepCodeWhole(row.quoteNumber)} · ${quoteRowDetail(row)}`}
                    detailWide
                    flag={quoteRowFlag(row)}
                    value={row.total}
                    tone={row.status === 'cancelled' ? 'struck' : undefined}
                    onPress={() => setOpened(row.id)}
                    freshId={row.id}
                    testID={`${testID}.row.${row.id}`}
                  />
                ))}
              </Rows>
            </ScrollView>
          )
        }
      </QueryView>
    </AppShell>
  );
}

/** A step over the open quote. */
type QuoteStepOpen = 'cancel' | 'downPayment';

/** One quote: its buyer, lines, total and last day, what became of it, and what may be done. */
function QuoteDetailStep({
  chrome,
  quoteId,
  now,
  printer,
  documents,
  step,
  onStep,
  onBack,
  onSell,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly quoteId: string;
  readonly now: () => number;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly step: QuoteStepOpen | null;
  readonly onStep: (step: QuoteStepOpen | null) => void;
  readonly onBack: () => void;
  readonly onSell: ((quote: QuoteDetail) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const view = useQuoteView(quoteId, now, printer, documents);
  const quote = view.quote;
  /** The sale it became, which its line opens. */
  const soldAs = quote?.status === 'sold' ? quote.saleId : null;
  const shortItems = quote === null ? null : quoteShortItems(quote);
  const [moreOpen, setMoreOpen] = useState(false);
  // Kept while it is taken: once the DP covers all of it, no more may be, but its proof still shows.
  const [downPayment, setDownPayment] = useState<DownPaymentFor | null>(null);
  if (step === 'downPayment' && quote !== null && downPayment !== null) {
    return (
      <DepositTakeStep
        chrome={chrome}
        customerId={quote.customerId}
        quote={downPayment}
        printer={printer}
        onDone={() => onStep(null)}
        testID={`${testID}.downPayment`}
      />
    );
  }
  if (step === 'cancel' && quote !== null && view.canCancel) {
    return (
      <QuoteCancelStep
        chrome={chrome}
        view={view}
        onBack={() => onStep(null)}
        testID={`${testID}.cancel`}
      />
    );
  }
  const sells = onSell !== undefined && view.canSell && quote !== null;
  const shipping = quote === null ? null : quoteShipping(quote);
  const moves: readonly MoreMove[] = [
    ...(view.downPayment === null
      ? []
      : [
          {
            key: 'downPayment',
            label: tsales('sales.downPayment.take'),
            onPress: () => {
              setDownPayment(view.downPayment);
              onStep('downPayment');
            },
          },
        ]),
    ...(view.canCancel
      ? [
          {
            key: 'cancel',
            label: quoteCancelLabel(quote),
            danger: true,
            onPress: () => onStep('cancel'),
          },
        ]
      : []),
  ];
  // Where this person cannot sell it, the likeliest other move stands in the bar itself.
  const leading = sells ? undefined : moves[0];
  const others = leading === undefined ? moves : moves.slice(1);
  return (
    <FlowScreen
      chrome={chrome}
      // The number alone: a long title would split it at a large font.
      title={quote === null ? tsales('sales.quotes.title') : quote.quoteNumber}
      dirty={false}
      onBack={onBack}
      bottomAction={
        !sells && leading === undefined ? undefined : (
          <BottomActions
            primary={
              sells ? (
                <Button
                  label={tsales('sales.quote.sell')}
                  onPress={() => onSell(quote)}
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
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      overlay={
        moreOpen && others.length > 0 ? (
          <MoreSheet
            title={t('core.action.more')}
            moves={others}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : undefined
      }
      busy={view.runner.busy}
      errorCode={view.runner.errorCode}
      onClearError={view.runner.clearError}
      testID={testID}
    >
      <QueryView query={view.query} onBack={onBack} onRetry={view.retry} testID={`${testID}.read`}>
        {() =>
          quote === null ? null : (
            <>
              <RecordName
                record={{ kind: CUSTOMER_RECORD_KIND, id: quote.customerId }}
                name={quote.customerName}
                style={styles.buyer}
                heading
                testID={`${testID}.buyer`}
              />
              <Text style={styles.facts} testID={`${testID}.facts`}>
                {[
                  quoteWrittenLine(quote),
                  ...(quote.status === 'cancelled' || soldAs !== null
                    ? []
                    : [quoteStateLine(quote)]),
                  ...quoteBuyerLines(quote),
                ].join('\n')}
              </Text>
              {shipping === null ? null : (
                <Text style={styles.short} testID={`${testID}.shipping`}>
                  {shipping}
                </Text>
              )}
              {shortItems === null ? null : (
                <Text style={styles.short} testID={`${testID}.short`}>
                  {shortItems}
                </Text>
              )}
              {soldAs === null ? null : (
                <RecordName
                  record={{ kind: SALES_DOCUMENT_KIND, id: soldAs }}
                  name={quoteStateLine(quote)}
                  style={styles.facts}
                  testID={`${testID}.sale`}
                />
              )}
              {quote.status === 'cancelled' ? (
                <View style={styles.cancelled} testID={`${testID}.cancelled`}>
                  <Text style={styles.cancelledTitle}>{quoteStatusLabel('cancelled')}</Text>
                  {quote.cancelReason === null ? null : (
                    <Text style={styles.cancelledReason}>{quote.cancelReason}</Text>
                  )}
                </View>
              ) : (
                <QuoteActions view={view} testID={testID} />
              )}
              <QuoteLines quote={quote} testID={testID} />
              {quote.note === null ? null : (
                <View style={styles.noteBox} testID={`${testID}.note`}>
                  <Text style={styles.noteLabel}>{tsales('sales.quote.noteLabel')}</Text>
                  <Text style={styles.note}>{quote.note}</Text>
                </View>
              )}
            </>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

/** Until when it holds, or what became of it. */
function quoteStateLine(quote: QuoteDetail): string {
  if (quote.status === 'sold' && quote.saleNumber !== null) {
    return tsales('sales.quote.soldAs', { number: keepCodeWhole(quote.saleNumber) });
  }
  const until = tsales('sales.quote.validUntil', { date: formatDayInText(quote.validUntil) });
  return quote.status === 'expired' ? `${until} · ${quoteStatusLabel('expired')}` : until;
}

/** The quote's lines and money as they were written, as a sale's detail shows its own. */
export function QuoteLines({
  quote,
  testID,
}: {
  readonly quote: QuoteDetail;
  readonly testID: string;
}): React.JSX.Element {
  const press = useRecordPress();
  return (
    <Section title={tsales('sales.quote.items')} testID={`${testID}.items`}>
      <Rows>
        {quote.lines.map((line, index) => {
          const short = quoteShort(quote, line);
          return (
            <AmountRow
              key={index}
              label={line.name}
              named
              detail={tsales('sales.receipt.lineDetail', {
                qty: line.qty,
                price: formatMoney(line.unitPrice),
              })}
              flag={short === null ? null : { text: short, tone: 'warning' }}
              // Short here, it opens the item's page: what other stores hold, and Minta.
              onPress={
                short === null ? undefined : press({ kind: ITEM_RECORD_KIND, id: line.itemId })
              }
              value={line.qty * line.unitPrice}
              testID={`${testID}.line.${String(index)}`}
            />
          );
        })}
        {quote.discount === 0 && quote.pakets.length === 0 ? null : (
          <AmountRow
            label={tsales('sales.receipt.subtotal')}
            value={quote.total + paketsSaving(quote.pakets) + quote.discount}
            testID={`${testID}.subtotal`}
          />
        )}
        {quote.pakets.map((paket, at) => (
          <AmountRow
            key={`paket-${String(at)}`}
            label={paketLabel(paket)}
            value={-paket.saving * paket.count}
            signed
            testID={`${testID}.paket.${String(at)}`}
          />
        ))}
        {quote.discount === 0 ? null : (
          <AmountRow
            label={tsales('sales.receipt.discount')}
            detail={quote.discountReason ?? undefined}
            value={-quote.discount}
            signed
            testID={`${testID}.discount`}
          />
        )}
        <AmountRow
          label={tsales('sales.receipt.total')}
          value={quote.total}
          strong
          testID={`${testID}.total`}
        />
        {quote.downPaid === 0 ? null : (
          <AmountRow
            label={tsales('sales.downPayment.label')}
            value={-quote.downPaid}
            signed
            testID={`${testID}.downPaid`}
          />
        )}
        {quote.downPaid === 0 ? null : (
          <AmountRow
            label={tsales('sales.downPayment.left')}
            value={quoteLeft(quote)}
            strong
            testID={`${testID}.left`}
          />
        )}
      </Rows>
    </Section>
  );
}

/** "Batalkan penawaran": why, then withdrawn at once; its prices no longer hold. */
function QuoteCancelStep({
  chrome,
  view,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly view: QuoteView;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <FlowScreen
      chrome={chrome}
      title={quoteCancelLabel(view.quote)}
      dirty={view.cancelReason !== ''}
      onBack={() => {
        view.setCancelReason('');
        onBack();
      }}
      primaryLabel={quoteCancelLabel(view.quote)}
      primaryVariant="destructive"
      onPrimary={() => {
        void view.cancel().then((done) => {
          if (done) onBack();
        });
      }}
      primaryDisabled={view.cancelReason.trim() === ''}
      primaryHint={tsales('sales.quote.cancelHint')}
      busy={view.runner.busy}
      errorCode={view.runner.errorCode}
      onClearError={view.runner.clearError}
      testID={testID}
    >
      {view.quote === null ? null : (
        <Text style={styles.facts}>
          {`${keepCodeWhole(view.quote.quoteNumber)} · ${view.quote.customerName}\n${formatMoney(view.quote.total)}`}
        </Text>
      )}
      <Text style={styles.consequence}>
        {view.quote === null ? tsales('sales.quote.cancelWhat') : quoteCancelWhat(view.quote)}
      </Text>
      <View style={styles.reason}>
        <TextInput
          label={tsales('sales.quote.cancelReason')}
          value={view.cancelReason}
          onChangeText={view.setCancelReason}
          multiline
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm, gap: space.sm },
  list: { flex: 1, marginHorizontal: -space.lg },
  listContent: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  buyer: { ...type.heading, color: color.text },
  facts: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  noteBox: { marginTop: space.lg, gap: space.xs },
  noteLabel: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  note: { ...type.body, color: color.text },
  consequence: { ...type.body, color: color.text, marginTop: space.md },
  reason: { marginTop: space.md, marginBottom: space.sm },
  short: { ...type.bodySm, fontWeight: '600', color: color.warning, marginTop: space.xs },
  cancelled: {
    marginTop: space.md,
    padding: space.md,
    gap: space.xs,
    borderRadius: 8,
    backgroundColor: color.dangerBg,
  },
  cancelledTitle: { ...type.body, color: color.onDangerBg, fontWeight: '600' },
  cancelledReason: { ...type.bodySm, color: color.onDangerBg },
});
