/**
 * Kas — the store's money on a phone: what should be in the drawer, what came in today and by
 * which method, the drawer's moves, counts an owner still has to settle and what customers owe.
 * The board is one screen; each task on it (Tutup kas, cash out or in, settling a difference,
 * a customer paying a debt) is its own step, which the app's Kas surface opens and closes.
 */
import { formatMoney, formatTime, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
  ButtonRow,
  Chip,
  color,
  ConfirmSheet,
  Columns,
  bleedMargins,
  ListRow,
  LoadingState,
  numeric,
  radius,
  RollingText,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextButton,
  type,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

import {
  cashOutLine,
  useOpenCashOuts,
  useRecordCashOut,
  useWithdrawCashOut,
  type CashOutRequest,
} from '../cash-out.js';

import { drawerLabel } from '../drawers.js';
import { tm } from '../i18n.js';
import {
  accountLabel,
  countedLine,
  dayStart,
  differenceText,
  drawerStateText,
  shiftLabel,
  differencesTitle,
  givesBack,
  owedBackNote,
  waitingDifference,
  factsLine,
  firstCountLine,
  owedDetail,
  type NamedBalance,
  nothingInKey,
} from '../kas.js';
import { countsBlind } from '../cash-forms.js';
import { useDrawerDifferences, useKasDay, type OtherDifference } from '../kas-day.js';
import type { CashCountRow, DrawerRow, OpenBalanceRow } from '../queries.js';
import { useMoneyRuntime } from '../runtime.js';
import { useAskedAbout, useVoidRequests } from '../void-ask.js';
import {
  checksCount,
  useMayCheckPayments,
  usePaymentChecks,
  type PaymentChecksCount,
} from '../payment-checks.js';
import { cardsWaitingLine, useCardMachines } from '../card-settlement-form.js';
import { MONEY_PERMISSION, type CountShift, type MoveDirection } from '../constants.js';
import { drawerTasks } from '../drawer-shift.js';
import { KasPositionsBody } from './KasPositions.js';
import { approvalKindKey, ta } from '../../approvals/i18n.js';

export interface KasBoardProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  /** Counts the drawer: opening it, closing it or handing it over. */
  readonly onCount: (shift: CountShift) => void;
  /** "Uang keluar" or "Uang masuk". */
  readonly onMove: (direction: MoveDirection) => void;
  /** `drawer` names another drawer than this phone's. */
  readonly onSettle: (count: CashCountRow, drawer?: DrawerRow) => void;
  readonly onReceive: (balance: NamedBalance) => void;
  /** Give back what a customer paid beyond their bill. */
  readonly onRefund: (balance: NamedBalance) => void;
  /** The day's records; absent for someone who cannot read the store's money. */
  readonly onHistory?: (() => void) | undefined;
  /** Non-cash payments to tick off against the statement (owners). */
  readonly onChecks?: (() => void) | undefined;
  /** Tutup EDC, where the store has a card machine. */
  readonly onCards?: (() => void) | undefined;
  /** Uang saat ini: every drawer and account. */
  readonly onPositions?: (() => void) | undefined;
  /** Peralatan dan pinjaman, beside Uang saat ini: what else the owners have and owe. */
  readonly onBooks?: (() => void) | undefined;
  /** What the store owed and was owed before Bolusi (owners), worded by the place that opens it. */
  readonly beforeBolusi?: KasLink | undefined;
  /** Said at the top once something was asked of an owner from here; pressing it clears it. */
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  /** The switch to the place's other sections (Gaji), under the title. */
  readonly sections?: React.ReactNode;
  /** A tablet beside another pane shows no header of its own; absent on a phone. */
  readonly testID?: string | undefined;
}

/** A row under Kas's own links that opens a page another place owns. */
export interface KasLink {
  readonly label: string;
  readonly caption: string;
  readonly onPress: () => void;
}

