/**
 * Riwayat: the store's money records one day at a time, newest first, so an owner can see what
 * happened and cancel a payment recorded by mistake. Cancelling keeps the record, struck through
 * with its reason; the books reverse it (money/applier.ts).
 */
import { useVoidPayment } from '../void-ask.js';
import { formatDay, formatMoney, t } from '@bolusi/i18n';
import {
  Amount,
  AmountRow,
  Button,
  color,
  EmptyState,
  Fact,
  Icon,
  size,
  space,
  Text,
  TextButton,
  TextInput,
  type,
  PhotoViewer,
  Rows,
  Sheet,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  useShopSynonyms,
  type DiscardGuard,
  type DocumentPrinter,
} from '../../screen-kit/index.js';
import {
  ListFilterStep,
  ListSearchBar,
  type OnFilterStep,
  pickedCount,
  useFilterStep,
} from '../../screen-kit/screens/list-tools.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../../screen-kit/table-view.js';
import { listDownload, type ListDownload } from '../../screen-kit/sheet.js';
import { moneySheet } from '../sheets.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';

import { MAX_REASON } from '../constants.js';
import { monthsText } from '../cost-months-text.js';
import { APPROVAL_PERMISSION } from '../../approvals/constants.js';
import { useStoreDrawers } from '../drawers.js';
import { tm } from '../i18n.js';
import { canPrintDay, useDayPrint } from '../day-summary.js';
import { historyEmptyKey, readDayRecords, useDayRecords, WHOLE_DAY } from '../day-records.js';
import { shiftDay } from '../../screen-kit/days.js';
import {
  dayStart,
  factsLine,
  historyLine,
  isPayout,
  recordTitle,
  historyPlaceOptions,
  historyPlaces,
  entryLink,
  voidAbilities,
  voidable,
  voidLockText,
  type DocumentOpener,
  type HistoryLine,
  entryTime,
  recordFacts,
} from '../kas.js';
import { useMoneyCategories } from '../category-settings.js';
import type { MoneyEntryRow } from '../queries.js';
import { useMoneyQuery, useMoneyRuntime } from '../runtime.js';
import { useOnVoidDecided, useVoidRequests } from '../void-ask.js';
import { approvalByLine, limitLine } from '../../approvals/copy.js';
import { ta } from '../../approvals/i18n.js';
import { ReceiptThumb } from './KasSteps.js';
import { paperDate } from '../../screen-kit/paper-dates.js';

export interface KasHistoryProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  /** The day shown, kept by the surface so it is still there back from a record; null for today. */
  readonly day: number | null;
  readonly onDay: (day: number) => void;
  readonly onBack: () => void;
  /** An owner opens a payment to cancel it (the counter, to ask an owner to). */
  /**
   * Opens a record that may be cancelled: to read it (a row's tap), or straight at its cancel when
   * the person already chose that (`cancelling`, the receipt's own cancel).
   */
  readonly onVoid: (entry: MoneyEntryRow, cancelling: boolean) => void;
  /** Said back from a record, e.g. that an owner was asked. */
  readonly notice?: string | null | undefined;
  /** The payment that notice asked about: once an owner answers, the notice goes. */
  readonly noticeEntryId?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  /** Told while the filter step is open, so back closes it and the place hides its tabs. */
  readonly onFilterStep?: OnFilterStep | undefined;
  /** Opens the servisan or sale a record was for: a record with nothing else to do opens it. */
  readonly openDocument?: DocumentOpener | undefined;
  /** Prints a counted day; null where this phone cannot print. */
  readonly printer?: DocumentPrinter | null | undefined;
  readonly testID?: string | undefined;
}

