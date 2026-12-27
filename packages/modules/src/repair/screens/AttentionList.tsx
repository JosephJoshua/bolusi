/**
 * AttentionList — Perlu dicek, the first place of an owner or Manajer. Everything that waits is one
 * list, ranked as the PC ranks it (`rankedAttention`): what waits on this person, then money and
 * stock that may be lost, then the rest. Each row names its kind over what happened and is drawn one
 * way (`AttentionRow`); a list worked off in its own place is a row that opens it. The pills over
 * the list read one kind at a time, where flagged records are ticked and marked checked together,
 * and a search reads across them. With nothing waiting the screen says so.
 */
import type { MoneyEntryRow } from '../../money/queries.js';
import type { OpenedReturn } from '../../purchasing/claims/claim-list.js';
import { formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  BulkBar,
  Button,
  ButtonRow,
  Chip,
  ConfirmSheet,
  EmptyState,
  Fact,
  FactGrid,
  FreshGlow,
  InlineAction,
  LoadingState,
  PhotoViewer,
  Rows,
  SearchField,
  SegmentedControl,
  Sheet,
  ShellTabsProvider,
  Text,
  TextButton,
  bleedMargins,
  bleedPadding,
  color,
  numeric,
  radius,
  space,
  touch,
  type,
  useBleed,
  useDataArriving,
  useDataStalled,
  CoachedPressable,
  Icon,
  size,
} from '@bolusi/ui';
import {
  capturedThumbnailRef,
  refusedMessage,
  useDoneNote,
  useLeftAs,
  useScrollLeftAs,
  useSettledValue,
  useShopSynonyms,
  useTicked,
  useTick,
  useToastScope,
  type ThumbnailRef,
} from '../../screen-kit/index.js';
import { appFront } from '../../screen-kit/screens/front.js';
import { everyRow, tableView, viewRows } from '../../screen-kit/table-view.js';
import {
  TickMark,
  tickPressProps,
  useListTicking,
  type RowTick,
} from '../../screen-kit/screens/ticking.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import {
  ActionErrorBanner,
  QueryView,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import {
  ATTENTION_SECTION_COPY,
  VISIT_DECIDES,
  attentionEmpty,
  askedItem,
  attentionGroups,
  comparePhotos,
  flaggedPhotoCopy,
  pricesWaitText,
  useAttention,
  unbrokenParts,
  useMarkAllCountsChecked,
  useChangeRusakCause,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionItem,
  type AttentionLine,
  type AttentionRequest,
  type AttentionSection,
  recordLeads,
  useOpenRecord,
  type ReportSpot,
  type FlaggedRow,
} from '../attention.js';
import {
  ATTENTION_BAND_TITLE,
  RANKED_SEARCH,
  attentionLists,
  kindTitle,
  rankedAttention,
  rankedKinds,
  rankedRowId,
  type AttentionBand,
  type RankedRow,
} from '../attention-rank.js';
import type { RusakCause } from '../../inventory/constants.js';
import { RusakCausePicker } from '../../inventory/screens/RusakCausePicker.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { heldLine, heldMade, heldSections, useHeldWork, type HeldWorkPort } from '../held-work.js';
import {
  useWaitingBrowsers,
  waitingBrowserLine,
  type WaitingBrowsersPort,
} from '../waiting-browsers.js';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { tn } from '../i18n.js';
import { marginFacts, partSource, useMarginAnswers, type MarginFlag } from '../price-margins.js';
import { moneyRuntimeOf, useRepairRuntime, useRepairThumbnail } from '../runtime.js';
import type { CostPrefill } from '../../money/kas.js';
import {
  keepsRecurringCosts,
  recurringDueCopy,
  recurringPrefill,
  useSkipRecurringMonth,
  type RecurringDue,
} from '../../money/recurring-forms.js';
import {
  HANDOVER_ANSWER_KEY,
  handoverAnswers,
  handoverCopy,
  useHandoverAnswer,
} from '../../money/handovers.js';
import type { PaymentCheckOutcome } from '../../money/constants.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { SettleDepositStep } from '../../money/screens/PaymentChecks.js';
import { tm } from '../../money/i18n.js';
import type { MediaRef } from '@bolusi/schemas';
import { useStoreSetup, type StoreSetup } from '../store-setup.js';
import { PricePartStep } from './PricePartStep.js';
import { StoreSetupRows } from './StoreBasicsList.js';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface AttentionListProps {
  readonly chrome: ScreenChrome;
  /** The clock requests' age and phones' wait are read against. */
  readonly now: () => number;
  /** This person's own changes the server refused, still to be looked at (the shell knows them). */
  readonly refused: number;
  readonly onOpenRequest: (row: AttentionRequest) => void;
  /**
   * A request or a flag to open as its row would (a tapped notification), once Perlu dicek has it:
   * one still on its way opens when it arrives, unless this person opened something else first.
   */
  readonly openId?: string | undefined;
  /** It was opened, or something else was: it is not asked for again. */
  readonly onOpened?: (() => void) | undefined;
  /** A servisan holding parts in another Kualitas than agreed, opened on its notice. */
  /** Absent where the servisan is not open from here (another store's): its row only reads. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** Absent where those lists are not open from here: the counts only read. */
  readonly onOpenList?: ((list: AttentionCount) => void) | undefined;
  /**
   * Another store's Perlu dicek (a store visit): its lists of owner decisions open, and the rest,
   * worked on with hands at that store, only count, saying so.
   */
  readonly visiting?: boolean | undefined;
  /** A supplier order a flagged delivery came on; absent where Belanja does not open. */
  readonly onOpenOrder?: ((orderId: string) => void) | undefined;
  /** Opens someone's pay in Gaji; absent where this person does not run it. */
  readonly onOpenPay?: ((userId: string) => void) | undefined;
  /** A cash record opened in Kas to cancel it; absent where Kas does not open from here. */
  readonly onOpenEntry?: ((entry: MoneyEntryRow) => void) | undefined;
  /** The report behind a flagged record; absent where Laporan does not open. */
  readonly onOpenReport?: ((report: ReportSpot) => void) | undefined;
  /** A customer's page, from their bon to follow up; absent where Pelanggan does not open. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
  /**
   * Kas's store-cost form filled in for a month of a monthly cost ("Biaya rutin"), where the receipt
   * photo is taken and it is saved; absent where Kas does not open from here.
   */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
  /**
   * Belanja's Retur with one return open, or one supplier's parts of "Siap diklaim"; absent where
   * Belanja does not open.
   */
  readonly onOpenReturns?: ((open: OpenedReturn) => void) | undefined;
  readonly onOpenSyncStatus: () => void;
  /** Work of staff who have since left, for an owner who may take it in; online only. */
  readonly heldWork?: HeldWorkPort | undefined;
  /** Browsers waiting for this owner's approval, opened on Perangkat; online only. */
  readonly browsers?: WaitingBrowsersPort | undefined;
  /** What the store still lacks before its first day, for an owner (store-setup.tsx). */
  readonly setup?: StoreSetup | undefined;
  /** Beranda's name and sections over the list, where Perlu dicek is Beranda's first section. */
  readonly place?: Pick<PlaceHeader, 'title' | 'sections'> | undefined;
  readonly testID?: string | undefined;
}