export function KasBoard({
  chrome,
  now,
  onCount,
  onMove,
  onSettle,
  onReceive,
  onRefund,
  onHistory,
  onChecks,
  onCards,
  onPositions,
  onBooks,
  beforeBolusi,
  notice,
  onClearNotice,
  sections,
  testID = 'money.kas',
}: KasBoardProps): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const {
    cash,
    drawers,
    drawerQuery: drawer,
    drawer: drawerData,
    accounts: accountRows,
    entriesReady,
    moneyIn,
    moves,
    open,
    difference,
    otherDifferences,
    state,
    may,
  } = useKasDay(now);
  const {
    count: mayCount,
    settle: maySettle,
    receive: mayReceive,
    refund: mayRefund,
    read: mayRead,
  } = may;
  // What this person asked an owner for from Kas and was turned down today: told here, not only
  // in Riwayat.
  const since = dayStart(now());
  const turnedDown = useVoidRequests().turnedDown.filter((row) => (row.decidedAt ?? 0) >= since);
  const about = useAskedAbout(turnedDown);
  // Payments an owner still has to find on the statement. The row stays once all are ticked: a
  // wrong tick is taken back there, and a downloaded statement matched.
  const mayCheck = useMayCheckPayments();
  const checks = usePaymentChecks(1, 0);
  const toCheck =
    mayCheck && checks.status === 'ready' ? checksCount(checks.data, dayStart(now())) : null;
  const machines = useCardMachines();
  // Cash-outs this person asked an owner for: recorded here once approved.
  const cashOuts = useOpenCashOuts();
  const record = useRecordCashOut();
  // One no longer needed is taken back, waiting or approved and not recorded yet.
  const withdraw = useWithdrawCashOut();
  const busy = record.runner.busy || withdraw.runner.busy;
  const withdrawButton = (request: CashOutRequest) => (
    <TextButton
      label={ta('approvals.action.withdraw')}
      tone="danger"
      edge="start"
      disabled={busy}
      onPress={() => withdraw.ask(request)}
      testID={`${testID}.cashOut.${request.entryId}.withdraw`}
    />
  );
  // Today's takings, what moved and what is owed sit beside the drawer. A blind count shows none
  // of the takings, and on a quiet day nothing else may be there: the drawer then keeps one
  // readable column instead of a wide half-empty page.
  const tasks = state === null ? null : drawerTasks(state);
  const showsTakings = entriesReady && may.seeExpected;
  // The board is this drawer's, so its cash reads plain "Tunai" even where the store keeps several.
  const thisDrawer = drawers.filter((row) => row.ref === cash.ref);
  // A total under a single line repeats it.
  const totalled = moneyIn.methods.length + (moneyIn.refunded === 0 ? 0 : 1) > 1;
  const hasSide =
    showsTakings || moves.length > 0 || open.owed.length > 0 || open.owedBack.length > 0;

  return (
    <AppShell
      scrollable
      title={tm('money.kas.title')}
      help={
        may.seeExpected
          ? undefined
          : {
              text: tm('money.kas.blindHint'),
              label: t('core.action.help'),
              closeLabel: t('core.action.close'),
            }
      }
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        mayCount && state !== null && tasks !== null ? (
          // Once today is closed, counting again is a recount: still there, no longer the lead.
          <Button
            label={tm(shiftLabel(state, tasks.lead))}
            variant={state.kind === 'closed' ? 'secondary' : 'primary'}
            onPress={() => onCount(tasks.lead)}
            testID={`${testID}.count`}
          />
        ) : undefined
      }
      banner={
        notice === null || notice === undefined ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      wide={hasSide}
      overlay={
        record.confirming !== null ? (
          <ConfirmSheet
            title={record.copy.title}
            message={record.copy.body}
            confirmLabel={record.copy.confirm}
            tone="primary"
            onConfirm={record.confirm}
            cancelLabel={t('core.action.back')}
            onCancel={record.cancel}
            testID={`${testID}.cashOut.confirm`}
          />
        ) : withdraw.confirming !== null ? (
          <ConfirmSheet
            title={withdraw.copy.title}
            message={withdraw.copy.message}
            confirmLabel={withdraw.copy.confirm}
            onConfirm={withdraw.confirm}
            cancelLabel={t('core.action.back')}
            onCancel={withdraw.cancel}
            testID={`${testID}.cashOut.withdrawConfirm`}
          />
        ) : null
      }
      testID={testID}
    >
      {sections}
      {/* On a tablet what is owed and what moved sit beside the drawer and today's takings. */}
      <Columns
        testID={`${testID}.columns`}
        start={
          <>
            {/* The drawer this phone takes cash into; switched here when this person uses several. */}
            {cash.several ? (
              <View style={styles.drawers} testID={`${testID}.drawers`}>
                <SegmentedControl
                  options={cash.drawers.map((row) => ({ value: row.ref, label: drawerLabel(row) }))}
                  value={cash.current?.ref ?? ''}
                  onChange={cash.choose}
                  // Which drawer the page shows is a filter on it, not an answer: one compact line.
                  layout="scroll"
                  size="compact"
                  testID={`${testID}.drawerPick`}
                />
              </View>
            ) : null}
            {drawer.status === 'loading' ? (
              <LoadingState variant="spinner" />
            ) : drawerData === null ? null : (
              // A blind count has no figure to frame: its status is one plain line, not a card.
              <View
                style={may.seeExpected ? styles.drawer : styles.status}
                testID={`${testID}.drawer`}
              >
                {may.seeExpected ? (
                  <>
                    <Text style={styles.label}>{tm('money.kas.expected')}</Text>
                    {/* Another drawer's figure is just there: only a change in this drawer rolls. */}
                    <RollingText
                      key={cash.current?.ref}
                      value={drawerData.expected}
                      style={styles.expected}
                      testID={`${testID}.expected`}
                    >
                      {formatMoney(drawerData.expected)}
                    </RollingText>
                  </>
                ) : null}
                {/* A blind count shows no figure: whether the drawer is counted leads instead. Why
                    there is no figure sits behind the header's help. */}
                <Text
                  style={may.seeExpected ? styles.muted : styles.lead}
                  testID={`${testID}.lastCount`}
                >
                  {state === null ? null : drawerStateText(state, runtime.nameOf, now())}
                </Text>
                {/* The count it does not wait for ("Ganti kasir") stays a quiet word beside it. */}
                {mayCount && state !== null && tasks !== null && tasks.other !== null ? (
                  <TextButton
                    label={tm(shiftLabel(state, tasks.other))}
                    edge="start"
                    onPress={() => onCount(tasks.other!)}
                    testID={`${testID}.count.${tasks.other}`}
                  />
                ) : null}
              </View>
            )}

            {/* Done many times a day, so they stand with the drawer, above whatever waits. */}
            {may.move ? (
              <View style={styles.moves}>
                <ButtonRow testID={`${testID}.move`}>
                  <Button
                    label={tm('money.kas.moveOut')}
                    icon="moneyOut"
                    variant="secondary"
                    size="compact"
                    onPress={() => onMove('out')}
                    testID={`${testID}.moveOut`}
                  />
                  <Button
                    label={tm('money.kas.moveIn')}
                    icon="moneyIn"
                    variant="secondary"
                    size="compact"
                    onPress={() => onMove('in')}
                    testID={`${testID}.moveIn`}
                  />
                </ButtonRow>
              </View>
            ) : null}

            {turnedDown.length === 0 ? null : (
              <Section title={tm('money.kas.turnedDown')} testID={`${testID}.turnedDown`}>
                <Rows>
                  {turnedDown.map((row) => (
                    <AmountRow
                      key={row.id}
                      label={ta(approvalKindKey(row.kind))}
                      detail={factsLine([
                        about(row),
                        [row.decidedByName, row.note].filter(Boolean).join(': '),
                      ])}
                      value={row.amount}
                      onPress={onHistory}
                      testID={`${testID}.turnedDown.${row.id}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}

            <ActionErrorBanner
              errorCode={record.runner.errorCode ?? withdraw.runner.errorCode}
              onDismiss={() => {
                record.runner.clearError();
                withdraw.runner.clearError();
              }}
              testID={`${testID}.cashOut.error`}
            />
            {cashOuts.approved.length === 0 ? null : (
              <Section title={tm('money.cashOut.approvedTitle')} testID={`${testID}.cashOuts`}>
                <Rows>
                  {cashOuts.approved.map((request) => {
                    const line = cashOutLine(request);
                    return (
                      <AmountRow
                        key={request.id}
                        label={tm(line.label)}
                        detail={line.detail}
                        value={request.amount}
                        footer={
                          <View style={styles.cashOutAnswers}>
                            {withdrawButton(request)}
                            <Button
                              label={tm('money.cashOut.record')}
                              variant="secondary"
                              size="compact"
                              disabled={busy}
                              onPress={() => record.ask(request)}
                              testID={`${testID}.cashOut.${request.entryId}.record`}
                            />
                          </View>
                        }
                        testID={`${testID}.cashOut.${request.entryId}`}
                      />
                    );
                  })}
                </Rows>
              </Section>
            )}
            {cashOuts.waiting.length === 0 ? null : (
              <Section
                title={tm('money.cashOut.waitingTitle')}
                testID={`${testID}.cashOutsWaiting`}
              >
                <Rows>
                  {cashOuts.waiting.map((request) => {
                    const line = cashOutLine(request);
                    return (
                      <AmountRow
                        key={request.id}
                        label={tm(line.label)}
                        detail={line.detail}
                        value={request.amount}
                        footer={withdrawButton(request)}
                        testID={`${testID}.cashOutWaiting.${request.entryId}`}
                      />
                    );
                  })}
                </Rows>
              </Section>
            )}

            {difference === null && otherDifferences.length === 0 ? null : (
              <Section
                title={differencesTitle(
                  [
                    ...(difference === null ? [] : [difference]),
                    ...otherDifferences.map(({ count }) => count),
                  ],
                  countsBlind(runtime),
                )}
                testID={`${testID}.differences`}
              >
                <Rows>
                  {/* Who counted leads beside the difference; when, and a recount's first figure on
                    a line of its own, run the row's width under them. */}
                  {difference === null ? null : (
                    <AmountRow
                      label={
                        // Beside another drawer's, each row leads with its drawer.
                        otherDifferences.length > 0 && cash.current !== null
                          ? drawerLabel(cash.current)
                          : maySettle
                            ? (runtime.nameOf(difference.countedBy) ??
                              differencesTitle([difference], countsBlind(runtime)))
                            : tm('money.kas.waitingOwner')
                      }
                      detail={[
                        countedLine(
                          difference.countedAt,
                          otherDifferences.length > 0 && cash.current !== null
                            ? runtime.nameOf(difference.countedBy)
                            : null,
                        ),
                        firstCountLine(difference.firstCounted),
                      ]
                        .filter((part) => part !== null)
                        .join('\n')}
                      detailWide
                      value={waitingDifference(difference, countsBlind(runtime)).text}
                      tone={waitingDifference(difference, countsBlind(runtime)).tone}
                      onPress={maySettle ? () => onSettle(difference) : undefined}
                      testID={`${testID}.difference.${difference.id}`}
                    />
                  )}
                  {/* Other drawers' counts wait too: the drawer leads, and this phone's stays its own. */}
                  {otherDifferences.map((waiting) => (
                    <DrawerDifferenceRow
                      key={waiting.count.id}
                      waiting={waiting}
                      onSettle={onSettle}
                      testID={testID}
                    />
                  ))}
                </Rows>
              </Section>
            )}

            {/* After what needs attention: the store's records and where its money
                sits. The rows read the column's own bleed, so on a tablet they stop at the gap
                between the columns. */}
            <KasLinks
              onCards={machines.length > 0 ? onCards : undefined}
              cards={cardsWaitingLine(machines)}
              onHistory={mayRead ? onHistory : undefined}
              onPositions={mayRead ? onPositions : undefined}
              checks={onChecks === undefined ? null : toCheck}
              onChecks={onChecks}
              blind={!may.seeExpected}
              testID={testID}
            />
          </>
        }
        end={
          !hasSide ? null : (
            <>
              {/* Today's takings add up to what should be in the drawer: not for a blind count. */}
              {showsTakings ? (
                <Section title={tm('money.kas.inToday')} testID={`${testID}.in`}>
                  {moneyIn.methods.length === 0 && moneyIn.refunded === 0 ? (
                    <Text style={styles.muted}>{tm(nothingInKey(drawers))}</Text>
                  ) : (
                    <Rows>
                      {moneyIn.methods.map((method) => (
                        <AmountRow
                          key={method.account}
                          label={accountLabel(method.account, accountRows, thisDrawer)}
                          value={method.amount}
                          testID={`${testID}.in.${method.account}`}
                        />
                      ))}
                      {moneyIn.refunded === 0 ? null : (
                        <AmountRow
                          label={tm('money.kas.refunded')}
                          value={-moneyIn.refunded}
                          testID={`${testID}.in.refunded`}
                        />
                      )}
                      {totalled ? (
                        <AmountRow
                          label={tm('money.kas.total')}
                          value={moneyIn.total}
                          strong
                          testID={`${testID}.in.total`}
                        />
                      ) : null}
                    </Rows>
                  )}
                </Section>
              ) : null}
              {moves.length === 0 ? null : (
                <Section title={tm('money.kas.movesToday')} testID={`${testID}.moves`}>
                  <Rows>
                    {moves.map(({ entry, label, about, delta }) => (
                      <AmountRow
                        key={entry.id}
                        label={factsLine([tm(label), about])}
                        detail={factsLine([formatTime(entry.createdAt), entry.reason])}
                        detailWide
                        value={delta ?? ''}
                        signed
                        testID={`${testID}.moves.${entry.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}

              {open.owed.length === 0 ? null : (
                <Section title={tm('money.kas.owed')} testID={`${testID}.owed`}>
                  <Rows>
                    {open.owed.map((row) => (
                      <AmountRow
                        key={row.documentId}
                        label={row.customer ?? row.documentLabel}
                        detail={owedDetail(row)}
                        detailWide
                        value={row.balance}
                        onPress={mayReceive ? () => onReceive(row) : undefined}
                        testID={`${testID}.owed.${row.documentId}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}

              {open.owedBack.length === 0 ? null : (
                <Section
                  title={tm('money.kas.owedBack')}
                  note={givesBack(open.owedBack) ? tm('money.kas.owedBackHint') : null}
                  testID={`${testID}.owedBack`}
                >
                  <Rows>
                    {open.owedBack.map((row) => (
                      <AmountRow
                        key={row.documentId}
                        label={row.customer ?? row.documentLabel}
                        detail={row.customer === null ? undefined : row.documentLabel}
                        flag={owedBackFlag(row)}
                        detailWide={row.awaiting !== null}
                        value={-row.balance}
                        onPress={
                          mayReceive && (row.awaiting === null || mayRefund)
                            ? () => onRefund(row)
                            : undefined
                        }
                        testID={`${testID}.owedBack.${row.documentId}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
            </>
          )
        }
      />
      {/* What is set up once or looked at now and then comes last, clear of the day's own work. */}
      <KasLinks onBooks={onBooks} beforeBolusi={beforeBolusi} testID={testID} />
    </AppShell>
  );
}

const styles = StyleSheet.create({
  checksOpen: { ...type.bodySm, color: color.textMuted },
  drawer: {
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  label: { ...type.bodySm, color: color.textMuted },
  expected: {
    ...type.title,
    color: color.text,
    ...numeric,
    marginTop: space.xs,
  },
  muted: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  lead: { ...type.body, color: color.text },
  status: { marginBottom: space.sm },
  drawers: { marginBottom: space.md },
  moves: { marginTop: space.md },
  // The page's other places are no part of the section over them.
  links: { marginTop: space['2xl'] },
  cashOutAnswers: {
    flex: 1,
    marginTop: space.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
});

/**
 * The board's rows that open something: Cek catatan bank, Riwayat and Uang
 * saat ini; Peralatan dan pinjaman and starting with Bolusi stand apart, at the end of the page.
 */
function KasLinks({
  onCards,
  cards = '',
  onHistory,
  onPositions,
  onBooks,
  beforeBolusi,
  checks = null,
  onChecks,
  leading = false,
  blind = false,
  testID,
}: {
  readonly onCards?: (() => void) | undefined;
  /** What waits for Tutup EDC, under its name. */
  readonly cards?: string | undefined;
  readonly onHistory?: (() => void) | undefined;
  readonly onPositions?: (() => void) | undefined;
  readonly onBooks?: (() => void) | undefined;
  readonly beforeBolusi?: KasLink | undefined;
  /** Payments an owner still has to find on the statement; null for whoever does not check them. */
  readonly checks?: PaymentChecksCount | null;
  readonly onChecks?: (() => void) | undefined;
  /** First on the screen, right under the header: no gap above. */
  readonly leading?: boolean | undefined;
  /** Counts the drawer blind: Uang saat ini names no drawer. */
  readonly blind?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const bleed = useBleed();
  if (
    onCards === undefined &&
    onHistory === undefined &&
    onPositions === undefined &&
    onBooks === undefined &&
    beforeBolusi === undefined &&
    checks === null
  ) {
    return null;
  }
  return (
    <View style={leading ? undefined : styles.links}>
      <Rows style={bleedMargins(bleed)}>
        {checks === null ? null : (
          <ListRow
            bleed={bleed}
            primaryText={tm('money.checks.title')}
            // What is missing leads, in red: money that may never have come in.
            secondaryAside={
              <>
                {checks.open > 0 ? null : (
                  <Text style={styles.checksOpen} testID={`${testID}.checks.done`}>
                    {tm('money.checks.none')}
                  </Text>
                )}
                {checks.missing === 0 ? null : (
                  <Chip
                    icon="rejected"
                    tone="danger"
                    label={tm('money.checks.missingCount', { count: String(checks.missing) })}
                    testID={`${testID}.checks.missing`}
                  />
                )}
                {checks.unchecked === 0 ? null : (
                  <Text style={styles.checksOpen} testID={`${testID}.checks.unchecked`}>
                    {tm('money.checks.summary', {
                      count: `${String(checks.unchecked)}${checks.more ? '+' : ''}`,
                    })}
                  </Text>
                )}
              </>
            }
            onPress={onChecks}
            testID={`${testID}.checks.open`}
          />
        )}
        {onCards === undefined ? null : (
          <ListRow
            bleed={bleed}
            primaryText={tm('money.card.title')}
            secondaryText={cards}
            onPress={onCards}
            testID={`${testID}.cards`}
          />
        )}
        {onHistory === undefined ? null : (
          <ListRow
            bleed={bleed}
            primaryText={tm('money.history.open')}
            secondaryText={tm('money.history.openHint')}
            onPress={onHistory}
            testID={`${testID}.history`}
          />
        )}
        {onPositions === undefined ? null : (
          <ListRow
            bleed={bleed}
            primaryText={tm('money.positions.open')}
            secondaryText={tm(blind ? 'money.positions.openHintBlind' : 'money.positions.openHint')}
            onPress={onPositions}
            testID={`${testID}.positions`}
          />
        )}
        {onBooks === undefined ? null : (
          <ListRow
            bleed={bleed}
            primaryText={tm('money.book.title')}
            secondaryText={tm('money.book.summary')}
            onPress={onBooks}
            testID={`${testID}.books`}
          />
        )}
        {beforeBolusi === undefined ? null : (
          <ListRow
            bleed={bleed}
            primaryText={beforeBolusi.label}
            secondaryText={beforeBolusi.caption}
            onPress={beforeBolusi.onPress}
            testID={`${testID}.beforeBolusi`}
          />
        )}
      </Rows>
    </View>
  );
}

function owedBackFlag(row: OpenBalanceRow): { text: string; tone: 'warning' } | null {
  const text = owedBackNote(row);
  return text === null ? null : { text, tone: 'warning' };
}

/** A drawer's counted difference waiting to be settled: the drawer leads, who counted under it. */
function DrawerDifferenceRow({
  waiting: { drawer, count },
  onSettle,
  testID,
}: {
  readonly waiting: OtherDifference;
  readonly onSettle: (count: CashCountRow, drawer?: DrawerRow) => void;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  return (
    <AmountRow
      label={drawerLabel(drawer)}
      detail={[
        countedLine(count.countedAt, runtime.nameOf(count.countedBy)),
        firstCountLine(count.firstCounted),
      ]
        .filter((part) => part !== null)
        .join('\n')}
      detailWide
      value={differenceText(count.difference, count.opening)}
      tone={count.difference < 0 ? 'danger' : 'text'}
      onPress={() => onSettle(count, drawer)}
      testID={`${testID}.difference.${count.id}`}
    />
  );
}

export interface KasVisitBoardProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onChecks: () => void;
  /** Settles a counted difference: the owner's decision, made from the visit. */
  readonly onSettle: (count: CashCountRow, drawer?: DrawerRow) => void;
  /** The store's records, where a cash move typed wrong is cancelled. */
  readonly onHistory: () => void;
  readonly testID?: string | undefined;
}

/**
 * Kas of another store opened from this device (a store visit): every drawer's difference waiting
 * to be settled, where its money sits, shown in place, then its records and the payments its owner
 * still has to find on the statement. No drawer of its own: counting and moving that store's cash
 * is done on its own devices; settling a count and cancelling a record are the owner's decisions.
 */
export function KasVisitBoard({
  chrome,
  now,
  onChecks,
  onSettle,
  onHistory,
  testID = 'money.kas',
}: KasVisitBoardProps): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const mayCheck = useMayCheckPayments();
  const checks = usePaymentChecks(1, 0);
  const toCheck =
    mayCheck && checks.status === 'ready' ? checksCount(checks.data, dayStart(now())) : null;
  const mayRead = runtime.hasPermission(MONEY_PERMISSION.read);
  const differences = useDrawerDifferences(null);
  return (
    <AppShell
      scrollable
      title={tm('money.kas.title')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={chrome.banner}
      testID={testID}
    >
      {/* Where the money sits leads, as the drawer figure leads the home Kas; the payments still
          to find on the statement follow. */}
      {differences.length === 0 ? null : (
        <Section
          first
          title={differencesTitle(
            differences.map(({ count }) => count),
            false,
          )}
          testID={`${testID}.differences`}
        >
          {differences.map((waiting) => (
            <DrawerDifferenceRow
              key={waiting.count.id}
              waiting={waiting}
              onSettle={onSettle}
              testID={testID}
            />
          ))}
        </Section>
      )}
      {mayRead ? (
        <KasPositionsBody
          now={now}
          onBack={() => undefined}
          first={differences.length === 0}
          testID={`${testID}.positions`}
        />
      ) : null}
      <KasLinks
        onHistory={mayRead ? onHistory : undefined}
        onPositions={undefined}
        checks={toCheck}
        onChecks={onChecks}
        leading={!mayRead}
        testID={testID}
      />
    </AppShell>
  );
}
