/**
 * Kas — the store's money on a phone: what should be in the drawer, what came in today and by
 * which method, the drawer's moves, counts an owner still has to settle and what customers owe.
 * The board is one screen; each task on it (Tutup kas, cash out or in, settling a difference,
 * a customer paying a debt) is its own step, which the app's Kas surface opens and closes.
 */
import { formatDate, formatMoney, formatTime, keepNumbersWhole, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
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
  type,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { cashOutLine, useOpenCashOuts, useRecordCashOut } from '../cash-out.js';

import { drawerLabel } from '../drawers.js';
import { tm } from '../i18n.js';
import { accountLabel, dayStart, differenceText, type NamedBalance } from '../kas.js';
import { useKasDay } from '../kas-day.js';
import type { CashCountRow } from '../queries.js';
import { useMoneyRuntime } from '../runtime.js';
import { useAskedAbout, useVoidRequests } from '../void-ask.js';
import { checksCount, usePaymentChecks } from '../payment-checks.js';
import { approvalKindKey, ta } from '../../approvals/i18n.js';

export interface KasBoardProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onCount: () => void;
  readonly onMove: () => void;
  readonly onSettle: (count: CashCountRow) => void;
  readonly onReceive: (balance: NamedBalance) => void;
  /** Give back what a customer paid beyond their bill. */
  readonly onRefund: (balance: NamedBalance) => void;
  /** The day's records; absent for someone who cannot read the store's money. */
  readonly onHistory?: (() => void) | undefined;
  /** Non-cash payments to tick off against the statement (owners). */
  readonly onChecks?: (() => void) | undefined;
  /** Posisi kas: every drawer and account. */
  readonly onPositions?: (() => void) | undefined;
  /** Said at the top once something was asked of an owner from here; pressing it clears it. */
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  /** The switch to the place's other sections (Gaji), under the title. */
  readonly sections?: React.ReactNode;
  /** A tablet beside another pane shows no header of its own; absent on a phone. */
  readonly testID?: string | undefined;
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
  onPositions,
  notice,
  onClearNotice,
  sections,
  testID = 'money.kas',
}: KasBoardProps): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const bleed = useBleed();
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
    counted,
    may,
  } = useKasDay(now);
  const { count: mayCount, settle: maySettle, receive: mayReceive, read: mayRead } = may;
  // What this person asked an owner for from Kas and was turned down today: told here, not only
  // in Riwayat.
  const since = dayStart(now());
  const turnedDown = useVoidRequests().turnedDown.filter((row) => (row.decidedAt ?? 0) >= since);
  const about = useAskedAbout(turnedDown);
  // Payments an owner still has to find on the statement: said only while some wait.
  const checks = usePaymentChecks(1, 0);
  const toCheck = checks.status === 'ready' ? checksCount(checks.data) : null;
  const showChecks = onChecks !== undefined && toCheck !== null && toCheck.open > 0;
  // Cash-outs this person asked an owner for: recorded here once approved.
  const cashOuts = useOpenCashOuts();
  const record = useRecordCashOut();
  // Today's takings, what moved and what is owed sit beside the drawer. A blind count shows none
  // of the takings, and on a quiet day nothing else may be there: the drawer then keeps one
  // readable column instead of a wide half-empty page.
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
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        mayCount ? (
          // Once today's count is in, counting again is a recount: still there, no longer the lead.
          <Button
            label={tm(counted === null ? 'money.kas.count' : 'money.count.recount')}
            variant={counted === null ? 'primary' : 'secondary'}
            onPress={onCount}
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
        record.confirming === null ? null : (
          <ConfirmSheet
            title={record.copy.title}
            message={record.copy.body}
            confirmLabel={record.copy.confirm}
            tone="primary"
            onConfirm={record.confirm}
            cancelLabel={t('core.action.cancel')}
            onCancel={record.cancel}
            testID={`${testID}.cashOut.confirm`}
          />
        )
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
                  testID={`${testID}.drawerPick`}
                />
              </View>
            ) : null}
            {drawer.status === 'loading' ? (
              <LoadingState variant="spinner" />
            ) : drawerData === null ? null : (
              <View style={styles.drawer} testID={`${testID}.drawer`}>
                {may.seeExpected ? (
                  <>
                    <Text style={styles.label}>{tm('money.kas.expected')}</Text>
                    <RollingText
                      value={drawerData.expected}
                      style={styles.expected}
                      testID={`${testID}.expected`}
                    >
                      {formatMoney(drawerData.expected)}
                    </RollingText>
                  </>
                ) : null}
                {/* A blind count shows no figure: whether the drawer is counted leads instead. */}
                <Text
                  style={may.seeExpected ? styles.muted : styles.lead}
                  testID={`${testID}.lastCount`}
                >
                  {counted === null
                    ? tm('money.kas.notCounted')
                    : tm('money.kas.counted', { time: formatTime(counted.countedAt) })}
                </Text>
                {/* A blind count hides what the drawer should hold; until it is counted, say why. */}
                {may.seeExpected || counted !== null ? null : (
                  <Text style={styles.muted} testID={`${testID}.blindHint`}>
                    {tm('money.kas.blindHint')}
                  </Text>
                )}
                {may.move ? (
                  <View style={styles.drawerAction}>
                    <Button
                      label={tm('money.kas.move')}
                      variant="secondary"
                      size="compact"
                      onPress={onMove}
                      testID={`${testID}.move`}
                    />
                  </View>
                ) : null}
              </View>
            )}

            {/* The store's records and where its money sits, for whoever may read them. */}
            {mayRead && (onHistory !== undefined || onPositions !== undefined || showChecks) ? (
              <View style={styles.links}>
                <Rows style={bleedMargins(bleed)}>
                  {/* Payments an owner still has to find on the statement: listed only while some wait. */}
                  {!showChecks || toCheck === null ? null : (
                    <ListRow
                      bleed={bleed}
                      primaryText={tm('money.checks.title')}
                      // What is missing leads, in red: money that may never have come in.
                      secondaryAside={
                        <>
                          {toCheck.missing === 0 ? null : (
                            <Chip
                              icon="rejected"
                              tone="danger"
                              label={tm('money.checks.missingCount', {
                                count: String(toCheck.missing),
                              })}
                              testID={`${testID}.checks.missing`}
                            />
                          )}
                          {toCheck.unchecked === 0 ? null : (
                            <Text style={styles.checksOpen} testID={`${testID}.checks.unchecked`}>
                              {tm('money.checks.summary', {
                                count: `${String(toCheck.unchecked)}${toCheck.more ? '+' : ''}`,
                              })}
                            </Text>
                          )}
                        </>
                      }
                      onPress={onChecks}
                      showChevron
                      testID={`${testID}.checks.open`}
                    />
                  )}
                  {onHistory === undefined ? null : (
                    <ListRow
                      bleed={bleed}
                      primaryText={tm('money.history.open')}
                      secondaryText={tm('money.history.openHint')}
                      onPress={onHistory}
                      showChevron
                      testID={`${testID}.history`}
                    />
                  )}
                  {onPositions === undefined ? null : (
                    <ListRow
                      bleed={bleed}
                      primaryText={tm('money.positions.open')}
                      secondaryText={tm('money.positions.openHint')}
                      onPress={onPositions}
                      showChevron
                      testID={`${testID}.positions`}
                    />
                  )}
                </Rows>
              </View>
            ) : null}

            {turnedDown.length === 0 ? null : (
              <Section title={tm('money.kas.turnedDown')} testID={`${testID}.turnedDown`}>
                <Rows>
                  {turnedDown.map((row) => (
                    <AmountRow
                      key={row.id}
                      label={ta(approvalKindKey(row.kind))}
                      detail={[about(row), [row.decidedByName, row.note].filter(Boolean).join(': ')]
                        .filter(Boolean)
                        .join(' · ')}
                      value={row.amount}
                      onPress={onHistory}
                      testID={`${testID}.turnedDown.${row.id}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}

            <ActionErrorBanner
              errorCode={record.runner.errorCode}
              onDismiss={record.runner.clearError}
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
                        action={
                          <Button
                            label={tm('money.cashOut.record')}
                            variant="secondary"
                            size="compact"
                            disabled={record.runner.busy}
                            onPress={() => record.ask(request)}
                            testID={`${testID}.cashOut.${request.entryId}.record`}
                          />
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
                        testID={`${testID}.cashOutWaiting.${request.entryId}`}
                      />
                    );
                  })}
                </Rows>
              </Section>
            )}

            {difference === null ? null : (
              <Section title={tm('money.kas.difference')} testID={`${testID}.differences`}>
                {/* Who counted leads and when sits under it, so the date never shares a line with
                    the words for the difference. */}
                <AmountRow
                  label={
                    maySettle
                      ? (runtime.nameOf(difference.countedBy) ?? tm('money.kas.difference'))
                      : tm('money.kas.waitingOwner')
                  }
                  detail={`${keepNumbersWhole(formatDate(difference.countedAt))} ${formatTime(difference.countedAt)}`}
                  value={differenceText(difference.difference)}
                  tone={difference.difference < 0 ? 'danger' : 'text'}
                  onPress={maySettle ? () => onSettle(difference) : undefined}
                  testID={`${testID}.difference.${difference.id}`}
                />
              </Section>
            )}
          </>
        }
        end={
          !hasSide ? null : (
            <>
              {/* Today's takings add up to what should be in the drawer: not for a blind count. */}
              {showsTakings ? (
                <Section title={tm('money.kas.inToday')} testID={`${testID}.in`}>
                  {moneyIn.methods.length === 0 && moneyIn.refunded === 0 ? (
                    <Text style={styles.muted}>{tm('money.kas.nothingIn')}</Text>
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
                        label={about === null ? tm(label) : `${tm(label)} · ${about}`}
                        detail={[formatTime(entry.createdAt), entry.reason]
                          .filter(Boolean)
                          .join(' · ')}
                        value={delta}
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
                        detail={[
                          row.customer === null ? null : row.documentLabel,
                          tm('money.kas.since', { date: formatDate(row.since) }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        value={row.balance}
                        onPress={mayReceive ? () => onReceive(row) : undefined}
                        testID={`${testID}.owed.${row.documentId}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}

              {open.owedBack.length === 0 ? null : (
                <Section title={tm('money.kas.owedBack')} testID={`${testID}.owedBack`}>
                  <Text style={styles.muted}>{tm('money.kas.owedBackHint')}</Text>
                  <Rows>
                    {open.owedBack.map((row) => (
                      <AmountRow
                        key={row.documentId}
                        label={row.customer ?? row.documentLabel}
                        detail={row.customer === null ? undefined : row.documentLabel}
                        value={-row.balance}
                        onPress={mayReceive ? () => onRefund(row) : undefined}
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
  lead: { ...type.heading, color: color.text },
  drawers: { marginBottom: space.md },
  drawerAction: { marginTop: space.md },
  links: { marginTop: space.md },
});