export function KasHistory({
  chrome,
  now,
  day: chosen,
  onDay,
  onBack,
  onVoid,
  notice,
  noticeEntryId = null,
  onClearNotice,
  onFilterStep,
  openDocument,
  printer = null,
  testID = 'money.history',
}: KasHistoryProps): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const can = voidAbilities(
    (id) => runtime.hasPermission(id),
    (id) => runtime.limitOf(id),
    runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
  );
  const [pages, setPages] = useState(1);
  const [nonce, setNonce] = useState(0);
  // A store cost opened to see its receipt, and to cancel it from there.
  const [opened, setOpened] = useState<MoneyEntryRow | null>(null);
  // The opened receipt full screen, to zoom into its figures; closing it lands back on the sheet.
  const [zoomed, setZoomed] = useState(false);
  const today = dayStart(now());
  const day = chosen ?? today;
  const records = useDayRecords(day, pages, nonce);
  const paper = useDayPrint(printer, now);
  const asks = useVoidRequests();
  useOnVoidDecided(notice === null || notice === undefined ? null : noticeEntryId, () =>
    onClearNotice?.(),
  );

  // What the day's records are narrowed to: typed text, Jenis, Metode and who recorded them.
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [order, setOrder] = useState<HistorySort>('newest');
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const synonyms = useShopSynonyms();
  const data = records.status === 'ready' ? records.data : null;
  const lineOf = (entry: MoneyEntryRow) =>
    data === null
      ? null
      : historyLine(
          entry,
          data.accounts,
          data.drawers,
          data.categories,
          data.parties.get(entry.id)?.name ?? null,
        );

  // "Unduh Excel": the whole day the search and filters let through, read again when the list
  // has loaded only its first pages. Its lines name what the read that wrote them names.
  const download = ((): ListDownload | null => {
    if (data === null) return null;
    let whole = data;
    const lineIn = (entry: MoneyEntryRow) =>
      historyLine(
        entry,
        whole.accounts,
        whole.drawers,
        whole.categories,
        whole.parties.get(entry.id)?.name ?? null,
      );
    return listDownload(
      moneySheet(`${tm('money.history.title')} · ${paperDate(day)}`, lineIn),
      async () => {
        if (data.more) whole = await readDayRecords(runtime, day, WHOLE_DAY);
        return viewRows(
          whole.rows,
          everyRow(tableView(picked, { text, sort: ORDER_SORT[order] })),
          historyRows(lineIn),
          synonyms,
        ).rows;
      },
    );
  })();

  if (filtering && data !== null) {
    const kinds = [...new Set(data.rows.map((entry) => lineOf(entry)?.label ?? ''))]
      .filter((label) => label !== '')
      .map((label) => ({ value: label, label: tm(label) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'id'));
    const staff = [
      ...new Map(data.rows.map((entry) => [entry.createdBy, entry.createdByName ?? '–'])),
    ].map(([value, label]) => ({ value, label }));
    return (
      <ListFilterStep
        chrome={chrome}
        groups={[
          { key: 'kinds', label: tm('money.history.filter.kind'), options: kinds },
          {
            key: 'methods',
            label: tm('money.history.filter.method'),
            options: historyPlaceOptions(data.rows, data.accounts, data.drawers),
          },
          { key: 'staff', label: tm('money.history.filter.staff'), options: staff },
        ]}
        picked={picked}
        sorts={HISTORY_SORTS.map((value) => ({ value, label: tm(`money.history.sort.${value}`) }))}
        sort={order}
        defaultSort="newest"
        onApply={(next, sort) => {
          setPicked(next);
          setOrder(sort ?? 'newest');
          closeFilter();
        }}
        onCancel={() => closeFilter()}
        testID={`${testID}.filter`}
      />
    );
  }

  const goTo = (next: number): void => {
    setPages(1);
    onDay(next);
  };

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.history.title')}
      dirty={false}
      onBack={onBack}
      notice={notice}
      onClearNotice={onClearNotice}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      overlay={
        opened === null || opened.receipt === null ? null : (
          <>
            <Sheet
              title={tm('money.history.receiptTitle')}
              subtitle={receiptCaption(opened)}
              closeLabel={t('core.action.close')}
              onClose={() => setOpened(null)}
              testID={`${testID}.receiptSheet`}
            >
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={tm('money.history.receiptTitle')}
                onPress={() => setZoomed(true)}
                style={styles.receipt}
                testID={`${testID}.receiptOpen`}
              >
                <ReceiptThumb receipt={opened.receipt} full testID={`${testID}.receiptPhoto`} />
              </Pressable>
              {!asks.waiting.has(opened.id) && voidable(opened, can) ? (
                <Button
                  label={tm('money.history.void')}
                  variant="secondary"
                  onPress={() => {
                    setOpened(null);
                    onVoid(opened, true);
                  }}
                  testID={`${testID}.receiptSheet.void`}
                />
              ) : null}
            </Sheet>
            {zoomed ? (
              <PhotoViewer
                photos={[{ key: opened.receipt.mediaId, label: tm('money.history.receiptTitle') }]}
                initialIndex={0}
                renderImage={() =>
                  opened.receipt === null ? null : (
                    <ReceiptThumb receipt={opened.receipt} full testID={`${testID}.receiptFull`} />
                  )
                }
                onClose={() => setZoomed(false)}
                labels={{
                  close: t('core.action.close'),
                  share: t('core.action.close'),
                  // One photo: the line under its title says which record it belongs to.
                  position: () => receiptCaption(opened),
                  shareFailed: '',
                }}
                testID={`${testID}.receiptViewer`}
              />
            ) : null}
          </>
        )
      }
      testID={testID}
    >
      <View style={styles.tools}>
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={tm('money.history.searchShort')}
          clearLabel={t('core.action.clearSearch')}
          actions={[
            {
              icon: 'filter',
              label: t('core.list.filter'),
              onPress: () => showFilter(),
              badge: pickedCount(picked, order !== 'newest'),
              testID: `${testID}.filterOpen`,
            },
          ]}
          download={download}
          narrowed={text.trim() !== '' || pickedCount(picked) > 0}
          testID={testID}
        />
      </View>
      <DayStepper
        label={day === today ? tm('money.history.today') : formatDay(day, today)}
        previousLabel={tm('money.history.previousDay')}
        nextLabel={tm('money.history.nextDay')}
        onPrevious={() => goTo(shiftDay(day, -1))}
        onNext={day >= today ? null : () => goTo(shiftDay(day, 1))}
        calendar={{ day, today, onPick: goTo }}
        testID={testID}
      />
      <QueryView
        query={records}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {({ rows: all, more, parties, accounts, drawers, categories }) => {
          const rows = viewRows(
            all,
            tableView(picked, {
              text,
              sort: ORDER_SORT[order],
              pageSize: Math.max(1, all.length),
            }),
            historyRows(lineOf),
            synonyms,
          ).rows;
          return all.length === 0 ? (
            <EmptyState title={tm(historyEmptyKey(day, today))} testID={`${testID}.empty`} />
          ) : rows.length === 0 ? (
            <EmptyState title={tm('money.history.noMatches')} testID={`${testID}.noMatches`} />
          ) : (
            <View>
              <Rows>
                {rows.map((entry) => {
                  const line = historyLine(
                    entry,
                    accounts,
                    drawers,
                    categories,
                    parties.get(entry.id)?.name ?? null,
                  );
                  const paidTo = isPayout(entry.kind)
                    ? (parties.get(entry.id)?.name ?? null)
                    : null;
                  const standing = entry.voidedAt === null;
                  const asked = standing && asks.waiting.has(entry.id);
                  const turnedDown = standing ? asks.rejected.get(entry.id) : undefined;
                  return (
                    <AmountRow
                      key={entry.id}
                      // Who a kasbon, a pay or a supplier's money went to is part of what it is, apart
                      // from whoever recorded it.
                      label={[tm(line.label), paidTo].filter((part) => part !== null).join(' · ')}
                      named
                      // The facts run the row's width under the label and amount; a count's
                      // difference and the figure first checked each say themselves on a line.
                      detail={factsLine([
                        entryTime(entry),
                        ...line.details.filter((fact) => fact !== paidTo),
                        entry.receipt === null ? null : tm('money.history.hasReceipt'),
                        asked ? tm('money.void.waiting') : null,
                        !asked && turnedDown !== undefined ? approvalByLine(turnedDown) : null,
                      ])}
                      flag={line.difference}
                      note={line.firstCount}
                      detailWide
                      value={line.amount}
                      tone={line.voided ? 'struck' : line.neutral ? 'muted' : 'text'}
                      onPress={
                        entry.receipt !== null
                          ? () => {
                              setZoomed(false);
                              setOpened(entry);
                            }
                          : !asked && (voidable(entry, can) || voidLockText(entry, can) !== null)
                            ? () => onVoid(entry, false)
                            : entryLink(entry, parties.get(entry.id), openDocument)?.open
                      }
                      freshId={entry.id}
                      testID={`${testID}.entry.${entry.id}`}
                    />
                  );
                })}
              </Rows>
              {more ? (
                <View style={styles.more}>
                  <Button
                    label={tm('money.history.more')}
                    variant="secondary"
                    onPress={() => setPages((n) => n + 1)}
                    testID={`${testID}.more`}
                  />
                </View>
              ) : null}
              {paper === null || !canPrintDay(all) ? null : (
                <View style={styles.more}>
                  <Button
                    label={tm('money.daySummary.print')}
                    variant="secondary"
                    busy={paper.printing}
                    onPress={() => paper.print(day)}
                    testID={`${testID}.print`}
                  />
                </View>
              )}
            </View>
          );
        }}
      </QueryView>
    </FlowScreen>
  );
}

