/**
 * Kas on the counter PC: the phone's board (money/screens/Kas.tsx) in a desktop layout over the
 * same reads (`useKasDay`). Hari ini shows the drawer and what came in on the left, and who still
 * owes or is owed on the right; Riwayat lists a day's records, where an owner cancels a payment.
 * Each task opens as a dialog over the page.
 */
import { formatDay, formatMoney, formatNumber, formatSignedMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  DayPicker,
  Card,
  ConfirmDialog,
  OverflowText,
  PageHeader,
  RollingText,
  SearchField,
  Section,
  StatePanel,
  Tabs,
  Segmented,
  type ColumnDef,
} from '@bolusi/ui-web';
import type { MediaRef } from '@bolusi/schemas';
import {
  ArrowDownUp,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  Inbox,
  ReceiptText,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { ActionError, overlayOpen, QueryPanel } from '../../screen-kit/desktop/index.js';
import { usePlaceOpen, type DocumentPrinter, type PlaceOpen } from '../../screen-kit/index.js';
import { cardsButtonLabel, useCardMachines } from '../card-settlement-form.js';
import { countsBlind, type CostPrefill } from '../cash-forms.js';
import type { KasOpenTarget } from '../kas.js';
import type { CountShift } from '../constants.js';
import { drawerTasks } from '../drawer-shift.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
  type RowsHow,
} from '../../screen-kit/table-view.js';
import { listDownload, type ListDownload } from '../../screen-kit/sheet.js';
import { moneySheet } from '../sheets.js';

import {
  cashOutLine,
  useOpenCashOuts,
  useRecordCashOut,
  useWithdrawCashOut,
  type CashOutRequest,
} from '../cash-out.js';

import { canPrintDay, useDayPrint } from '../day-summary.js';
import { historyEmptyKey, shiftDay, useDayRecords, WHOLE_DAY } from '../day-records.js';
import { APPROVAL_PERMISSION } from '../../approvals/constants.js';
import { drawerLabel } from '../drawers.js';
import { tm } from '../i18n.js';
import { ta } from '../../approvals/i18n.js';
import {
  accountLabel,
  countedLine,
  drawerStateText,
  shiftLabel,
  dayStart,
  differencesTitle,
  givesBack,
  owedBackNote,
  waitingDifference,
  factsLine,
  firstCountLine,
  historyLine,
  historyPlaceOptions,
  historyPlaces,
  keepsBooks,
  voidAbilities,
  voidable,
  voidLockText,
  voidKind,
  type NamedBalance,
  nothingInKey,
} from '../kas.js';
import { useDrawerDifferences, useKasDay } from '../kas-day.js';
import { turnedDownLines, useAskedAbout, useOnVoidDecided, useVoidRequests } from '../void-ask.js';
import { approvalByLine } from '../../approvals/copy.js';
import type { CashCountRow, DrawerRow, MoneyEntryRow, PaymentAccountRow } from '../queries.js';
import {
  BUILT_IN_CATEGORY_LISTS,
  entryLink,
  owedDetail,
  entryTime,
  targetOf,
  type DocumentOpener,
  type MoneyTarget,
} from '../kas.js';
import { useMoneyRuntime } from '../runtime.js';
import { checksCount, useMayCheckPayments, usePaymentChecks } from '../payment-checks.js';

import {
  CountCashDialog,
  MoveCashDialog,
  ReceiveDebtDialog,
  RefundDialog,
  SettleCountDialog,
  VoidPaymentDialog,
} from './KasDialogs.js';
import { KasPositions } from './KasPositions.js';
import { PaymentChecks } from './PaymentChecks.js';
import { ReceiptViewer } from './ReceiptViewer.js';
import { CardSettlementDialog } from './CardSettlement.js';
import { paperDate } from '../../screen-kit/paper-dates.js';

type KasTab = 'today' | 'history' | 'positions' | 'checks';

type Task =
  | { readonly kind: 'count'; readonly shift?: CountShift | undefined }
  | { readonly kind: 'cards' }
  | { readonly kind: 'move'; readonly prefill?: CostPrefill | undefined }
  | {
      readonly kind: 'settle';
      readonly count: CashCountRow;
      readonly drawer?: DrawerRow | undefined;
    }
  | { readonly kind: 'receive'; readonly balance: NamedBalance }
  | { readonly kind: 'refund'; readonly target: MoneyTarget }
  | {
      readonly kind: 'void';
      readonly entry: MoneyEntryRow;
      /** Those of the list it was opened from; the day's own for one another place opened. */
      readonly accounts?: readonly PaymentAccountRow[] | undefined;
    };

export interface KasPageProps {
  readonly now: () => number;
  /** Another place asks to open a step here. */
  readonly open?: PlaceOpen<KasOpenTarget> | null | undefined;
  /**
   * Another store's Kas, opened from this PC (a store visit): its payments to check and where its
   * money sits, nothing of a drawer, which is worked on that store's own devices.
   */
  readonly visiting?: boolean | undefined;
  /** Opens on where the money sits (a Beranda money card), not the day of a drawer. */
  readonly onPositions?: boolean | undefined;
  /** Opens the servisan or sale a Riwayat record was for, where this PC can show it. */
  readonly openDocument?: DocumentOpener | undefined;
  /** Carts still at Jual on this PC, named at Tutup kas. */
  readonly cartsLeft?: number | undefined;
  /** Opens Jual, where the carts are; absent where this place cannot. */
  readonly onOpenSell?: (() => void) | undefined;
  /** What the store owed and was owed before Bolusi, under where the money sits (owners). */
  readonly beforeBolusi?: ReactNode;
  /** That part comes first there, for someone who came to fill it in ("Siapkan toko"). */
  readonly beforeBolusiFirst?: boolean | undefined;
  /** Prints a counted day; null where this PC cannot print. */
  readonly printer?: DocumentPrinter | null | undefined;
}