const NOTHING_OPEN: ReadonlySet<string> = new Set();

export function AttentionList({
  chrome,
  now,
  refused,
  onOpenRequest,
  openId,
  onOpened,
  onOpenTicket,
  onOpenList,
  visiting = false,
  onOpenOrder,
  onOpenPay,
  onOpenEntry,
  onOpenReport,
  onOpenCustomer,
  onRecordCost,
  onOpenReturns,
  onOpenSyncStatus,
  heldWork,
  browsers,
  setup,
  place,
  testID = 'attention',
}: AttentionListProps): React.JSX.Element {
  const held = useHeldWork(heldWork);
  const arriving = useDataArriving();
  const stalled = useDataStalled();
  const { steps: setupSteps, limitRoles } = useStoreSetup(setup?.port, now);
  // A first sync still bringing the store's records would list them as missing.
  const setupShown = !arriving && setup !== undefined && setupSteps.length > 0;
  const waiting = useWaitingBrowsers(browsers, appFront);
  const heldEmpty = held.groups.length === 0 && !held.failed && held.stillRefused === 0;
  // A held person's changes open in a sheet; turning them down asks first.
  const [heldOpen, setHeldOpen] = useState<HeldWorkGroup | null>(null);
  const [declining, setDeclining] = useState<HeldWorkGroup | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  // A phone passes into "not collected" with nobody touching anything, so read again now and then.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const { query, prices } = useAttention(now, `attention:${String(reloadNonce)}:${String(hour)}`);
  const bleed = useBleed();
  const readAt = now();
  // The flagged record open, and the section it was opened from, which names its sheet.
  const [opened, setOpened] = useState<{
    readonly section: string;
    /** Why it waits, which names the opened record. */
    readonly why: string;
    readonly row: FlaggedRow;
  } | null>(null);
  // What was said of the row before goes when another opens: it would read as said of this one.
  useToastScope(opened === null ? null : `flagged:${opened.row.conflictId}`, { over: true });
  const openRecord = useOpenRecord();
  const recordOpened = opened === null ? null : openRecord(opened.row);
  const recordFirst =
    opened !== null &&
    (opened.row.report !== undefined
      ? onOpenReport
      : opened.row.payUserId !== undefined
        ? onOpenPay
        : opened.row.kasEntry !== undefined
          ? onOpenEntry
          : opened.row.ticketId !== undefined
            ? onOpenTicket
            : visiting || recordOpened === null
              ? undefined
              : recordOpened.open) !== undefined &&
    recordLeads(opened.row);
  // Its photo full screen, to zoom into the figures; closing it lands back on the sheet.
  const [zoomed, setZoomed] = useState(false);
  // Which of a pair of photos (intake's, the handover's) the viewer opens on.
  const [zoomAt, setZoomAt] = useState(0);
  const check = useMarkCountChecked(() => setReloadNonce((n) => n + 1));
  const rusakCause = useChangeRusakCause(() => setReloadNonce((n) => n + 1));
  const ticks = useTicked();
  const checkAll = useMarkAllCountsChecked(() => {
    ticks.clear();
    setReloadNonce((n) => n + 1);
  });
  const [askingAll, setAskingAll] = useState<{
    section: string;
    rows: readonly FlaggedRow[];
  } | null>(null);
  // How the list was left, for the way back from a row: the kind read, or null for all of them
  // ranked, the sections opened past their first rows, and how far down.
  const page = visiting ? 'attention.visit' : 'attention';
  const [kind, setKind] = useLeftAs<AttentionSection | null>(`${page}.kind`, null);
  const [text, setText] = useLeftAs(`${page}.text`, '');
  // A long section shows its first rows, so it does not bury the ones under it.
  const [expanded, setExpanded] = useLeftAs<ReadonlySet<string>>(`${page}.expanded`, NOTHING_OPEN);
  const pageScroll = useScrollLeftAs(`${page}.scroll`);

  // A price under the margin open in its sheet, and the one whose part is being named.
  const [pricing, setPricing] = useState<MarginFlag | null>(null);
  const [picking, setPicking] = useState<MarginFlag | null>(null);
  const answers = useMarginAnswers(() => setReloadNonce((n) => n + 1));
  // A month of a monthly cost open in its sheet, and the one an owner is asked to skip.
  const [dueOpen, setDueOpen] = useState<RecurringDue | null>(null);
  const [skipping, setSkipping] = useState<RecurringDue | null>(null);
  const money = useRepairRuntime().money;
  const skipper = useSkipRecurringMonth(money, () => setReloadNonce((n) => n + 1));
  const skips = !visiting && keepsRecurringCosts(money);
  // Cash handed to the owner: open in its sheet to answer, and the one that never came being settled.
  const [handed, setHanded] = useState<MoneyEntryRow | null>(null);
  const [settling, setSettling] = useState<MoneyEntryRow | null>(null);
  const handover = useHandoverAnswer(money, () => setReloadNonce((n) => n + 1));
  const repair = useRepairRuntime();
  const settleRuntime = useMemo(() => moneyRuntimeOf(repair, () => null), [repair]);
  const settleNote = useDoneNote();

  const open = (item: RankedRow): void => {
    onOpened?.();
    const section = sectionId(item, testID);
    if (item.section === 'list') onOpenList?.(item.id);
    else if (item.section === 'requests') onOpenRequest(item.request);
    else if (item.section === 'wrongGrades') onOpenTicket?.(item.ticket.ticket.id);
    else if (item.section === 'outsidePay') onOpenTicket?.(item.job.ticketId);
    else if (item.section === 'margins') setPricing(item.margin);
    else if (item.section === 'bon') onOpenCustomer?.(item.bon.customerId);
    else if (item.section === 'incomplete') onOpenOrder?.(item.delivery.id);
    else if (item.section === 'recurring') setDueOpen(item.due);
    else if (item.section === 'handover' || item.section === 'handoverMissing')
      setHanded(item.entry);
    else if (item.section === 'thr') onOpenPay?.(item.thr.userId);
    else if (item.section === 'claimSoon') onOpenReturns?.({ claimsOf: item.claim.key });
    else if (item.section === 'unanswered') onOpenReturns?.({ returnId: item.waiting.id });
    else {
      setZoomed(false);
      setOpened({
        section,
        why: tn(ATTENTION_SECTION_COPY[item.section].title),
        row: item.flagged,
      });
    }
  };

  const read = query.status === 'ready' ? query.data : null;
  const groups = read === null ? [] : rankedKinds(attentionGroups(read, readAt));
  const lists = read === null ? [] : attentionLists(read, refused);
  // On a store visit the owner's decisions open; the rest stay with the store's devices.
  const opens = lists.filter((list) => !visiting || VISIT_DECIDES.has(list.id));
  const bands = rankedAttention(groups, opens);
  const total = bands.reduce((sum, band) => sum + band.rows.length, 0);
  // The kind picked, or all of them once it has emptied.
  const picked = groups.find((group) => group.section === kind) ?? null;
  // A search reads the kind picked, or every kind, and shows only what it found.
  const synonyms = useShopSynonyms();
  const wanted = useSettledValue(text.trim());
  const searching = text.trim() !== '' && wanted !== '';
  const readable: readonly RankedRow[] = picked?.items ?? bands.flatMap((band) => band.rows);
  const found = <Row extends RankedRow>(rows: readonly Row[]): readonly Row[] =>
    searching
      ? viewRows(rows, everyRow(tableView({}, { text: wanted })), RANKED_SEARCH, synonyms).rows
      : rows;
  const shownRows = found(readable);
  // Flagged records of the kind picked, among the rows in view: nothing out of sight is marked.
  const flagged =
    picked === null ? [] : shownRows.flatMap((item) => (isFlagged(item) ? [item.flagged] : []));
  const ticking = useListTicking(
    {
      ticked: ticks.ids,
      onTickedChange: ticks.set,
      refused: checkAll.bulk.refused,
      onClearRefused: checkAll.bulk.clear,
    },
    {
      enabled: flagged.length > 0 && !check.runner.busy,
      rows: flagged,
      scope: picked?.section ?? 'all',
      idOf: (row) => row.conflictId,
      nameOf: (row) => row.label,
    },
  );
  const tickedRows = flagged.filter((row) => ticks.ids.has(row.conflictId));
  const pickedSection =
    picked === null ? '' : `${testID}.${ATTENTION_SECTION_COPY[picked.section].id}s`;
  useEffect(() => {
    if (openId === undefined || read === null) return;
    const item = askedItem(read, readAt, openId);
    if (item !== undefined) open(item);
    // Looked up again each time the list is read; the handlers of that moment open it.
  }, [openId, read]);

  /** What opens a row, or nothing while a step is being saved or where its place is not open. */
  const opener = (item: RankedRow): (() => void) | undefined =>
    check.runner.busy ||
    answers.runner.busy ||
    skipper.runner.busy ||
    (item.section === 'list' && onOpenList === undefined) ||
    ((item.section === 'wrongGrades' || item.section === 'outsidePay') &&
      onOpenTicket === undefined) ||
    (item.section === 'bon' && onOpenCustomer === undefined) ||
    (item.section === 'incomplete' && onOpenOrder === undefined) ||
    (item.section === 'thr' && onOpenPay === undefined) ||
    ((item.section === 'claimSoon' || item.section === 'unanswered') && onOpenReturns === undefined)
      ? undefined
      : () => open(item);

  /** A row among other kinds, named by its own. */
  const rankedRow = (row: RankedRow): React.JSX.Element =>
    row.section === 'list' ? (
      <CountRow
        key={row.id}
        label={row.line.what}
        count={row.counted}
        onPress={opener(row)}
        testID={`${testID}.list.${row.id}`}
      />
    ) : (
      <AttentionRow
        key={rankedRowId(row)}
        kind={kindTitle(row)}
        line={row.line}
        freshId={isFlagged(row) ? row.flagged.conflictId : row.id}
        onPress={opener(row)}
        testID={rowId(row, testID)}
      />
    );

  if (settling !== null) {
    return (
      // A step of its own, as every other flow.
      <MoneyRuntimeProvider runtime={settleRuntime}>
        <ShellTabsProvider tabs={null}>
          <SettleDepositStep
            chrome={chrome}
            entry={settling}
            accounts={[]}
            onBack={() => setSettling(null)}
            onDone={(note) => {
              setSettling(null);
              settleNote.say(note);
              setReloadNonce((n) => n + 1);
            }}
            testID={`${testID}.handover.settling`}
          />
        </ShellTabsProvider>
      </MoneyRuntimeProvider>
    );
  }
  if (picking !== null) {
    return (
      // A step of its own, so the place tabs make way as they do in every other flow.
      <ShellTabsProvider tabs={null}>
        <PricePartStep
          chrome={chrome}
          price={{ id: picking.row.id, title: picking.title, phones: picking.phones }}
          now={now}
          onChanged={() => setReloadNonce((n) => n + 1)}
          onBack={() => setPicking(null)}
          testID={`${testID}.part`}
        />
      </ShellTabsProvider>
    );
  }

  return (
    <AppShell
      title={place?.title ?? tn('repair.attention.title')}
      titleVariant="root"
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={chrome.banner}
      // Requests, flagged records and the counts can outgrow the screen at a large font.
      scrollable
      pageScroll={pageScroll}
      bottomAction={
        !ticking.selecting ? undefined : (
          <BulkBar
            countLabel={t('core.bulk.selected', { count: tickedRows.length })}
            clearLabel={t('core.bulk.clear')}
            onClear={ticking.clear}
            testID={`${testID}.bulk`}
          >
            <Button
              label={tn('repair.attention.countChanges.check')}
              onPress={() => setAskingAll({ section: pickedSection, rows: tickedRows })}
              busy={checkAll.bulk.busy}
              testID={`${testID}.bulk.check`}
            />
          </BulkBar>
        )
      }
      overlay={
        declining !== null ? (
          // Turning them down cannot be taken back: the records never reach the store's data.
          <ConfirmSheet
            title={tn('repair.attention.heldWork.declineAsk', { name: declining.userName })}
            message={tn('repair.attention.heldWork.declineBody')}
            confirmLabel={tn('repair.attention.heldWork.decline')}
            tone="destructive"
            onConfirm={() => {
              const group = declining;
              setDeclining(null);
              void held.decide(group, 'decline');
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setDeclining(null)}
            testID={`${testID}.heldWork.declineAsk`}
          />
        ) : heldOpen !== null ? (
          <Sheet
            title={heldOpen.userName}
            subtitle={heldMade(heldOpen, readAt)}
            closeLabel={t('core.action.close')}
            onClose={() => setHeldOpen(null)}
            footer={
              // One question, two equal answers, kept in view however long the list: turning down
              // asks again, taking in does not.
              <View style={styles.answers}>
                <Text style={styles.question}>{tn('repair.attention.heldWork.ask')}</Text>
                <ButtonRow>
                  <Button
                    label={tn('repair.attention.heldWork.decline')}
                    variant="secondary"
                    onPress={() => {
                      setDeclining(heldOpen);
                      setHeldOpen(null);
                    }}
                    disabled={held.busy}
                    testID={`${testID}.heldWork.decline`}
                  />
                  <Button
                    label={tn('repair.attention.heldWork.accept')}
                    onPress={() => {
                      const group = heldOpen;
                      setHeldOpen(null);
                      void held.decide(group, 'accept');
                    }}
                    disabled={held.busy}
                    testID={`${testID}.heldWork.accept`}
                  />
                </ButtonRow>
              </View>
            }
            testID={`${testID}.heldWork.open`}
          >
            <HeldDetail group={heldOpen} readAt={readAt} testID={`${testID}.heldWork.open`} />
          </Sheet>
        ) : skipping !== null ? (
          <ConfirmSheet
            title={tm('money.recurring.skipTitle', {
              name: skipping.cost.name,
              month: recurringDueCopy(skipping).month,
            })}
            message={tm('money.recurring.skipMessage', {
              name: skipping.cost.name,
              month: recurringDueCopy(skipping).month,
            })}
            confirmLabel={tm('money.recurring.skip')}
            tone="primary"
            onConfirm={() => {
              const due = skipping;
              setSkipping(null);
              skipper.skip(due);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setSkipping(null)}
            testID={`${testID}.recurringCost.skipAsk`}
          />
        ) : handed !== null ? (
          <HandoverSheet
            entry={handed}
            onAnswer={(outcome) => {
              const entry = handed;
              setHanded(null);
              handover.answer(entry, outcome);
            }}
            onSettle={() => {
              setSettling(handed);
              setHanded(null);
            }}
            onClose={() => setHanded(null)}
            testID={`${testID}.handover.open`}
          />
        ) : dueOpen !== null ? (
          <RecurringSheet
            due={dueOpen}
            onRecord={
              onRecordCost === undefined || visiting
                ? undefined
                : () => {
                    const due = dueOpen;
                    setDueOpen(null);
                    onRecordCost(recurringPrefill(due));
                  }
            }
            onSkip={
              skips
                ? () => {
                    setSkipping(dueOpen);
                    setDueOpen(null);
                  }
                : undefined
            }
            onClose={() => setDueOpen(null)}
            testID={`${testID}.recurringCost.open`}
          />
        ) : askingAll !== null ? (
          // Marking many at once cannot be taken back, so it asks; one at a time is a step of its own.
          <ConfirmSheet
            title={tn('repair.attention.countChanges.checkAllAsk', {
              count: askingAll.rows.length,
            })}
            message={tn('repair.attention.countChanges.checkAllBody')}
            confirmLabel={tn('repair.attention.countChanges.check')}
            tone="primary"
            onConfirm={() => {
              const asked = askingAll;
              setAskingAll(null);
              checkAll.markAll(asked.rows);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setAskingAll(null)}
            testID={`${askingAll.section}.checkAllAsk`}
          />
        ) : pricing !== null ? (
          <Sheet
            title={pricing.title}
            subtitle={pricing.phones}
            closeLabel={t('core.action.close')}
            onClose={() => setPricing(null)}
            testID={`${testID}.margin.open`}
          >
            <MarginDetail
              flag={pricing}
              onChangePart={() => {
                setPicking(pricing);
                setPricing(null);
              }}
              testID={`${testID}.margin.open`}
            />
            {/* One question, two equal answers side by side, as every yes/no step asks. */}
            <View style={styles.answers}>
              <Text style={styles.question}>{tn('repair.prices.margin.ask')}</Text>
              <ButtonRow>
                <Button
                  label={tn('repair.prices.margin.keep')}
                  variant="secondary"
                  onPress={() => {
                    const flag = pricing;
                    setPricing(null);
                    answers.keep(flag.row);
                  }}
                  disabled={answers.runner.busy}
                  testID={`${testID}.margin.keep`}
                />
                <Button
                  label={tn('repair.prices.margin.use', {
                    amount: formatMoney(pricing.row.suggested),
                  })}
                  onPress={() => {
                    const flag = pricing;
                    setPricing(null);
                    answers.apply(flag.row);
                  }}
                  disabled={answers.runner.busy}
                  testID={`${testID}.margin.use`}
                />
              </ButtonRow>
            </View>
          </Sheet>
        ) : opened === null ? null : zoomed && opened.row.compare !== undefined ? (
          <PhotoViewer
            photos={comparePhotos(opened.row.compare).map((side) => ({
              key: side.key,
              label: side.label,
            }))}
            initialIndex={zoomAt}
            renderImage={(index) => {
              const side = comparePhotos(opened.row.compare!)[index];
              return side === undefined ? null : (
                <ComparePhoto
                  photo={side.photo}
                  testID={`${opened.section}.open.compareFull.${side.key}`}
                />
              );
            }}
            onClose={() => setZoomed(false)}
            labels={{
              close: t('core.action.close'),
              share: t('core.action.close'),
              position: (index) => comparePhotos(opened.row.compare!)[index]?.label ?? '',
              shareFailed: '',
            }}
            testID={`${opened.section}.open.viewer`}
          />
        ) : opened === null ? null : zoomed && opened.row.photo !== null ? (
          <PhotoViewer
            photos={[{ key: opened.row.photo.mediaId, label: flaggedPhotoCopy(opened.row).label }]}
            initialIndex={0}
            renderImage={() =>
              opened.row.photo === null ? null : (
                <FlaggedPhoto
                  photo={opened.row.photo}
                  testID={`${opened.section}.open.photoFull`}
                />
              )
            }
            onClose={() => setZoomed(false)}
            labels={{
              close: t('core.action.close'),
              share: t('core.action.close'),
              // One photo: the line under its title names the record it belongs to.
              position: () => opened.row.line.what,
              shareFailed: '',
            }}
            testID={`${opened.section}.open.viewer`}
          />
        ) : (
          <Sheet
            title={opened.why}
            closeLabel={t('core.action.close')}
            onClose={() => setOpened(null)}
            footer={
              <FlaggedActions
                check={
                  <Button
                    label={tn('repair.attention.countChanges.check')}
                    variant={recordFirst ? 'secondary' : 'primary'}
                    onPress={() => {
                      const row = opened.row;
                      setOpened(null);
                      void check.mark(row);
                    }}
                    disabled={check.runner.busy}
                    testID={`${opened.section}.check`}
                  />
                }
                openOrder={
                  onOpenOrder === undefined || opened.row.orderId === undefined
                    ? null
                    : () => {
                        const orderId = opened.row.orderId;
                        setOpened(null);
                        if (orderId !== undefined) onOpenOrder(orderId);
                      }
                }
                openPay={
                  onOpenPay === undefined || opened.row.payUserId === undefined
                    ? null
                    : () => {
                        const userId = opened.row.payUserId;
                        setOpened(null);
                        if (userId !== undefined) onOpenPay(userId);
                      }
                }
                openEntry={
                  onOpenEntry === undefined || opened.row.kasEntry === undefined
                    ? null
                    : () => {
                        const entry = opened.row.kasEntry;
                        setOpened(null);
                        if (entry !== undefined) onOpenEntry(entry);
                      }
                }
                openReport={
                  onOpenReport === undefined || opened.row.report === undefined
                    ? null
                    : () => {
                        const report = opened.row.report;
                        setOpened(null);
                        if (report !== undefined) onOpenReport(report);
                      }
                }
                openTicket={
                  onOpenTicket === undefined || opened.row.ticketId === undefined
                    ? null
                    : () => {
                        const ticketId = opened.row.ticketId;
                        setOpened(null);
                        if (ticketId !== undefined) onOpenTicket(ticketId);
                      }
                }
                openRecord={
                  visiting || recordOpened === null
                    ? null
                    : {
                        label: recordOpened.label,
                        open: () => {
                          setOpened(null);
                          recordOpened.open();
                        },
                      }
                }
                openLeads={recordFirst}
                testID={`${opened.section}.open`}
              />
            }
            testID={`${opened.section}.open`}
          >
            <FlaggedDetail
              row={opened.row}
              onZoom={(at = 0) => {
                setZoomAt(at);
                setZoomed(true);
              }}
              cause={
                opened.row.rusak?.mayChange === true
                  ? {
                      value: rusakCause.causeOf(opened.row),
                      onChange: (cause) => rusakCause.change(opened.row, cause),
                    }
                  : null
              }
              testID={`${opened.section}.open`}
            />
          </Sheet>
        )
      }
      testID={testID}
    >
      {place?.sections === undefined ? null : (
        // Spaced as on Beranda's other sections, so the row keeps its place when switching.
        <View style={styles.placeSections}>{place.sections}</View>
      )}
      <QueryView
        query={query}
        onBack={onOpenSyncStatus}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(attention) => {
          if (
            attentionEmpty(attention, refused) &&
            held.groups.length === 0 &&
            !held.failed &&
            waiting.length === 0 &&
            !setupShown
          ) {
            // Its first syncs fail: said in words, with the way to what stopped them.
            if (arriving && stalled) {
              return (
                <EmptyState
                  title={t('sync.firstSync.stalled')}
                  hint={t('sync.firstSync.stalledHint')}
                  createLabel={t('sync.status.screenTitle')}
                  onCreate={onOpenSyncStatus}
                  ctaVariant="secondary"
                  testID={`${testID}.stalled`}
                />
              );
            }
            // A new phone's first sync is still bringing the store's records: not news yet.
            if (arriving) return <LoadingState variant="spinner" testID={`${testID}.arriving`} />;
            // Nor before the prices are looked at.
            if (prices !== null) {
              return (
                <QueryView
                  query={prices}
                  onBack={onOpenSyncStatus}
                  onRetry={() => setReloadNonce((n) => n + 1)}
                  testID={testID}
                >
                  {() => null}
                </QueryView>
              );
            }
            return <EmptyState title={tn('repair.attention.empty')} testID={`${testID}.empty`} />;
          }
          const atStore = lists.filter((list) => visiting && !VISIT_DECIDES.has(list.id));
          // Work that waits stays in reach under the first steps.
          const setupRows =
            bands.length === 0 || expanded.has('setup')
              ? setupSteps
              : setupSteps.slice(0, SETUP_ROWS);
          // What waits on this person or loses money leads; the steps follow.
          const leading = bands.filter(({ band }) => band !== 'other').at(-1)?.band;
          const asked = leading !== undefined;
          const setupSection = !setupShown ? null : (
            <Section first={!asked} title={tn('repair.setup.title')} testID={`${testID}.setup`}>
              <StoreSetupRows
                steps={setupRows}
                limitRoles={limitRoles}
                onOpen={setup.onOpen}
                testID={`${testID}.setup`}
              />
              {setupRows.length === setupSteps.length ? null : (
                <View style={styles.sectionActions}>
                  <TextButton
                    label={tn('repair.attention.seeAll', { count: setupSteps.length })}
                    onPress={() => setExpanded(new Set(expanded).add('setup'))}
                    testID={`${testID}.setup.seeAll`}
                  />
                </View>
              )}
            </Section>
          );
          const alone = searching || (heldEmpty && waiting.length === 0 && (asked || !setupShown));
          // One kind and nothing else needs no choice, unless its rows can be marked together there.
          const picks =
            groups.length > 1 ||
            groups.some((group) => group.items.length > 1 && group.items.some(isFlagged));
          const searches = total >= SEARCH_FROM || text !== '';
          return (
            <>
              <ActionErrorBanner
                errorCode={check.runner.errorCode}
                onDismiss={check.runner.clearError}
                testID={`${testID}.countChanges.error`}
              />
              <ActionErrorBanner
                errorCode={answers.runner.errorCode}
                onDismiss={answers.runner.clearError}
                testID={`${testID}.margins.error`}
              />
              {asked || searching ? null : setupSection}
              {searching || waiting.length === 0 || browsers === undefined ? null : (
                <Section
                  first={asked || !setupShown}
                  title={t('auth.devices.attentionSection')}
                  count={waiting.length}
                  testID={`${testID}.browsers`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {waiting.map((browser) => (
                      <AttentionRow
                        key={browser.id}
                        line={waitingBrowserLine(browser)}
                        freshId={browser.id}
                        onPress={browsers.onOpen}
                        testID={`${testID}.browsers.${browser.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {searching || heldEmpty ? null : (
                <Section
                  first={waiting.length === 0 && (asked || !setupShown)}
                  title={tn('repair.attention.heldWork.title')}
                  count={held.groups.length}
                  testID={`${testID}.heldWork`}
                >
                  {held.failed ? (
                    <Banner
                      variant="warning"
                      message={tn('repair.attention.heldWork.failed')}
                      actionLabel={t('core.action.close')}
                      onAction={held.clear}
                      testID={`${testID}.heldWork.failed`}
                    />
                  ) : held.stillRefused > 0 ? (
                    <Banner
                      variant="danger"
                      message={tn('repair.attention.heldWork.stillRefused', {
                        count: held.stillRefused,
                      })}
                      actionLabel={t('core.action.close')}
                      onAction={held.clear}
                      testID={`${testID}.heldWork.stillRefused`}
                    />
                  ) : null}
                  <Rows style={bleedMargins(bleed)}>
                    {held.groups.map((group) => (
                      <AttentionRow
                        key={`${group.deviceId}:${group.userId}:${group.storeId}`}
                        line={heldLine(group, readAt)}
                        freshId={group.userId}
                        onPress={held.busy ? undefined : () => setHeldOpen(group)}
                        testID={`${testID}.heldWork.${group.userId}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {!searches ? null : (
                <View style={[styles.search, alone ? null : styles.kindsUnder]}>
                  <SearchField
                    value={text}
                    onChangeText={setText}
                    placeholder={tn('repair.attention.search')}
                    accessibilityLabel={t('core.action.search')}
                    clearLabel={t('core.action.clearSearch')}
                    testID={`${testID}.search`}
                  />
                </View>
              )}
              {!picks ? null : (
                <View style={[styles.kinds, alone || searches ? null : styles.kindsUnder]}>
                  <SegmentedControl
                    options={[
                      {
                        value: 'all',
                        label: tn('repair.attention.all'),
                        count: found(bands.flatMap((band) => band.rows)).length,
                      },
                      ...groups.map((group) => ({
                        value: group.section,
                        label: tn(ATTENTION_SECTION_COPY[group.section].title),
                        count: found(group.items).length,
                      })),
                    ]}
                    value={picked?.section ?? 'all'}
                    onChange={(next) => setKind(next === 'all' ? null : next)}
                    size="compact"
                    layout="scroll"
                    bleed
                    testID={`${testID}.kinds`}
                  />
                </View>
              )}
              {searching && shownRows.length === 0 ? (
                <EmptyState title={t('core.status.noMatches')} testID={`${testID}.noMatches`} />
              ) : picked === null && searching ? (
                <Rows style={bleedMargins(bleed)}>{shownRows.map(rankedRow)}</Rows>
              ) : picked === null ? (
                bands.map(({ band, rows }, n) => {
                  const section = `${testID}.band.${band}`;
                  const shown = expanded.has(section) ? rows : rows.slice(0, BAND_ROWS[band]);
                  return (
                    <Fragment key={band}>
                      <Section
                        first={n === 0 && (alone || picks)}
                        title={tn(ATTENTION_BAND_TITLE[band])}
                        count={rows.length}
                        testID={section}
                      >
                        <Rows style={bleedMargins(bleed)}>{shown.map(rankedRow)}</Rows>
                        {shown.length === rows.length ? null : (
                          <View style={styles.sectionActions}>
                            <TextButton
                              label={tn('repair.attention.seeAll', { count: rows.length })}
                              onPress={() => setExpanded(new Set(expanded).add(section))}
                              testID={`${section}.seeAll`}
                            />
                          </View>
                        )}
                      </Section>
                      {band === leading ? setupSection : null}
                    </Fragment>
                  );
                })
              ) : (
                <View style={styles.kind} testID={pickedSection}>
                  {checkAll.bulk.refused.length === 0 ? null : (
                    <Banner
                      variant="danger"
                      message={refusedMessage(checkAll.bulk.refused)}
                      actionLabel={t('core.action.close')}
                      onAction={checkAll.bulk.clear}
                      testID={`${pickedSection}.refused`}
                    />
                  )}
                  <Rows style={bleedMargins(bleed)}>
                    {shownRows.map((item) =>
                      item.section === 'list' ? null : (
                        <AttentionRow
                          key={rankedRowId(item)}
                          line={item.line}
                          freshId={isFlagged(item) ? item.flagged.conflictId : item.id}
                          onPress={opener(item)}
                          {...(isFlagged(item)
                            ? {
                                tick: ticking.tickOf(item.flagged.conflictId),
                                onTick: () => ticking.toggle(item.flagged.conflictId),
                              }
                            : {})}
                          testID={rowId(item, testID)}
                        />
                      ),
                    )}
                  </Rows>
                  {flagged.length < 2 || ticking.selecting ? null : (
                    <View style={styles.sectionActions}>
                      <View style={styles.end}>
                        <TextButton
                          label={tn('repair.attention.countChanges.checkAll')}
                          accessibilityLabel={tn('repair.attention.countChanges.checkAllAsk', {
                            count: flagged.length,
                          })}
                          onPress={() => setAskingAll({ section: pickedSection, rows: flagged })}
                          disabled={check.runner.busy || checkAll.bulk.busy}
                          testID={`${pickedSection}.checkAll`}
                        />
                      </View>
                    </View>
                  )}
                </View>
              )}
              {searching || atStore.length === 0 ? null : (
                // Worked on with hands at that store: said once, the rows muted and counted only.
                <Section
                  first={bands.length === 0 && alone}
                  title={tn('repair.attention.atStore')}
                  testID={`${testID}.atStore`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {atStore.map((list) => (
                      <CountRow
                        key={list.id}
                        label={list.line.what}
                        count={list.counted}
                        muted
                        onPress={undefined}
                        testID={`${testID}.list.${list.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {prices === null ? null : (
                <View style={styles.prices}>
                  <Icon
                    name={prices.status === 'loading' ? 'retry' : 'syncOffline'}
                    size={size.iconChip}
                    color={color.textMuted}
                  />
                  <Text style={styles.pricesText} testID={`${testID}.prices`}>
                    {pricesWaitText(prices)}
                  </Text>
                </View>
              )}
            </>
          );
        }}
      </QueryView>
    </AppShell>
  );
}

/** A record the server flagged, which can be marked checked. */
function isFlagged(item: RankedRow): item is Extract<AttentionItem, { flagged: FlaggedRow }> {
  return 'flagged' in item;
}

/** The testID of a kind's rows together, and of one of them. */
function sectionId(item: RankedRow, testID: string): string {
  return item.section === 'list'
    ? `${testID}.lists`
    : `${testID}.${ATTENTION_SECTION_COPY[item.section].id}s`;
}
function rowId(item: AttentionItem, testID: string): string {
  return `${testID}.${ATTENTION_SECTION_COPY[item.section].id}.${item.id}`;
}

/**
 * One row of Perlu dicek, whatever its kind (named over it among other kinds): what happened in bold with its value top-aligned
 * beside it, the reason under it, then what it is on, who and when on one muted line. The whole
 * row opens it.
 */
function AttentionRow({
  kind,
  line,
  freshId,
  onPress,
  tick = null,
  onTick,
  testID,
}: {
  /** Which kind of record it is, where rows of several kinds stand together. */
  readonly kind?: string | undefined;
  readonly line: AttentionLine;
  readonly freshId: string;
  readonly onPress: (() => void) | undefined;
  /** Ticked for a step on several rows; null where that is not offered. */
  readonly tick?: RowTick | undefined;
  readonly onTick?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <CoachedPressable
      testID={testID}
      accessibilityLabel={[kind ?? null, line.what, line.value, line.on, line.note, line.meta]
        .filter((part) => part !== null)
        .join(', ')}
      {...(onTick === undefined
        ? { accessibilityRole: 'button' as const, onPress }
        : tickPressProps(tick, line.what, onTick, () => onPress?.(), false))}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        bleedPadding(bleed),
        {
          backgroundColor: pressed
            ? color.surfaceAlt
            : tick === 'on'
              ? color.infoBg
              : color.surface,
        },
      ]}
    >
      <FreshGlow id={freshId} testID={`${testID}.fresh`} />
      <TickMark tick={tick} testID={`${testID}.tick`} />
      <View style={styles.rowBody}>
        {kind === undefined ? null : <Text style={styles.meta}>{kind}</Text>}
        <LineText line={line} testID={testID} />
      </View>
    </CoachedPressable>
  );
}

/**
 * A row's lines: what happened with its value, the reason in text colour where there is one, then
 * one muted line of what it is on, who and when, so the eye runs down titles and reasons only.
 */
function LineText({
  line,
  testID,
}: {
  readonly line: AttentionLine;
  readonly testID: string;
}): React.JSX.Element {
  // Wraps between its parts, never inside a name or a time, and who with when stay together.
  const context = [unbrokenParts(line.on ?? ''), unbrokenParts(line.meta, META_UNBROKEN)]
    .filter((part) => part !== '')
    .join('\u00A0· ');
  return (
    <>
      <View style={styles.first}>
        <Text
          style={[
            styles.what,
            line.what.length > LONG_NAME ? styles.whatLong : null,
            line.tone === 'warning' ? styles.warning : null,
          ]}
        >
          {line.what}
        </Text>
        {line.value === null ? null : (
          <Text
            style={[styles.value, line.tone === 'struck' ? styles.struck : null]}
            testID={`${testID}.value`}
          >
            {line.value}
          </Text>
        )}
      </View>
      {line.note === null ? null : line.noteChip !== undefined ? (
        <View style={styles.noteChip}>
          <Chip
            label={line.note}
            icon={line.noteChip === 'danger' ? 'warning' : 'clock'}
            tone={line.noteChip}
          />
        </View>
      ) : (
        <Text style={[styles.note, line.noteWarns === true && styles.noteWarns]}>{line.note}</Text>
      )}
      {context === '' ? null : <Text style={styles.meta}>{context}</Text>}
    </>
  );
}

/** A held person's changes, each what it was and when, in the order they were made. */
function HeldDetail({
  group,
  readAt,
  testID,
}: {
  readonly group: HeldWorkGroup;
  readonly readAt: number;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.heldList} testID={`${testID}.changes`}>
      {heldSections(group, readAt).map((section) => (
        <View key={section.subject ?? ''} style={styles.heldSection}>
          {section.heading === null ? null : (
            <Text style={styles.heldSubject}>{section.heading}</Text>
          )}
          {section.rows.map((row) => (
            <View key={row.id} style={styles.heldChange}>
              <View style={styles.heldText}>
                <Text style={styles.heldWhat}>{row.what}</Text>
                <Text style={styles.heldWhen}>
                  {[...(row.part === null ? [] : [row.part]), row.when].join(' · ')}
                </Text>
              </View>
              {row.amount === null ? null : <Text style={styles.heldAmount}>{row.amount}</Text>}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * A flagged record opened, under why it waits: what it is, its value, what it is on and why, then the facts the row has no room
 * for (when it was made against when it came in, or the count against what it should have been),
 * before it is marked checked.
 */
function FlaggedDetail({
  row,
  onZoom,
  cause,
  testID,
}: {
  readonly row: FlaggedRow;
  /** Opens the photo full screen; `at` picks one of a pair. */
  readonly onZoom: (at?: number) => void;
  /** A move into Rusak an owner has open: why it broke, changed by picking the other. */
  readonly cause: {
    readonly value: RusakCause | null;
    readonly onChange: (cause: RusakCause) => void;
  } | null;
  readonly testID: string;
}): React.JSX.Element {
  const { line } = row;
  return (
    <View style={styles.detail}>
      <View style={styles.detailLines}>
        <Text style={styles.part}>{line.what}</Text>
        {line.value === null ? null : (
          <Text style={[styles.detailValue, line.tone === 'struck' ? styles.struck : null]}>
            {line.value}
          </Text>
        )}
        {line.on === null ? null : <Text style={styles.on}>{line.on}</Text>}
        {line.note === null ? null : (
          <Text style={[styles.note, line.noteWarns === true && styles.noteWarns]}>
            {line.note}
          </Text>
        )}
      </View>
      {row.compare === undefined ? null : (
        // Side by side, so the eye goes from the phone as it was left to the phone handed back.
        <View style={styles.compare} testID={`${testID}.compare`}>
          {comparePhotos(row.compare).map((side, index) => (
            <View key={side.key} style={styles.compareSide}>
              <Text style={styles.photoLabel}>{side.label}</Text>
              {side.photo === null ? (
                <View style={[styles.comparePhoto, styles.compareMissing]}>
                  <Text style={styles.photoLabel}>
                    {tn('repair.attention.handoverPhoto.missing')}
                  </Text>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="imagebutton"
                  accessibilityLabel={side.label}
                  onPress={() => onZoom(index)}
                  style={styles.comparePhoto}
                  testID={`${testID}.compare.${side.key}`}
                >
                  <ComparePhoto photo={side.photo} testID={`${testID}.compare.${side.key}.image`} />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
      {row.photo === null ? null : (
        <View style={styles.photoBlock}>
          <Text style={styles.photoLabel}>{flaggedPhotoCopy(row).hint}</Text>
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel={flaggedPhotoCopy(row).label}
            onPress={() => onZoom()}
            style={styles.photo}
            testID={`${testID}.photo`}
          >
            <FlaggedPhoto photo={row.photo} testID={`${testID}.photoImage`} />
          </Pressable>
        </View>
      )}
      {cause === null ? null : (
        <RusakCausePicker
          value={cause.value}
          onChange={cause.onChange}
          testID={`${testID}.cause`}
        />
      )}
      <FactGrid>
        {row.facts.map((fact, n) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.fact.${String(n)}`}
          />
        ))}
      </FactGrid>
    </View>
  );
}

/**
 * A price under the margin opened: its price now, the part, what that costs now and the margin
 * left, then the facts (the price that keeps the margin among them) before it is answered.
 */
function MarginDetail({
  flag,
  onChangePart,
  testID,
}: {
  readonly flag: MarginFlag;
  readonly onChangePart: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.detail}>
      <View style={styles.detailLines}>
        <Text style={styles.part}>{flag.row.partName}</Text>
        <InlineAction
          action={
            <TextButton
              label={tn('repair.prices.margin.change')}
              onPress={onChangePart}
              testID={`${testID.replace(/\.open$/, '')}.change`}
            />
          }
        >
          <Text style={styles.on}>{partSource(flag.row.uses)}</Text>
        </InlineAction>
      </View>
      <FactGrid>
        {marginFacts(flag.row).map((fact, n) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.fact.${String(n)}`}
          />
        ))}
      </FactGrid>
    </View>
  );
}

/** The opened record's step, with the way to its servisan, supplier order or pay when it has one. */
function FlaggedActions({
  check,
  openOrder,
  openPay,
  openEntry,
  openRecord,
  openReport,
  openTicket,
  openLeads,
  testID,
}: {
  readonly check: React.JSX.Element;
  readonly openLeads: boolean;
  readonly openOrder: (() => void) | null;
  readonly openPay: (() => void) | null;
  readonly openEntry: (() => void) | null;
  readonly openRecord: { readonly label: string; readonly open: () => void } | null;
  readonly openReport: (() => void) | null;
  readonly openTicket: (() => void) | null;
  readonly testID: string;
}): React.JSX.Element {
  const open =
    openTicket !== null
      ? { label: tn('repair.attention.openTicket'), onPress: openTicket, id: 'openTicket' }
      : openOrder !== null
        ? { label: tn('repair.attention.orderOver.open'), onPress: openOrder, id: 'openOrder' }
        : openPay !== null
          ? { label: tn('repair.attention.openPay'), onPress: openPay, id: 'openPay' }
          : openEntry !== null
            ? { label: tn('repair.attention.openEntry'), onPress: openEntry, id: 'openEntry' }
            : openReport !== null
              ? {
                  label: tn('repair.attention.oftenFaulty.open'),
                  onPress: openReport,
                  id: 'openReport',
                }
              : openRecord !== null
                ? { label: openRecord.label, onPress: openRecord.open, id: 'openRecord' }
                : null;
  if (open === null) return check;
  const opens = (
    <Button
      label={open.label}
      variant={openLeads ? 'primary' : 'secondary'}
      onPress={open.onPress}
      testID={`${testID}.${open.id}`}
    />
  );
  // What leads takes the full width with the other under it. Side by side, "Tandai sudah dicek"
  // wraps even at the normal font size on a phone.
  return (
    <View style={styles.answers}>
      {openLeads ? opens : check}
      {openLeads ? check : opens}
    </View>
  );
}

/** The photo a flagged record is checked against, whole, hash-checked before it shows. */
function FlaggedPhoto({
  photo,
  testID,
}: {
  readonly photo: MediaRef | ThumbnailRef;
  readonly testID: string;
}): React.JSX.Element {
  const state = useRepairThumbnail('kind' in photo ? photo : capturedThumbnailRef(photo));
  return <ThumbnailView state={state} full testID={testID} />;
}

/** One of a pair of servisan photos, as the ticket shows its own. */
function ComparePhoto({
  photo,
  testID,
}: {
  readonly photo: ThumbnailRef | null;
  readonly testID: string;
}): React.JSX.Element {
  const state = useRepairThumbnail(photo);
  return <ThumbnailView state={state} full testID={testID} />;
}

/** What else waits, with how many: the number is the news, so it leads in weight. */
function CountRow({
  label,
  muted = false,
  count,
  onPress,
  testID,
}: {
  readonly label: string;
  /** Counted only, for work done elsewhere: label and number step back. */
  readonly muted?: boolean | undefined;
  readonly count: string;
  /** Absent: the count only reads (its list is not open from here). */
  readonly onPress: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <Pressable
      testID={testID}
      disabled={onPress === undefined}
      accessibilityRole={onPress === undefined ? 'text' : 'button'}
      accessibilityLabel={`${label}, ${count}`}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.countRow,
        bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <Text style={[styles.countLabel, muted && styles.mutedText]}>{label}</Text>
      <Text style={[styles.count, muted && styles.mutedText]} testID={`${testID}.count`}>
        {count}
      </Text>
    </Pressable>
  );
}

/**
 * The rows a band shows before "Lihat semua". Fewer of what waits on this person, so many small
 * requests do not push the largest loss off the first screens.
 */
const BAND_ROWS: Readonly<Record<AttentionBand, number>> = { waiting: 3, loss: 5, other: 5 };
/** From this many rows a search saves scrolling. */
const SEARCH_FROM = 6;
/** The steps of "Siapkan toko" shown while requests or records wait under them. */
const SETUP_ROWS = 3;

/** Who and when ("Budi Santoso · 19/07 15.00") stay on one line up to this long. */
const META_UNBROKEN = 32;

/**
 * A month of a monthly cost: how much it usually is, the month and its due day, with "Catat", which
 * opens Kas's store-cost form filled in, and for an owner "Lewati bulan ini" under it.
 */
function RecurringSheet({
  due,
  onRecord,
  onSkip,
  onClose,
  testID,
}: {
  readonly due: RecurringDue;
  readonly onRecord: (() => void) | undefined;
  readonly onSkip: (() => void) | undefined;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const copy = recurringDueCopy(due);
  return (
    <Sheet
      title={copy.title}
      subtitle={copy.month}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        onRecord === undefined && onSkip === undefined ? undefined : (
          <View style={styles.answers}>
            {onRecord === undefined ? null : (
              <Button
                label={tm('money.recurring.record')}
                onPress={onRecord}
                testID={`${testID}.record`}
              />
            )}
            {onSkip === undefined ? null : (
              <View style={styles.skip}>
                <TextButton
                  label={tm('money.recurring.skip')}
                  onPress={onSkip}
                  testID={`${testID}.skip`}
                />
              </View>
            )}
          </View>
        )
      }
      testID={testID}
    >
      <FactGrid>
        <Fact label={tm('money.recurring.amount')} value={copy.amount} />
        <Fact label={tm('money.recurring.dueLabel')} value={copy.dueDate} />
      </FactGrid>
    </Sheet>
  );
}

/**
 * Cash someone handed to the owner: how much, from whom and when, with the owner's answer. One
 * already answered "Belum" can still come, or be settled.
 */
function HandoverSheet({
  entry,
  onAnswer,
  onSettle,
  onClose,
  testID,
}: {
  readonly entry: MoneyEntryRow;
  readonly onAnswer: (outcome: PaymentCheckOutcome) => void;
  readonly onSettle: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const copy = handoverCopy(entry);
  return (
    <Sheet
      title={copy.title}
      subtitle={copy.status}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <ButtonRow>
          {copy.settles ? (
            <Button
              label={tm('money.handover.settle')}
              variant="secondary"
              onPress={onSettle}
              testID={`${testID}.settle`}
            />
          ) : null}
          {handoverAnswers(entry).map((outcome) => (
            <Button
              key={outcome}
              label={tm(HANDOVER_ANSWER_KEY[outcome])}
              variant={outcome === 'matched' ? 'primary' : 'secondary'}
              onPress={() => onAnswer(outcome)}
              testID={`${testID}.${outcome}`}
            />
          ))}
        </ButtonRow>
      }
      testID={testID}
    >
      <FactGrid>
        {copy.facts.map((fact) => (
          <Fact key={fact.label} label={fact.label} value={fact.value} />
        ))}
      </FactGrid>
    </Sheet>
  );
}

/** A name of more letters than this takes two lines or more beside its value. */
const LONG_NAME = 20;

const styles = StyleSheet.create({
  skip: { alignItems: 'center' },
  kinds: { marginBottom: space.md },
  search: { marginBottom: space.md },
  kindsUnder: { marginTop: space.lg },
  kind: { paddingTop: space.sm },
  placeSections: { paddingTop: space.md, paddingBottom: space.md },
  row: {
    flexDirection: 'row',
    minHeight: touch.rowMin,
    paddingVertical: space.md,
  },
  rowBody: { flex: 1, gap: space.xs },
  first: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: space.md,
    rowGap: space.xs,
  },
  what: { ...type.bodyBold, color: color.text, flex: 1 },
  // A long name keeps over half the row; a value that then has no room goes under it, at the end.
  whatLong: { minWidth: '58%' },
  warning: { color: color.warning },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  value: { ...type.bodyBold, color: color.text, ...numeric, marginLeft: 'auto' },
  // What it is on is context, muted; the reason after it is what the owner reads, in text colour.
  on: { ...type.bodySm, color: color.textMuted },
  note: { ...type.bodySm, color: color.text },
  noteWarns: { color: color.warning, fontWeight: '600' },
  noteChip: { flexDirection: 'row', marginTop: space.xs },
  meta: { ...type.caption, color: color.textMuted },
  // "Lihat semua" on the rows' left edge (past the button's own padding), "Tandai semua" at the
  // right end, so the two read as different kinds of step.
  sectionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: space.lg,
    marginTop: space.xs,
    marginHorizontal: -space.sm,
  },
  end: { marginLeft: 'auto' },
  detail: { gap: space.lg, marginBottom: space.lg },
  answers: { gap: space.sm },
  heldList: { gap: space.xl, paddingTop: space.sm },
  heldSection: { gap: space.sm },
  heldSubject: { ...type.bodySm, color: color.text, fontWeight: '600' },
  heldChange: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  heldText: { flex: 1, gap: space.xs },
  heldWhat: { ...type.bodySm, color: color.text },
  heldWhen: { ...type.caption, color: color.textMuted },
  heldAmount: { ...type.bodySm, color: color.text, fontWeight: '600', ...numeric },
  question: { ...type.bodySm, color: color.text },
  part: { ...type.bodyBold, color: color.text },
  detailLines: { gap: space.xs },
  detailValue: { ...type.heading, color: color.text, ...numeric },
  photoBlock: { gap: space.xs },
  photoLabel: { ...type.caption, color: color.textMuted },
  prices: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    columnGap: space.sm,
    paddingVertical: space.md,
  },
  pricesText: { ...type.caption, color: color.textMuted, flex: 1 },
  compare: { flexDirection: 'row', columnGap: space.sm },
  compareSide: { flex: 1, gap: space.xs },
  comparePhoto: {
    height: 220,
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  compareMissing: { alignItems: 'center', justifyContent: 'center', padding: space.sm },
  photo: {
    height: 320,
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  countRow: {
    minHeight: touch.min,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.md,
  },
  countLabel: { ...type.bodyBold, color: color.text, flex: 1 },
  // Counted only (work done on the store's own devices): it steps back from what opens.
  mutedText: { color: color.textMuted },
  // A list stands among the records, so it reads as one of them.
  count: { ...type.bodyBold, color: color.text, ...numeric },
});