// ── an owner cancels a payment (the counter asks one to) ───────────────────────────────────────

export interface VoidPaymentStepProps {
  readonly chrome: ScreenChrome;
  readonly entry: MoneyEntryRow;
  /** Opened at its cancel (the reason asked), not to read it first. */
  readonly cancelling?: boolean | undefined;
  readonly onDone: () => void;
  /** An owner was asked to cancel it instead. */
  readonly onAsked: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Opens the servisan or sale the payment was for, to check it before cancelling. */
  readonly openDocument?: DocumentOpener | undefined;
  readonly testID?: string | undefined;
}

/**
 * A payment recorded by mistake (wrong method, typed twice) is cancelled with a reason. The
 * customer's balance goes back up, so a real payment is then taken again through the right method.
 */
export function VoidPaymentStep({
  chrome,
  entry,
  cancelling: startCancelling = false,
  onDone,
  onAsked,
  onCancel,
  onRegisterDiscardGuard,
  openDocument,
  testID = 'money.void',
}: VoidPaymentStepProps): React.JSX.Element {
  const { runner, reason, setReason, kind, explain, ask, customer, blocked, submit } =
    useVoidPayment(entry, { onDone, onAsked });
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', { includeInactive: true })).rows,
    'accounts',
  );
  const discard = useDiscardConfirm({
    dirty: reason.trim() !== '',
    copy: {
      title: tm('money.discard.title'),
      message: tm('money.discard.message'),
      confirm: tm('money.discard.confirm'),
      keep: tm('money.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const parties = useMoneyQuery((rt) => rt.partiesOf([entry]), `party:${entry.id}`);
  const party = parties.status === 'ready' ? parties.data.get(entry.id) : undefined;
  const link = entryLink(entry, party, openDocument);
  const drawers = useStoreDrawers();
  // A tap on a record opens it to read; cancelling it is a choice made here, never the landing.
  const [cancelling, setCancelling] = useState(startCancelling);
  const named = accounts.status === 'ready' ? accounts.data : [];
  const categories = useMoneyCategories();
  const runtime = useMoneyRuntime();
  const can = voidAbilities(
    (id) => runtime.hasPermission(id),
    (id) => runtime.limitOf(id),
    runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
  );
  const mayCancel = voidable(entry, can);
  const locked = voidLockText(entry, can);
  const title = cancelling ? kind.title : recordTitle(entry);

  return (
    <FlowScreen
      chrome={chrome}
      title={tm(title)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      {...(cancelling
        ? {
            primaryLabel: ask.asking ? ta('approvals.action.ask') : tm(kind.save),
            primaryVariant: ask.asking ? ('primary' as const) : ('destructive' as const),
            onPrimary: submit,
            primaryDisabled: reason.trim() === '' || blocked || ask.pending,
            primaryHint: tm(blocked ? 'money.refusal.overLimit' : 'money.void.hint'),
          }
        : {})}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Amount
        value={entry.amount}
        size="title"
        tone={entry.voidedAt === null ? 'text' : 'struck'}
        testID={`${testID}.amount`}
      />
      <Text style={styles.muted}>
        {recordFacts(
          entry,
          { accounts: named, drawers, categories, customer: party?.name ?? customer },
          title,
          link?.label,
        )}
      </Text>
      {link === null ? null : (
        <View style={styles.gap}>
          <Fact
            label={tm(entry.documentKind === null ? 'money.history.party' : 'money.history.bill')}
            value={link.label}
            opens={{
              label: tm('money.history.openDocument', { label: link.label }),
              onPress: link.open,
              testID: `${testID}.document`,
            }}
            wide
            testID={`${testID}.bill`}
          />
        </View>
      )}
      {locked === null ? null : (
        <Text style={[styles.muted, styles.gap]} testID={`${testID}.locked`}>
          {locked}
        </Text>
      )}
      {!cancelling && !mayCancel ? null : !cancelling ? (
        <View style={styles.gap}>
          <TextButton
            label={tm(kind.save)}
            tone="danger"
            onPress={() => setCancelling(true)}
            testID={`${testID}.start`}
          />
        </View>
      ) : (
        <CancelFields
          explain={explain}
          ask={ask}
          reason={reason}
          setReason={setReason}
          testID={testID}
        />
      )}
    </FlowScreen>
  );
}

/** What cancelling the record does, the limit it is judged against, and the reason asked. */
function CancelFields({
  explain,
  ask,
  reason,
  setReason,
  testID,
}: {
  readonly explain: string;
  readonly ask: ReturnType<typeof useVoidPayment>['ask'];
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      {ask.warning === null ? null : (
        <View style={styles.warning}>
          <View style={styles.warningIcon}>
            <Icon name="warning" size={size.iconChip} color={color.warning} />
          </View>
          <Text style={styles.warningText} accessibilityRole="alert" testID={`${testID}.matched`}>
            {ask.warning}
          </Text>
        </View>
      )}
      <Text style={styles.body}>{explain}</Text>
      {ask.limit === null ? null : (
        <Text style={styles.muted} testID={`${testID}.limit`}>
          {limitLine(ask.limit, (amount) => tm('money.void.limit', { amount }))}
        </Text>
      )}
      {ask.withEarlier === null ? null : (
        <Text style={styles.muted} testID={`${testID}.withEarlier`}>
          {tm('money.void.withEarlier', { amount: formatMoney(ask.withEarlier) })}
        </Text>
      )}
      {ask.asking && ask.mayAsk ? (
        <Text style={styles.muted} testID={`${testID}.asks`}>
          {tm(ask.because)}
        </Text>
      ) : null}
      <View style={styles.gap}>
        <TextInput
          label={tm('money.void.reason')}
          value={reason}
          onChangeText={setReason}
          maxLength={MAX_REASON}
          autoFocus
          testID={`${testID}.reason`}
        />
      </View>
    </>
  );
}

type HistorySort = 'newest' | 'oldest' | 'largest';
const HISTORY_SORTS: readonly HistorySort[] = ['newest', 'oldest', 'largest'];
const ORDER_SORT = {
  newest: null,
  oldest: { column: 'time', descending: false },
  largest: { column: 'amount', descending: true },
} as const;

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm },
  receipt: { height: 360, marginBottom: space.md },
  more: { marginTop: space.lg },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  warning: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
  // Level with the first line of text.
  warningIcon: { paddingTop: space.xs },
  warningText: { ...type.body, fontWeight: '600', color: color.warning, flex: 1 },
  body: { ...type.body, color: color.text, marginTop: space.lg },
  gap: { marginTop: space.lg },
});

/** The line that names a receipt's record: its amount, its reason and the months it pays for. */
function receiptCaption(entry: MoneyEntryRow): string {
  return [
    formatMoney(entry.amount),
    entry.reason ?? '',
    entry.months === null ? '' : tm('money.costMonths.for', { months: monthsText(entry.months) }),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** How Riwayat searches and narrows a day's records, by each one's line. */
function historyRows(
  lineOf: (entry: MoneyEntryRow) => HistoryLine | null,
): RowsHow<MoneyEntryRow, Readonly<Record<string, readonly string[]>>> {
  return {
    id: (entry) => entry.id,
    document: (entry) => {
      const line = lineOf(entry);
      return {
        text: [
          line === null ? '' : tm(line.label),
          ...(line?.details ?? []),
          line?.difference?.text ?? '',
        ],
        numbers: [String(entry.amount)],
        codes: [entry.documentLabel, entry.reference],
      };
    },
    matches: (entry, facets) =>
      ((facets['kinds'] ?? []).length === 0 ||
        (facets['kinds'] ?? []).includes(lineOf(entry)?.label ?? '')) &&
      ((facets['methods'] ?? []).length === 0 ||
        historyPlaces(entry).some((place) => (facets['methods'] ?? []).includes(place))) &&
      ((facets['staff'] ?? []).length === 0 || (facets['staff'] ?? []).includes(entry.createdBy)),
    value: (entry, column) => (column === 'amount' ? entry.amount : entry.createdAt),
  };
}