export function KasPage({
  now,
  printer = null,
  open,
  visiting = false,
  onPositions = false,
  openDocument,
  cartsLeft = 0,
  onOpenSell,
  beforeBolusi,
  beforeBolusiFirst = false,
}: KasPageProps): React.JSX.Element {
  const day = useKasDay(now);
  const { may } = day;
  const runtime = useMoneyRuntime();
  const [picked, setTab] = useState<KasTab>(onPositions ? 'positions' : 'today');
  const [task, setTask] = useState<Task | null>(null);
  // The record another place opened to be read, picked out in Riwayat.
  const [reading, setReading] = useState<MoneyEntryRow | null>(null);
  usePlaceOpen(open, (target) => {
    if (target.kind === 'history') {
      setHistoryDay(null);
      setTab('history');
      return;
    }
    if (target.kind !== 'record') {
      setTask(target);
      return;
    }
    const day = dayStart(target.entry.createdAt);
    setHistoryDay(day >= dayStart(now()) ? null : day);
    setReading(target.entry);
    setTab('history');
  });
  // The day Riwayat shows; null for today, so a page left open overnight moves on with the clock.
  const [historyDay, setHistoryDay] = useState<number | null>(null);
  const close = (): void => setTask(null);
  const count = (shift: CountShift): void => setTask({ kind: 'count', shift });
  /** A refund or lower bill asked of an owner; its answer shows here if it is no. */
  const asked = (): void => {
    setNoticeEntryId(null);
    close();
    setNotice(ta('approvals.done.asked'));
  };
  // Said once an owner has been asked for something: a cancel, a refund or a lower bill.
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeEntryId, setNoticeEntryId] = useState<string | null>(null);
  // Once an owner answers that ask, its notice goes rather than sit above the answer.
  useOnVoidDecided(notice === null ? null : noticeEntryId, () => setNotice(null));
  // Cancels this person asked for that an owner turned down today, until closed.
  const asks = useVoidRequests();
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const about = useAskedAbout(asks.turnedDown);
  const turnedDown = turnedDownLines(asks, dayStart(now()), about).filter(
    (line) => !seen.has(line.id),
  );
  const machines = useCardMachines();
  // An owner's Cocokkan mutasi, with how many still wait on its tab.
  const mayCheck = useMayCheckPayments();
  const checks = usePaymentChecks(1, 0);
  const toCheck = checks.status === 'ready' ? checksCount(checks.data, dayStart(now())) : null;
  // A visit has no day of a drawer: it opens on the statement check, or where the money sits (with
  // the drawers' differences to settle). Its records stay, where a cash move is cancelled.
  const tab: KasTab = visiting && picked === 'today' ? (mayCheck ? 'checks' : 'positions') : picked;
  const atDrawer = !visiting && tab !== 'positions' && tab !== 'checks';
  const moves = may.move && atDrawer;
  const counts = may.count && atDrawer;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const kind =
        event.key === 'F2' && moves ? 'move' : event.key === 'F3' && counts ? 'count' : null;
      if (kind === null || overlayOpen()) return;
      event.preventDefault();
      setTask({ kind });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [moves, counts]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="money.desk.kas">
      <PageHeader
        title={tm('money.kas.title')}
        // The day's cash tasks belong to Hari ini and Riwayat, not beside the statement check.
        actions={
          <>
            {/* Posisi kas spans every drawer, and Cocokkan mutasi is the statement: one drawer's actions stay on its own tabs. */}
            {moves ? (
              <Button
                label={tm('money.kas.move')}
                icon={ArrowDownUp}
                shortcut="F2"
                onClick={() => setTask({ kind: 'move' })}
                data-testid="money.desk.kas.move"
              />
            ) : null}
            {machines.length > 0 && !visiting && tab !== 'positions' && tab !== 'checks' ? (
              <Button
                label={cardsButtonLabel(machines)}
                icon={CreditCard}
                onClick={() => setTask({ kind: 'cards' })}
                data-testid="money.desk.kas.cards"
              />
            ) : null}
            {counts && day.state !== null ? (
              // Once today is closed the count is a recount, and nothing on the page leads.
              <Button
                label={tm(shiftLabel(day.state, drawerTasks(day.state).lead))}
                variant={day.state.kind === 'closed' ? 'secondary' : 'primary'}
                shortcut="F3"
                onClick={() => count(drawerTasks(day.state!).lead)}
                data-testid="money.desk.kas.count"
              />
            ) : null}
          </>
        }
      />
      {turnedDown.map((line) => (
        <div
          key={line.id}
          className="px-6 pb-3"
          data-testid={`money.desk.kas.turnedDown.${line.id}`}
        >
          <Banner
            tone="warning"
            message={line.text}
            onDismiss={() => setSeen((ids) => new Set([...ids, line.id]))}
            dismissLabel={t('core.action.close')}
          />
        </div>
      ))}
      {notice === null ? null : (
        <div className="px-6 pb-3">
          <Banner
            tone="success"
            message={notice}
            onDismiss={() => setNotice(null)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {may.read ? (
        <div className="px-6">
          <Tabs
            items={[
              ...(visiting ? [] : [{ value: 'today' as const, label: tm('money.history.today') }]),
              { value: 'history' as const, label: tm('money.history.open') },
              { value: 'positions', label: tm('money.positions.open') },
              ...(mayCheck
                ? [
                    {
                      value: 'checks' as const,
                      label: tm('money.checks.title'),
                      ...(toCheck === null || toCheck.open === 0 ? {} : { count: toCheck.open }),
                    },
                  ]
                : []),
            ]}
            value={tab}
            onChange={(next) => {
              setReading(null);
              setTab(next);
            }}
            label={tm('money.kas.title')}
            testId="money.desk.kas.tabs"
          />
        </div>
      ) : null}
      {tab === 'checks' && mayCheck ? (
        <PaymentChecks
          now={now}
          openDocument={openDocument}
          onVoid={(entry, accounts) => setTask({ kind: 'void', entry, accounts })}
        />
      ) : tab === 'positions' && may.read ? (
        <>
          {visiting ? (
            <VisitDifferences
              onSettle={(count, drawer) => setTask({ kind: 'settle', count, drawer })}
            />
          ) : null}
          <KasPositions
            now={now}
            books={!visiting && keepsBooks(runtime)}
            beforeBolusi={visiting ? undefined : beforeBolusi}
            beforeBolusiFirst={beforeBolusiFirst}
          />
        </>
      ) : tab === 'history' && may.read ? (
        <History
          key={reading?.id ?? 'day'}
          now={now}
          reading={reading}
          day={historyDay}
          onDay={setHistoryDay}
          printer={printer}
          onVoid={(entry, accounts) => setTask({ kind: 'void', entry, accounts })}
          openDocument={openDocument}
        />
      ) : (
        <Today
          day={day}
          onSettle={(count, drawer) => setTask({ kind: 'settle', count, drawer })}
          onCount={count}
          onReceive={(balance) => setTask({ kind: 'receive', balance })}
          onRefund={(balance) => setTask({ kind: 'refund', target: targetOf(balance) })}
        />
      )}

      {task?.kind === 'count' ? (
        <CountCashDialog
          shift={task.shift}
          onDone={close}
          onClose={close}
          now={now}
          cartsLeft={cartsLeft}
          onOpenSell={onOpenSell}
          onOpenCards={() => setTask({ kind: 'cards' })}
        />
      ) : null}
      {task?.kind === 'cards' ? <CardSettlementDialog onDone={close} onClose={close} /> : null}
      {task?.kind === 'move' ? (
        <MoveCashDialog onDone={close} onClose={close} prefill={task.prefill} />
      ) : null}
      {task?.kind === 'settle' ? (
        <SettleCountDialog count={task.count} drawer={task.drawer} onDone={close} onClose={close} />
      ) : null}
      {task?.kind === 'receive' ? (
        <ReceiveDebtDialog
          balances={[task.balance]}
          onDone={close}
          onAsked={asked}
          onClose={close}
        />
      ) : null}
      {task?.kind === 'refund' ? (
        <RefundDialog target={task.target} onDone={close} onAsked={asked} onClose={close} />
      ) : null}
      {task?.kind === 'void' ? (
        <VoidPaymentDialog
          entry={task.entry}
          accounts={task.accounts ?? day.accounts}
          onDone={close}
          onAsked={() => {
            setNoticeEntryId(task.entry.id);
            close();
            setNotice(ta('approvals.done.asked'));
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

/**
 * One count's difference waiting to be settled, as Belum lunas lays a row out: who it is about on the
 * start side (the drawer, beside another drawer's, else who counted), the amount, then the action.
 */
function DifferenceLine({
  count,
  drawerName,
  own,
  maySettle,
  onSettle,
}: {
  readonly count: CashCountRow;
  readonly drawerName: string | null;
  /** This PC's own drawer's count. */
  readonly own: boolean;
  readonly maySettle: boolean;
  readonly onSettle: () => void;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const testId = `money.desk.kas.difference.${count.id}`;
  const counter = runtime.nameOf(count.countedBy);
  const waiting = waitingDifference(count, countsBlind(runtime));
  return (
    // The label, amount and action share the first line; the facts run under the label and amount,
    // so they don't wrap in a narrow column beside the amount (as `Line` lays it out).
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-4 border-b border-border py-2 first:pt-0 last:border-b-0 last:pb-0"
      data-testid={testId}
    >
      <span
        className="col-start-1 row-start-1 break-words text-body text-text"
        data-testid={`${testId}.label`}
      >
        {drawerName ?? counter ?? differencesTitle([count], countsBlind(runtime))}
      </span>
      <span
        className={[
          'tabular col-start-2 row-start-1 text-right text-body font-semibold',
          waiting.tone === 'danger' ? 'text-danger' : 'text-text',
        ].join(' ')}
        data-testid={`${testId}.value`}
      >
        {waiting.text}
      </span>
      <div className="col-start-3 row-span-3 row-start-1">
        {maySettle ? (
          <Button
            label={tm('money.kas.settle')}
            size="sm"
            onClick={onSettle}
            data-testid={own ? 'money.desk.kas.settle' : `${testId}.settle`}
          />
        ) : (
          <span className="text-small text-text-muted">{tm('money.kas.waitingOwner')}</span>
        )}
      </div>
      <span className="col-span-2 col-start-1 row-start-2 break-words text-small text-text-muted">
        {countedLine(count.countedAt, drawerName === null ? null : counter)}
      </span>
      {/* A recount's first figure on a line of its own, never part of the facts. */}
      {count.firstCounted === null ? null : (
        <span
          className="col-span-2 col-start-1 row-start-3 text-small text-text-muted"
          data-testid={`${testId}.firstCounted`}
        >
          {firstCountLine(count.firstCounted)}
        </span>
      )}
    </div>
  );
}

/**
 * On a store visit, every drawer's counted difference waiting to be settled, above where the money
 * sits: settling one is the owner's decision, made from here; each line names its drawer.
 */
function VisitDifferences({
  onSettle,
}: {
  readonly onSettle: (count: CashCountRow, drawer: DrawerRow) => void;
}): React.JSX.Element | null {
  const differences = useDrawerDifferences(null);
  if (differences.length === 0) return null;
  return (
    <div className="max-w-[calc(64rem+3rem)] px-6 pt-4">
      <Section
        title={differencesTitle(
          differences.map(({ count }) => count),
          false,
        )}
        testId="money.desk.kas.differences"
      >
        <Card>
          {differences.map(({ drawer, count }) => (
            <DifferenceLine
              key={count.id}
              count={count}
              drawerName={drawerLabel(drawer)}
              own={false}
              maySettle
              onSettle={() => onSettle(count, drawer)}
            />
          ))}
        </Card>
      </Section>
    </div>
  );
}

// ── Hari ini ───────────────────────────────────────────────────────────────────────────────────

function Today({
  day,
  onSettle,
  onCount,
  onReceive,
  onRefund,
}: {
  readonly day: ReturnType<typeof useKasDay>;
  /** `drawer` names another drawer than this device's. */
  readonly onSettle: (count: CashCountRow, drawer?: DrawerRow) => void;
  /** Counts the drawer another way than the button on top does. */
  readonly onCount: (shift: CountShift) => void;
  readonly onReceive: (balance: NamedBalance) => void;
  readonly onRefund: (balance: NamedBalance) => void;
}): React.JSX.Element {
  const { drawerQuery, drawer, accounts, entriesReady, moneyIn, moves, open, difference, state } =
    day;
  const other = state === null ? null : drawerTasks(state).other;
  const runtime = useMoneyRuntime();
  const { may } = day;
  const testId = 'money.desk.kas';
  // The page is this drawer's, so its cash reads plain "Tunai" even where the store keeps several.
  const thisDrawer = day.drawers.filter((row) => row.ref === day.cash.ref);
  // A total under a single line repeats it.
  const totalled = moneyIn.methods.length + (moneyIn.refunded === 0 ? 0 : 1) > 1;

  return (
    <div className="min-h-0 flex-1 scroll-pane-6 py-6 @container" data-testid={`${testId}.today`}>
      <div className="grid w-full max-w-7xl grid-cols-1 items-start gap-6 @[900px]:grid-cols-2">
        {/* The drawer and what changed it on the start side; what came in and what customers owe
            on the end side. Both open with a section title, so they start level, and the grid keeps
            the page title's left edge. */}
        <div className="flex min-w-0 flex-col gap-6">
          {/* The drawer this PC takes cash into, switched here when this person uses several. */}
          <Section title={tm('money.kas.drawer')} testId={`${testId}.drawerSection`}>
            {day.cash.several ? (
              <Segmented
                label={tm('money.drawer.pick')}
                size="sm"
                options={day.cash.drawers.map((row) => ({
                  value: row.ref,
                  label: drawerLabel(row),
                }))}
                value={day.cash.current?.ref ?? null}
                onChange={day.cash.choose}
                testId={`${testId}.drawers`}
              />
            ) : null}
            <QueryPanel query={drawerQuery} onRetry={day.retry}>
              {() =>
                drawer === null ? null : (
                  <Card testId={`${testId}.drawer`}>
                    {may.seeExpected ? (
                      <>
                        <p className="text-body text-text-muted">{tm('money.kas.expected')}</p>
                        <p
                          className="tabular mt-1 text-display font-bold text-text"
                          data-testid={`${testId}.expected`}
                        >
                          <RollingText value={drawer.expected}>
                            {formatMoney(drawer.expected)}
                          </RollingText>
                        </p>
                      </>
                    ) : null}
                    {/* A blind count shows no figure: whether the drawer is counted leads instead. */}
                    <div className="flex items-center justify-between gap-3">
                      <p
                        className={
                          may.seeExpected
                            ? 'mt-1 text-body text-text-muted'
                            : 'text-heading font-semibold text-text'
                        }
                        data-testid={`${testId}.lastCount`}
                      >
                        {state === null ? null : drawerStateText(state, runtime.nameOf, Date.now())}
                      </p>
                      {/* The count it does not wait for ("Ganti kasir") stays a quiet word beside it. */}
                      {may.count && state !== null && other !== null ? (
                        <Button
                          label={tm(shiftLabel(state, other))}
                          size="sm"
                          // A drawer never opened today still can be: that is a step, not an aside.
                          variant={state.kind === 'unopened' ? 'secondary' : 'text'}
                          edge={state.kind === 'unopened' ? undefined : 'end'}
                          onClick={() => onCount(other)}
                          data-testid={`money.desk.kas.count.${other}`}
                        />
                      ) : null}
                    </div>
                  </Card>
                )
              }
            </QueryPanel>
          </Section>

          <CashOutRequests />

          {difference === null && day.otherDifferences.length === 0 ? null : (
            <Section
              title={differencesTitle(
                [
                  ...(difference === null ? [] : [difference]),
                  ...day.otherDifferences.map(({ count }) => count),
                ],
                !may.seeExpected,
              )}
              testId={`${testId}.differences`}
            >
              <Card>
                {difference === null ? null : (
                  <DifferenceLine
                    count={difference}
                    // Beside another drawer's, each line names its drawer.
                    drawerName={
                      day.otherDifferences.length > 0 && day.cash.current !== null
                        ? drawerLabel(day.cash.current)
                        : null
                    }
                    own
                    maySettle={may.settle}
                    onSettle={() => onSettle(difference)}
                  />
                )}
                {/* Other drawers' counts wait too: settled here, this PC's drawer stays its own. */}
                {day.otherDifferences.map(({ drawer: other, count }) => (
                  <DifferenceLine
                    key={count.id}
                    count={count}
                    drawerName={drawerLabel(other)}
                    own={false}
                    maySettle={may.settle}
                    onSettle={() => onSettle(count, other)}
                  />
                ))}
              </Card>
            </Section>
          )}
          {moves.length === 0 ? null : (
            <Section title={tm('money.kas.movesToday')} testId={`${testId}.moves`}>
              <Card>
                {moves.map(({ entry, label, about, delta }) => (
                  <Line
                    key={entry.id}
                    label={factsLine([tm(label), about])}
                    detail={factsLine([entryTime(entry), entry.reason])}
                    value={delta === null ? '' : formatSignedMoney(delta)}
                    testId={`${testId}.moves.${entry.id}`}
                  />
                ))}
              </Card>
            </Section>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {/* Today's takings add up to what should be in the drawer: not for a blind count. */}
          {entriesReady && may.seeExpected ? (
            <Section title={tm('money.kas.inToday')} testId={`${testId}.in`}>
              <Card>
                {moneyIn.methods.length === 0 && moneyIn.refunded === 0 ? (
                  <p className="text-body text-text-muted">{tm(nothingInKey(day.drawers))}</p>
                ) : (
                  <>
                    {moneyIn.methods.map((method) => (
                      <Line
                        key={method.account}
                        label={accountLabel(method.account, accounts, thisDrawer)}
                        value={formatMoney(method.amount)}
                        testId={`${testId}.in.${method.account}`}
                      />
                    ))}
                    {moneyIn.refunded === 0 ? null : (
                      <Line
                        label={tm('money.kas.refunded')}
                        value={formatMoney(-moneyIn.refunded)}
                        testId={`${testId}.in.refunded`}
                      />
                    )}
                    {totalled ? (
                      <Line
                        label={tm('money.kas.total')}
                        value={formatMoney(moneyIn.total)}
                        strong
                        testId={`${testId}.in.total`}
                      />
                    ) : null}
                  </>
                )}
              </Card>
            </Section>
          ) : null}
          <Section title={tm('money.kas.owed')} testId={`${testId}.owed`}>
            <Card>
              {open.owed.length === 0 ? (
                <p className="text-body text-text-muted">{tm('money.kas.nothingOwed')}</p>
              ) : (
                open.owed.map((row) => (
                  <Line
                    key={row.documentId}
                    label={row.customer ?? row.documentLabel}
                    detail={owedDetail(row)}
                    value={formatMoney(row.balance)}
                    action={
                      may.receive ? (
                        <Button
                          label={tm('money.kas.receive')}
                          size="sm"
                          onClick={() => onReceive(row)}
                          data-testid={`${testId}.owed.${row.documentId}.receive`}
                        />
                      ) : undefined
                    }
                    testId={`${testId}.owed.${row.documentId}`}
                  />
                ))
              )}
            </Card>
          </Section>
          {open.owedBack.length === 0 ? null : (
            <Section
              title={tm('money.kas.owedBack')}
              note={givesBack(open.owedBack) ? tm('money.kas.owedBackHint') : null}
              testId={`${testId}.owedBack`}
            >
              <Card>
                {open.owedBack.map((row) => (
                  <Line
                    key={row.documentId}
                    label={row.customer ?? row.documentLabel}
                    detail={row.customer === null ? undefined : row.documentLabel}
                    warning={owedBackNote(row)}
                    value={formatMoney(-row.balance)}
                    action={
                      may.receive && (row.awaiting === null || may.refund) ? (
                        <Button
                          label={tm('money.refund.action')}
                          size="sm"
                          onClick={() => onRefund(row)}
                          data-testid={`${testId}.owedBack.${row.documentId}.refund`}
                        />
                      ) : undefined
                    }
                    testId={`${testId}.owedBack.${row.documentId}`}
                  />
                ))}
              </Card>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

/** A label (and a line under it) left, its amount right, and the one action on it. */
function Line({
  label,
  detail,
  warning = null,
  value,
  strong = false,
  action,
  testId,
}: {
  readonly label: string;
  readonly detail?: string | undefined;
  /** What to look at before acting on it, on a line of its own; null for nothing. */
  readonly warning?: string | null | undefined;
  readonly value: string;
  readonly strong?: boolean | undefined;
  readonly action?: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  // The label and amount share the first line; the detail runs under both, so its facts don't wrap
  // in a narrow column beside a one-line amount.
  return (
    <div
      className={[
        'grid min-h-11 grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-4 py-2',
        strong ? 'pt-3' : 'border-b border-border last:border-b-0',
      ].join(' ')}
      data-testid={testId}
    >
      <span
        className={[
          'col-start-1 row-start-1',
          strong ? 'text-body font-semibold text-text' : 'break-words text-body text-text',
        ].join(' ')}
      >
        {label}
      </span>
      {/* Read in the order label, detail, amount; drawn with the detail on the second line. */}
      {detail === undefined || detail === '' ? null : (
        <span
          className={`row-start-2 break-words text-small text-text-muted ${action === undefined ? 'col-span-3' : 'col-span-2'}`}
        >
          {detail}
        </span>
      )}
      {warning === null ? null : (
        <span
          className="col-span-3 row-start-3 break-words text-small font-semibold text-warning"
          data-testid={`${testId}.warning`}
        >
          {warning}
        </span>
      )}
      <span
        // With no action the amount ends on the row's own edge, not a gap short of it.
        className={`tabular col-start-2 row-start-1 whitespace-nowrap text-right text-body font-semibold text-text ${action === undefined ? 'col-span-2' : ''}`}
        data-testid={`${testId}.value`}
      >
        {value}
      </span>
      {action === undefined ? null : (
        // Level with both lines, so its height never parts the detail from its label.
        <div className="col-start-3 row-span-2 row-start-1 flex justify-end self-center">
          {action}
        </div>
      )}
    </div>
  );
}

// ── Riwayat ────────────────────────────────────────────────────────────────────────────────────

interface HistoryFacets {
  /** What the records are, by the label Riwayat gives them. */
  readonly kinds: readonly string[];
  /** Who recorded them. */
  readonly staff: readonly string[];
  /** The drawers and accounts the money went through (`historyPlaces`). */
  readonly methods: readonly string[];
}

const NO_HISTORY_FACETS: HistoryFacets = { kinds: [], staff: [], methods: [] };
const HISTORY_SORTABLE = ['time', 'amount'] as const;

function History({
  now,
  printer,
  reading,
  day: chosen,
  onDay,
  onVoid,
  openDocument,
}: {
  readonly now: () => number;
  readonly printer: DocumentPrinter | null;
  /** The record to pick out, alone under its amount as the search until that is cleared. */
  readonly reading: MoneyEntryRow | null;
  readonly day: number | null;
  readonly onDay: (day: number | null) => void;
  readonly onVoid: (entry: MoneyEntryRow, accounts: readonly PaymentAccountRow[]) => void;
  readonly openDocument: DocumentOpener | undefined;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const asks = useVoidRequests();
  const waiting = asks.waiting;
  const can = voidAbilities(
    (id) => runtime.hasPermission(id),
    (id) => runtime.limitOf(id),
    runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
  );
  const mayVoid = can.payments || can.askPayments || can.cashMoves;
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<string | null>(reading?.id ?? null);
  // The store cost whose receipt photo is open.
  const [receipt, setReceipt] = useState<MediaRef | null>(null);
  const paper = useDayPrint(printer, now);
  const today = dayStart(now());
  const day = chosen ?? today;
  // The whole day is read at once (a store's day is hundreds of records at most), so the table
  // searches, filters, sorts and pages all of it.
  const records = useDayRecords(day, WHOLE_DAY, nonce);
  const loaded = records.status === 'ready' ? records.data : null;
  const testId = 'money.desk.history';
  const [view, setView] = useTableView('money.history', () => tableView(NO_HISTORY_FACETS), {
    sortable: HISTORY_SORTABLE,
  });
  const synonyms = useShopSynonyms();
  useEffect(() => {
    if (reading === null) return;
    setView({ ...tableView(NO_HISTORY_FACETS), text: formatNumber(reading.amount) });
    // Once, as it opens: what the person searches after is theirs.
  }, [reading]);

  const goTo = (next: number): void => {
    setSelected(null);
    // Another day's records: the same filters, from its first page.
    setView(changeView(view, {}));
    onDay(next >= today ? null : next);
  };

  // Each record as Riwayat reads it, worked out once for its cells, its search and its filters.
  const lines = useMemo(
    () =>
      new Map(
        (loaded?.rows ?? []).map((entry) => [
          entry.id,
          historyLine(
            entry,
            loaded?.accounts ?? [],
            loaded?.drawers ?? [],
            loaded?.categories ?? BUILT_IN_CATEGORY_LISTS,
            loaded?.parties.get(entry.id)?.name ?? null,
          ),
        ]),
      ),
    [loaded],
  );
  const lineOf = (entry: MoneyEntryRow) =>
    lines.get(entry.id) ?? historyLine(entry, [], [], BUILT_IN_CATEGORY_LISTS);
  const how: RowsHow<MoneyEntryRow, HistoryFacets> = {
    id: (entry) => entry.id,
    document: (entry) => {
      const line = lineOf(entry);
      return {
        text: [tm(line.label), ...line.details, line.difference?.text ?? '', entry.createdByName],
        numbers: [String(entry.amount)],
        codes: [entry.documentLabel, entry.reference],
      };
    },
    matches: (entry, facets) =>
      (facets.kinds.length === 0 || facets.kinds.includes(lineOf(entry).label)) &&
      (facets.staff.length === 0 || facets.staff.includes(entry.createdBy)) &&
      (facets.methods.length === 0 ||
        historyPlaces(entry).some((place) => facets.methods.includes(place))),
    value: (entry, column) => (column === 'amount' ? entry.amount : entry.createdAt),
  };
  const shown = useMemo(
    () => viewRows(loaded?.rows ?? [], view, how, synonyms),
    // `how` reads `lines`.
    [loaded, view, lines, synonyms],
  );
  // The day's records the search and filters let through, on all pages.
  const download: ListDownload = listDownload(
    moneySheet(`${tm('money.history.title')} · ${paperDate(day)}`, lineOf),
    () => Promise.resolve(viewRows(loaded?.rows ?? [], everyRow(view), how, synonyms).rows),
  );
  const kindOptions = [...new Set([...lines.values()].map((line) => line.label))]
    .map((label) => ({ value: label, label: tm(label) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'id'));
  const staffOptions = [
    ...new Map((loaded?.rows ?? []).map((entry) => [entry.createdBy, entry.createdByName ?? '–'])),
  ].map(([value, label]) => ({ value, label }));
  const methodOptions = historyPlaceOptions(
    loaded?.rows ?? [],
    loaded?.accounts ?? [],
    loaded?.drawers ?? [],
  );
  const setFacets = (patch: Partial<HistoryFacets>): void =>
    setView(changeView(view, { facets: { ...view.facets, ...patch } }));

  const columns = useMemo((): ColumnDef<MoneyEntryRow, unknown>[] => {
    // An owner said no to this person's ask: said on the record, which can be asked about again.
    const turnedDownOf = (entry: MoneyEntryRow) =>
      entry.voidedAt === null && !asks.waiting.has(entry.id)
        ? asks.rejected.get(entry.id)
        : undefined;
    const accounts = loaded?.accounts ?? [];
    return [
      {
        id: 'time',
        accessorFn: (row) => row.createdAt,
        header: tm('money.history.col.time'),
        meta: { track: '72px' },
        cell: ({ row: { original: entry } }) => (
          <span className="tabular text-body text-text-muted">{entryTime(entry) ?? '–'}</span>
        ),
      },
      {
        id: 'record',
        header: tm('money.history.col.record'),
        enableSorting: false,
        // The only flexible column, and its facts are a sentence: it takes the row's room before
        // a fact is cut short.
        meta: { track: 'minmax(240px, 6fr)' },
        cell: ({ row: { original: entry } }) => {
          const line = lineOf(entry);
          const link = entryLink(entry, loaded?.parties.get(entry.id), openDocument);
          return (
            <span className="block min-w-0">
              {/* The receipt sits beside what the record is, never on a line of its own. */}
              <span className="flex min-w-0 items-center gap-2">
                <span className={line.voided ? 'text-body text-text-muted' : 'text-body text-text'}>
                  {tm(line.label)}
                </span>
                {/* How far a count was off, in bold words beside what the record is: the row keeps
                    its height and the eye lands on it. */}
                {line.difference === null ? null : (
                  <span
                    className={`whitespace-nowrap text-small font-semibold ${{ danger: 'text-danger', warning: 'text-warning', text: 'text-text-muted' }[line.difference.tone]}`}
                    data-testid={`${testId}.difference.${entry.id}`}
                  >
                    {line.difference.text}
                  </span>
                )}
                {entry.receipt === null ? null : (
                  <Button
                    label={tm('money.history.receipt')}
                    icon={ReceiptText}
                    variant="text"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      setReceipt(entry.receipt);
                    }}
                    data-testid={`${testId}.receipt.${entry.id}`}
                  />
                )}
                {link === null ? null : (
                  <Button
                    label={link.label}
                    aria-label={tm('money.history.openDocument', { label: link.label })}
                    variant="text"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      link.open();
                    }}
                    data-testid={`${testId}.document.${entry.id}`}
                  />
                )}
              </span>
              {line.details.length === 0 ? null : (
                <OverflowText
                  text={[
                    // What the link above names is said once.
                    ...line.details.filter((fact) => fact !== link?.label),
                    ...(turnedDownOf(entry) === undefined
                      ? []
                      : [approvalByLine(turnedDownOf(entry)!)]),
                  ].join(' · ')}
                  className="text-small text-text-muted"
                />
              )}
              {selected !== entry.id || voidLockText(entry, can) === null ? null : (
                <span
                  className="block text-small text-text-muted"
                  data-testid={`${testId}.locked.${entry.id}`}
                >
                  {voidLockText(entry, can)}
                </span>
              )}
              {/* A recount's first figure on a line of its own, never part of the facts. */}
              {line.firstCount === null ? null : (
                <span
                  className="block text-small text-text-muted"
                  data-testid={`${testId}.firstCounted.${entry.id}`}
                >
                  {line.firstCount}
                </span>
              )}
            </span>
          );
        },
      },
      // Before the amount, so the figures end at the table's edge.
      ...(mayVoid
        ? [
            {
              id: 'action',
              header: '',
              enableSorting: false,
              // Wide enough for a cancel button or, once asked, "Menunggu persetujuan" on one line.
              meta: { track: '176px', align: 'end' as const },
              cell: ({ row: { original: entry } }: { row: { original: MoneyEntryRow } }) =>
                waiting.has(entry.id) && entry.voidedAt === null ? (
                  <span
                    className="whitespace-nowrap text-small text-text-muted"
                    data-testid={`${testId}.waiting.${entry.id}`}
                  >
                    {tm('money.void.waiting')}
                  </span>
                ) : // Offered on the chosen row only: a red cancel down every row shouted over the
                // records. A double click or Enter on any row opens it too.
                selected === entry.id && voidable(entry, can) ? (
                  <Button
                    label={tm('money.history.void')}
                    aria-label={tm(voidKind(entry).label, {
                      amount: formatMoney(entry.amount),
                      time: entryTime(entry) ?? formatDay(entry.createdAt),
                    })}
                    variant="dangerText"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      onVoid(entry, accounts);
                    }}
                    data-testid={`${testId}.void.${entry.id}`}
                  />
                ) : null,
            } satisfies ColumnDef<MoneyEntryRow, unknown>,
          ]
        : []),
      {
        id: 'amount',
        accessorFn: (row) => row.amount,
        header: tm('money.pay.amount'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original: entry } }) => {
          const line = lineOf(entry);
          return (
            <span
              className={
                line.voided
                  ? 'tabular text-body text-text-muted line-through'
                  : line.neutral
                    ? 'tabular text-body text-text-muted'
                    : 'tabular text-body font-semibold text-text'
              }
            >
              {line.amount}
            </span>
          );
        },
      },
    ];
  }, [loaded, lines, mayVoid, can, onVoid, waiting, asks, selected]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex h-14 items-center gap-2 px-6">
        <Button
          edge="start"
          label={tm('money.history.previousDay')}
          icon={ChevronLeft}
          variant="text"
          size="sm"
          onClick={() => goTo(shiftDay(day, -1))}
          data-testid={`${testId}.previous`}
        />
        <DayPicker
          label={day === today ? tm('money.history.today') : formatDay(day, today)}
          value={day}
          onChange={goTo}
          max={today}
          now={today}
          say={(at) => formatDay(at, today)}
          labels={{
            choose: t('core.datePicker.choose'),
            previous: t('core.datePicker.previous'),
            next: t('core.datePicker.next'),
          }}
          className="min-w-40"
          testId={`${testId}.day`}
        />
        <Button
          label={tm('money.history.nextDay')}
          trailing={<ChevronRight size={16} aria-hidden />}
          variant="text"
          size="sm"
          onClick={() => goTo(shiftDay(day, 1))}
          disabled={day >= today}
          data-testid={`${testId}.next`}
        />
        {day === today ? null : (
          <Button
            label={tm('money.history.today')}
            size="sm"
            onClick={() => goTo(today)}
            data-testid={`${testId}.today`}
          />
        )}
        <SearchField
          value={view.text}
          onChange={(text) => setView(changeView(view, { text }))}
          placeholder={tm('money.history.searchHint')}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          shortcut="/"
          className="ml-auto w-full max-w-[360px]"
          testId={`${testId}.search`}
        />
      </div>
      <TableFrame
        view={view}
        onViewChange={setView}
        rows={shown.rows}
        total={loaded === null ? null : shown.total}
        loading={records.status === 'loading'}
        columns={columns}
        lockedColumns={['record']}
        getRowId={(row) => row.id}
        filters={
          <>
            <ChoiceFacet
              label={tm('money.history.filter.kind')}
              options={kindOptions}
              selected={view.facets.kinds}
              onChange={(kinds) => setFacets({ kinds })}
              testId={`${testId}.filter.kind`}
            />
            <ChoiceFacet
              label={tm('money.history.filter.staff')}
              options={staffOptions}
              selected={view.facets.staff}
              onChange={(staff) => setFacets({ staff })}
              testId={`${testId}.filter.staff`}
            />
            <ChoiceFacet
              label={tm('money.history.filter.method')}
              options={methodOptions}
              selected={view.facets.methods}
              onChange={(methods) => setFacets({ methods })}
              testId={`${testId}.filter.method`}
            />
          </>
        }
        filtered={
          view.facets.kinds.length + view.facets.staff.length + view.facets.methods.length > 0
        }
        download={loaded === null ? null : download}
        print={
          paper === null || loaded === null || !canPrintDay(loaded.rows)
            ? undefined
            : {
                label: tm('money.daySummary.print'),
                busy: paper.printing,
                start: () => paper.print(day),
              }
        }
        onResetFilters={() => setView(changeView(view, { facets: NO_HISTORY_FACETS }))}
        selectedId={selected}
        onSelect={(row) => setSelected(row.id)}
        onActivate={(row) => {
          if (!waiting.has(row.id) && voidable(row, can)) onVoid(row, loaded?.accounts ?? []);
        }}
        empty={
          <StatePanel
            icon={day === today ? Inbox : ReceiptText}
            title={tm(historyEmptyKey(day, today))}
            testId={`${testId}.empty`}
          />
        }
        problem={
          records.status === 'unauthorized' || records.status === 'error' ? (
            <QueryPanel query={records} onRetry={() => setNonce((n) => n + 1)}>
              {() => null}
            </QueryPanel>
          ) : undefined
        }
        label={tm('money.history.title')}
        testId={`${testId}.table`}
      />
      <ReceiptViewer
        title={tm('money.history.receiptTitle')}
        receipt={receipt}
        onClose={() => setReceipt(null)}
      />
    </div>
  );
}

/**
 * Cash-outs this person asked a store owner for: each approved one is recorded here once the cash
 * is out, under the id the owner approved; the waiting ones say so.
 */
function CashOutRequests(): React.JSX.Element | null {
  const cashOuts = useOpenCashOuts();
  const record = useRecordCashOut();
  // One no longer needed is taken back, waiting or approved and not recorded yet.
  const withdraw = useWithdrawCashOut();
  const busy = record.runner.busy || withdraw.runner.busy;
  const testId = 'money.desk.kas.cashOuts';
  const errorCode = record.runner.errorCode ?? withdraw.runner.errorCode;
  const clearError = (): void => {
    record.runner.clearError();
    withdraw.runner.clearError();
  };
  const confirms = (
    <>
      <ConfirmDialog
        open={record.confirming !== null}
        title={record.copy.title}
        message={record.copy.body}
        confirmLabel={record.copy.confirm}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={record.confirm}
        onCancel={record.cancel}
        testId={`${testId}.confirm`}
      />
      <ConfirmDialog
        open={withdraw.confirming !== null}
        title={withdraw.copy.title}
        message={withdraw.copy.message}
        confirmLabel={withdraw.copy.confirm}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={withdraw.confirm}
        onCancel={withdraw.cancel}
        testId={`${testId}.withdrawConfirm`}
      />
    </>
  );
  if (cashOuts.approved.length === 0 && cashOuts.waiting.length === 0) {
    return errorCode === null ? null : <ActionError errorCode={errorCode} onDismiss={clearError} />;
  }
  const withdrawButton = (request: CashOutRequest) => (
    <Button
      label={ta('approvals.action.withdraw')}
      variant="dangerText"
      size="sm"
      edge="start"
      disabled={busy}
      onClick={() => withdraw.ask(request)}
      data-testid={`${testId}.${request.entryId}.withdraw`}
    />
  );
  // Amounts keep one right edge. Under each row's words, its moves share a line: taking it back at
  // the start, set apart from "Catat" at the end.
  const row = (request: CashOutRequest, action: ReactNode) => {
    const line = cashOutLine(request);
    return (
      <li
        key={request.id}
        className="flex flex-col gap-1 border-b border-border py-2 first:pt-0 last:border-b-0 last:pb-0"
        data-testid={`${testId}.${request.entryId}`}
      >
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-body text-text">{tm(line.label)}</p>
            <p className="break-words text-small text-text-muted">{line.detail}</p>
          </div>
          <span className="tabular shrink-0 text-body font-semibold text-text">
            {formatMoney(request.amount)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          {withdrawButton(request)}
          {action}
        </div>
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-6" data-testid={testId}>
      <ActionError errorCode={errorCode} onDismiss={clearError} />
      {cashOuts.approved.length === 0 ? null : (
        <Section title={tm('money.cashOut.approvedTitle')}>
          <Card>
            <ul className="flex flex-col">
              {cashOuts.approved.map((request) =>
                row(
                  request,
                  <Button
                    label={tm('money.cashOut.record')}
                    size="sm"
                    disabled={busy}
                    onClick={() => record.ask(request)}
                    data-testid={`${testId}.${request.entryId}.record`}
                  />,
                ),
              )}
            </ul>
          </Card>
        </Section>
      )}
      {cashOuts.waiting.length === 0 ? null : (
        <Section title={tm('money.cashOut.waitingTitle')}>
          <Card>
            <ul className="flex flex-col">
              {cashOuts.waiting.map((request) => row(request, null))}
            </ul>
          </Card>
        </Section>
      )}
      {confirms}
    </div>
  );
}
