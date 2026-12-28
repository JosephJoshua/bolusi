/**
 * Gaji on a phone: the store's people with this month's pay and their kasbon, and one person's
 * pay: their salary and rate, the commission they earned per servisan since the last payout, their
 * kasbon and its history, and the months paid. Each task opens as its own step.
 */
import { formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  Amount,
  AmountRow,
  AppShell,
  BottomActions,
  Banner,
  Button,
  CoachedView,
  Chip,
  color,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  LoadingState,
  Fact,
  FactGrid,
  ListRow,
  Rows,
  Sheet,
  space,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  ActionErrorBanner,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { ta } from '../../approvals/i18n.js';

import type { PayAbilities } from '../access.js';
import {
  kasbonOf,
  statementFor,
  thrPayable,
  useOwnPay,
  usePersonPay,
  type PayUndo,
} from '../forms.js';
import { tpay } from '../i18n.js';
import type { KasbonStatement, PayStatement } from '../queries.js';
import type { BpjsTerms } from '../bpjs.js';
import type { TaxOpeningAsk } from '../pph21.js';
import {
  correctionsOf,
  dayText,
  deviceText,
  extraFrom,
  extraLabel,
  kasbonLines,
  kasbonOverNotice,
  commissionBeforeText,
  salaryLessText,
  monthFigures,
  monthPayable,
  monthPayout,
  monthText,
  nameWhole,
  payoutParts,
  taxYearLines,
  refusedText,
  taxYearNote,
  taxYearSettled,
  rateText,
  showsExtras,
  showsServisan,
  thrFacts,
  thrLine,
  repaymentLabel,
  usePayAccountNames,
  useAskedText,
  useStaffName,
  whenInText,
  whenText,
  kasbonFact,
} from '../statement-view.js';
import { usePaySlip, type PaySlipActions } from '../slip-output.js';
import type { ThrDue, ThrTerms } from '../thr.js';
import { REPAIR_DOCUMENT_KIND } from '../../repair/money-document.js';
import { RecordPressRow } from '../../screen-kit/screens/record-name.js';
import { SALES_DOCUMENT_KIND } from '../../sales/constants.js';

// ── one person ─────────────────────────────────────────────────────────────────────────────────

export interface PersonPayProps {
  readonly chrome: ScreenChrome;
  readonly userId: string;
  readonly now: () => number;
  readonly hideBack?: boolean | undefined;
  readonly onBack: () => void;
  readonly onPay: (statement: PayStatement, at: number) => void;
  readonly onKasbon: () => void;
  readonly onRepay: (balance: number) => void;
  readonly onTerms: (statement: PayStatement) => void;
  readonly onAdjust: (statement: PayStatement) => void;
  readonly onKasbonCut: (kasbon: KasbonStatement) => void;
  readonly onTaxOpening: (ask: TaxOpeningAsk, bpjs: BpjsTerms | null) => void;
  readonly onThrTerms: (terms: ThrTerms | null) => void;
  readonly onThr: (due: ThrDue, statement: PayStatement) => void;
  readonly onBonus: (statement: PayStatement) => void;
  readonly onUndo: (undo: PayUndo) => void;
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

export function PersonPay({
  chrome,
  userId,
  now,
  hideBack = false,
  onBack,
  onPay,
  onKasbon,
  onRepay,
  onTerms,
  onAdjust,
  onKasbonCut,
  onTaxOpening,
  onThrTerms,
  onThr,
  onBonus,
  onUndo,
  notice,
  onClearNotice,
  testID = 'pay.person',
}: PersonPayProps): React.JSX.Element {
  const {
    pay,
    can,
    name,
    former,
    setsTerms,
    setsThr,
    waiting,
    refused,
    offersKasbon,
    withdraw,
    askWithdraw,
  } = usePersonPay(userId, now);
  const askedText = useAskedText();
  const [, setReload] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const statement =
    pay.status === 'ready' && pay.data.kind === 'statement' ? pay.data.statement : null;
  const paySlip = usePaySlip(statement);
  const kasbon = pay.status === 'ready' ? kasbonOf(pay.data) : null;
  const over = kasbonOverNotice(userId, kasbon, can);
  const title = name ?? tpay('pay.place.title');
  const payable = statement !== null && can.pay && monthPayable(statement);
  // The rarer moves wait behind "Lainnya": kasbon paid back early, commission by hand and every
  // correction.
  const more = [
    ...(kasbon !== null && kasbon.balance > 0 && can.givesKasbon
      ? [
          {
            key: 'repay',
            label: tpay('pay.person.repay'),
            danger: false,
            onPress: () => onRepay(kasbon.balance),
          },
        ]
      : []),
    ...(kasbon !== null && kasbon.balance > 0 && can.manage
      ? [
          {
            key: 'cut',
            label: tpay('pay.kasbon.cutTitle'),
            danger: false,
            onPress: () => onKasbonCut(kasbon),
          },
        ]
      : []),
    ...(statement !== null && can.manage
      ? [
          {
            key: 'adjust',
            label: tpay('pay.person.adjust'),
            danger: false,
            onPress: () => onAdjust(statement),
          },
        ]
      : []),
    ...(statement !== null && can.manage && statement.taxOpening !== null
      ? [
          {
            key: 'taxOpening',
            label: tpay('pay.taxOpening.title'),
            danger: false,
            onPress: () =>
              onTaxOpening(statement.taxOpening!, statement.bpjsOn ? statement.bpjsTerms : null),
          },
        ]
      : []),
    // Near its deadline the THR has a button of its own on the page.
    ...(statement !== null &&
    can.manage &&
    thrPayable(statement.thrDue, now()) &&
    !statement.thrDue.remind
      ? [
          {
            key: 'thr',
            label: tpay('pay.thr.pay'),
            danger: false,
            onPress: () => onThr(statement.thrDue!, statement),
          },
        ]
      : []),
    ...(statement !== null && setsThr && statement.thrTerms !== null
      ? [
          {
            key: 'thrTerms',
            label: tpay('pay.thr.change'),
            danger: false,
            onPress: () => onThrTerms(statement.thrTerms),
          },
        ]
      : []),
    ...(statement !== null && can.pay
      ? statement.unpaid.map((unpaid) => ({
          key: `payMonth.${unpaid.month}`,
          label: tpay('pay.person.payMonth', { month: monthText(unpaid.month) }),
          danger: false,
          otherMonth: true,
          onPress: () => onPay(statementFor(statement, unpaid), now()),
        }))
      : []),
    ...correctionsOf(userId, statement, kasbon, can).map((item) => ({
      key: item.key,
      label: item.label,
      danger: true,
      onPress: () => onUndo(item.undo),
    })),
  ];

  const nextStep = payable ? (
    <Button
      // The month is the payout's heading; on the button it wrapped the dock at a large font.
      label={tpay('pay.person.pay')}
      onPress={() => onPay(statement, now())}
      testID={`${testID}.pay`}
    />
  ) : offersKasbon ? (
    <Button label={tpay('pay.board.giveKasbon')} onPress={onKasbon} testID={`${testID}.kasbon`} />
  ) : undefined;
  // With no next step (a kasbon waits on the owner), the likeliest other move takes its place,
  // never a correction or another month's pay; "Lainnya" keeps the rest.
  const lead =
    nextStep === undefined
      ? more.find((item) => !item.danger && !('otherMonth' in item))
      : undefined;
  const rest = lead === undefined ? more : more.filter((item) => item !== lead);
  // The other moves sit in "Lainnya" beside the next step, not in a row of the page.
  const bottomAction =
    nextStep === undefined && more.length === 0 ? undefined : (
      <BottomActions
        primary={
          lead === undefined ? (
            nextStep
          ) : (
            <Button
              label={lead.label}
              variant="secondary"
              onPress={lead.onPress}
              testID={`${testID}.more.${lead.key}`}
            />
          )
        }
        more={
          rest.length === 0 ? undefined : (
            <Button
              label={tpay('pay.person.more')}
              variant="secondary"
              onPress={() => setMoreOpen(true)}
              testID={`${testID}.more.open`}
            />
          )
        }
      />
    );

  const asked = waiting[0];
  const banner =
    notice !== null && notice !== undefined ? (
      <Banner variant="info" message={notice} onPress={onClearNotice} testID={`${testID}.notice`} />
    ) : asked === undefined ? (
      refused === null ? undefined : (
        <Banner variant="danger" message={refusedText(refused)} testID={`${testID}.refused`} />
      )
    ) : (
      <Banner
        variant="warning"
        icon="clock"
        message={askedText(
          asked.requestedBy,
          waiting.reduce((sum, row) => sum + row.amount, 0),
        )}
        // Whoever asked takes it back here, under the words, when it is no longer needed.
        footer={
          askWithdraw === undefined ? undefined : (
            <TextButton
              label={ta('approvals.action.withdraw')}
              tone="danger"
              edge="start"
              onPress={askWithdraw}
              testID={`${testID}.asked.action`}
            />
          )
        }
        testID={`${testID}.asked`}
      />
    );

  return (
    <AppShell
      scrollable
      title={title}
      titleChip={
        former ? (
          <Chip label={tpay('pay.board.former')} icon="former" testID={`${testID}.former`} />
        ) : undefined
      }
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      bottomAction={bottomAction}
      banner={banner}
      overlay={
        withdraw.confirming !== null ? (
          <ConfirmSheet
            title={withdraw.copy.title}
            message={withdraw.copy.message}
            confirmLabel={withdraw.copy.confirm}
            onConfirm={withdraw.confirm}
            cancelLabel={t('core.action.back')}
            onCancel={withdraw.cancel}
            testID={`${testID}.withdrawConfirm`}
          />
        ) : paySlip.slip !== null ? (
          <PaySlipSheet slip={paySlip.slip} />
        ) : moreOpen ? (
          <Sheet
            title={tpay('pay.person.more')}
            closeLabel={t('core.action.close')}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          >
            <Rows style={styles.sheetRows}>
              {rest.map((item) => (
                <ListRow
                  key={item.key}
                  primaryText={item.label}
                  danger={item.danger}
                  onPress={() => {
                    setMoreOpen(false);
                    item.onPress();
                  }}
                  testID={`${testID}.more.${item.key}`}
                />
              ))}
            </Rows>
          </Sheet>
        ) : undefined
      }
      testID={testID}
    >
      <QueryView
        query={pay}
        onBack={onBack}
        onRetry={() => setReload((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {() => (
          <>
            <ActionErrorBanner
              errorCode={withdraw.runner.errorCode}
              onDismiss={withdraw.runner.clearError}
              testID={`${testID}.withdrawError`}
            />
            {over === null ? null : (
              <View style={styles.over}>
                <Banner
                  variant="warning"
                  message={over.message}
                  footer={
                    over.undo === null || over.label === null ? undefined : (
                      <TextButton
                        label={over.label}
                        edge="start"
                        onPress={() => {
                          if (over.undo !== null) onUndo(over.undo);
                        }}
                        testID={`${testID}.kasbonOver.action`}
                      />
                    )
                  }
                  testID={`${testID}.kasbonOver`}
                />
              </View>
            )}
            {statement === null ? null : (
              <MonthSummary
                statement={statement}
                onSlip={paySlip.open}
                onTerms={setsTerms ? () => onTerms(statement) : undefined}
                testID={testID}
              />
            )}
            {statement === null || !showsExtras(statement, can) ? null : (
              <ExtrasSection
                statement={statement}
                onSet={setsThr ? () => onThrTerms(null) : undefined}
                onThr={
                  can.manage && thrPayable(statement.thrDue, now())
                    ? () => onThr(statement.thrDue!, statement)
                    : undefined
                }
                onBonus={can.manage ? () => onBonus(statement) : undefined}
                testID={`${testID}.extras`}
              />
            )}
            {statement === null ? null : (
              <ServisanSection statement={statement} testID={`${testID}.servisan`} />
            )}
            {statement === null ? null : (
              <SalesSection statement={statement} testID={`${testID}.sales`} />
            )}
            {kasbon === null ? null : (
              <KasbonSection
                kasbon={kasbon}
                onKasbon={payable && offersKasbon ? onKasbon : undefined}
                first={statement === null}
                testID={`${testID}.kasbon`}
              />
            )}
            {statement === null ? null : (
              <TaxYearSection statement={statement} testID={`${testID}.taxYear`} />
            )}
            {statement === null ? null : (
              <PayoutsSection
                statement={statement}
                onSlip={paySlip.open}
                testID={`${testID}.payouts`}
              />
            )}
          </>
        )}
      </QueryView>
    </AppShell>
  );
}

/**
 * The month at the top: what it pays (or paid), big, then what that is made of. Once paid, when
 * and from where; before, what paying now would pay.
 */
function MonthSummary({
  statement,
  onTerms,
  onSlip,
  own = false,
  testID,
}: {
  readonly statement: PayStatement;
  readonly onTerms?: (() => void) | undefined;
  /** Opens the paid month's "Slip gaji"; absent where this device makes no paper. */
  readonly onSlip: PaySlipActions['open'];
  /** Read by the person themselves ("Gaji saya"). */
  readonly own?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  const accountName = usePayAccountNames();
  const month = monthText(statement.month);
  const figures = monthFigures(statement);
  const less = salaryLessText(statement);
  const paid = monthPayout(statement);
  const before = commissionBeforeText(statement);
  return (
    <Section
      first
      title={tpay(own && paid === null ? 'pay.person.ownMonth' : 'pay.person.month', { month })}
      action={
        onTerms === undefined || figures === null ? undefined : (
          <TextButton
            label={tpay('pay.person.setTerms')}
            onPress={onTerms}
            testID={`${testID}.setTerms`}
          />
        )
      }
      testID={`${testID}.summary`}
    >
      {figures === null ? (
        <>
          <Text style={styles.body} testID={`${testID}.salary`}>
            {tpay('pay.board.noTerms')}
          </Text>
          {onTerms === undefined ? null : (
            // The bar below holds the page's one filled button.
            <View style={styles.setTerms}>
              <Button
                label={tpay('pay.person.setTerms')}
                variant="secondary"
                onPress={onTerms}
                testID={`${testID}.setTerms`}
              />
            </View>
          )}
        </>
      ) : (
        <>
          <CoachedView testID={`${testID}.total`}>
            <Amount value={figures.paid} size="title" />
          </CoachedView>
          {paid !== null ? (
            <Text style={styles.status} testID={`${testID}.paidOn`}>
              {tpay('pay.person.paidOn', {
                time: whenInText(paid.createdAt),
                account: nameWhole(accountName(paid.account)),
              })}
            </Text>
          ) : own ? null : (
            <Text style={styles.status}>
              {tpay(monthPayable(statement) ? 'pay.person.unpaid' : 'pay.person.nothingDue')}
            </Text>
          )}
          <Rows style={styles.parts}>
            <AmountRow
              label={tpay(less === null ? 'pay.person.salary' : 'pay.payout.salary')}
              detail={less ?? undefined}
              value={figures.salary}
              testID={`${testID}.salary`}
            />
            {statement.percent === null && figures.commission === 0 ? null : (
              <AmountRow
                label={tpay('pay.person.rate')}
                detail={rateText(statement, own)}
                value={figures.commission}
                testID={`${testID}.owed`}
              />
            )}
            {figures.bonus === 0 ? null : (
              <AmountRow
                label={tpay('pay.person.bonus')}
                value={figures.bonus}
                testID={`${testID}.bonus`}
              />
            )}
            {figures.bpjs === 0 && figures.bpjsStore === 0 ? null : (
              <AmountRow
                label={tpay('pay.person.bpjs')}
                detail={tpay('pay.person.bpjsStore', { amount: formatMoney(figures.bpjsStore) })}
                value={-figures.bpjs}
                testID={`${testID}.bpjs`}
              />
            )}
            {figures.pph21 === 0 ? null : (
              <AmountRow
                label={tpay(figures.pph21 < 0 ? 'pay.person.pph21Refund' : 'pay.person.pph21')}
                value={-figures.pph21}
                testID={`${testID}.pph21`}
              />
            )}
            {figures.deduction === 0 ? null : (
              <AmountRow
                label={tpay('pay.person.deduction')}
                value={-figures.deduction}
                testID={`${testID}.deduction`}
              />
            )}
          </Rows>
          {before === null ? null : (
            <Text style={styles.meta} testID={`${testID}.before`}>
              {before}
            </Text>
          )}
          {paid === null || onSlip === undefined ? null : (
            <TextButton
              label={tpay('pay.slip.open')}
              edge="start"
              onPress={() => onSlip(paid)}
              testID={`${testID}.slip`}
            />
          )}
        </>
      )}
    </Section>
  );
}

/**
 * Small facts side by side (who, from where), each kept whole: a narrow line wraps between them,
 * never inside a name or amount, with a gap between pieces rather than a dot that could end a line.
 */
function Pieces({ parts }: { readonly parts: readonly string[] }): React.JSX.Element {
  return (
    <View style={styles.pieces}>
      {parts.map((part) => (
        <Text key={part} style={styles.meta}>
          {part.length <= 22 ? nameWhole(part) : part}
        </Text>
      ))}
    </View>
  );
}

/** A line of history: what happened, by whom and when, and its amount; cancelled ones struck. */
function HistoryRow({
  label,
  who,
  at,
  note = null,
  amount,
  voided,
  children,
  after = null,
  testID,
}: {
  readonly label: string;
  /** From where and by whom, under the label; when it happened sits at the end. */
  readonly who: readonly string[];
  readonly at: number;
  readonly note?: string | null | undefined;
  readonly amount: number;
  readonly voided: string | null;
  readonly children?: React.ReactNode;
  /** What can be opened from the row, under all it says. */
  readonly after?: React.ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.historyRow} testID={testID}>
      <View style={styles.historyTop}>
        <Text style={voided === null ? styles.historyLabel : styles.historyLabelVoid}>{label}</Text>
        <Amount value={amount} tone={voided === null ? 'text' : 'struck'} />
      </View>
      {children}
      <View style={styles.historyTop}>
        <Pieces parts={who} />
        <Text style={styles.meta}>{whenText(at)}</Text>
      </View>
      {note === null ? null : <Text style={styles.meta}>{note}</Text>}
      {voided === null ? null : (
        <Text style={styles.meta}>{tpay('pay.person.voided', { reason: voided })}</Text>
      )}
      {after}
    </View>
  );
}

function KasbonSection({
  kasbon,
  onKasbon,
  first,
  hideEmpty = false,
  testID,
}: {
  readonly kasbon: KasbonStatement;
  /** A second way to give one, when the bottom action is the payout. */
  readonly onKasbon?: (() => void) | undefined;
  readonly first: boolean;
  /** Leave the section out when there was never a kasbon ("Gaji saya"). */
  readonly hideEmpty?: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  const lines = kasbonLines(kasbon, READ_ONLY);
  // Nothing to read until a first kasbon, unless this is where one is given.
  if ((hideEmpty || onKasbon === undefined) && lines.length === 0 && kasbon.balance === 0)
    return null;
  return (
    <Section
      title={tpay('pay.person.kasbonTitle')}
      first={first}
      action={
        onKasbon === undefined ? undefined : (
          <TextButton
            label={tpay('pay.board.giveKasbon')}
            onPress={onKasbon}
            testID={`${testID}.give`}
          />
        )
      }
      testID={testID}
    >
      {kasbon.balance === 0 && lines.length === 0 ? (
        <Text style={styles.body} testID={`${testID}.balance`}>
          {tpay('pay.person.noKasbon')}
        </Text>
      ) : (
        <>
          <FactGrid>
            <Fact {...kasbonFact(kasbon.balance)} testID={`${testID}.balance`} />
            {kasbon.balance > 0 ? (
              <Fact
                label={tpay('pay.person.installment')}
                value={formatMoney(kasbon.installment)}
              />
            ) : null}
          </FactGrid>
          {lines.length === 0 ? null : (
            <Rows testID={`${testID}.lines`}>
              {lines.map((line) =>
                line.kind === 'advance' ? (
                  <HistoryRow
                    key={line.row.id}
                    label={line.row.reason}
                    who={[accountName(line.row.account), by(line.row.createdBy)]}
                    at={line.row.createdAt}
                    amount={line.row.amount}
                    voided={line.row.voidReason}
                    testID={`${testID}.advance.${line.row.id}`}
                  />
                ) : (
                  <HistoryRow
                    key={line.row.id}
                    label={repaymentLabel(line.row, accountName)}
                    who={[by(line.row.createdBy)]}
                    at={line.row.createdAt}
                    // Paid back lowers what is owed: signed, so it never reads as more given.
                    amount={-line.row.amount}
                    voided={line.row.voidReason}
                    testID={`${testID}.repayment.${line.row.id}`}
                  />
                ),
              )}
            </Rows>
          )}
        </>
      )}
    </Section>
  );
}

/**
 * THR and bonus: the THR someone is to be paid next and by when, then each one given, newest first.
 * Near its deadline the THR is said to be due and is paid from here.
 */
function ExtrasSection({
  statement,
  onSet,
  onThr,
  onBonus,
  testID,
}: {
  readonly statement: PayStatement;
  /** Choosing the holiday the THR goes with, while none is. */
  readonly onSet?: (() => void) | undefined;
  readonly onThr?: (() => void) | undefined;
  readonly onBonus?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  const { thrDue: due, thrTerms, given } = statement;
  const facts = due === null ? null : thrFacts(due);
  const notice = thrLine(due);
  return (
    <Section
      title={tpay('pay.thr.title')}
      action={
        onBonus === undefined ? undefined : (
          <TextButton
            label={tpay('pay.bonus.give')}
            onPress={onBonus}
            testID={`${testID}.giveBonus`}
          />
        )
      }
      testID={testID}
    >
      {thrTerms !== null || onSet === undefined ? null : (
        <View style={styles.unset}>
          <Text style={[styles.body, styles.unsetText]} testID={`${testID}.unset`}>
            {tpay('pay.thr.unset')}
          </Text>
          <Button
            label={tpay('pay.thr.set')}
            variant="secondary"
            size="compact"
            onPress={onSet}
            testID={`${testID}.set`}
          />
        </View>
      )}
      {notice === null ? null : (
        <View style={styles.over}>
          <Banner
            variant="warning"
            icon="clock"
            message={notice}
            footer={
              onThr === undefined ? undefined : (
                <TextButton
                  label={tpay('pay.thr.pay')}
                  edge="start"
                  onPress={onThr}
                  testID={`${testID}.payThr`}
                />
              )
            }
            testID={`${testID}.due`}
          />
        </View>
      )}
      {facts === null ? null : notice === null ? (
        <Text style={styles.body} testID={`${testID}.next`}>
          {tpay('pay.thr.next', { holiday: facts.holiday })}
        </Text>
      ) : (
        <Text style={styles.body} testID={`${testID}.basis`}>
          {facts.holiday} · {facts.basis}
        </Text>
      )}
      {given.length === 0 ? null : (
        <Rows testID={`${testID}.lines`}>
          {given.map((row) => (
            <HistoryRow
              key={row.id}
              label={extraLabel(row)}
              who={[extraFrom(row, accountName), by(row.createdBy)]}
              at={row.createdAt}
              note={row.kind === 'thr' ? row.note : null}
              amount={row.amount}
              voided={row.voidReason}
              testID={`${testID}.${row.id}`}
            />
          ))}
        </Rows>
      )}
    </Section>
  );
}

/** The most servisan shown before "Lihat semua". */
const SERVISAN_SHOWN = 5;

function ServisanSection({
  statement,
  testID,
}: {
  readonly statement: PayStatement;
  readonly testID: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  if (!showsServisan(statement)) return null;
  const newest = [...statement.servisan].reverse();
  const shown = all ? newest : newest.slice(0, SERVISAN_SHOWN);
  return (
    <Section title={tpay('pay.person.servisan')} testID={testID}>
      {statement.servisan.length === 0 ? (
        <Text style={styles.body}>{tpay('pay.person.servisanEmpty')}</Text>
      ) : (
        <Rows testID={`${testID}.lines`}>
          {shown.map((row) => (
            <RecordPressRow
              key={row.ticketId}
              record={{ kind: REPAIR_DOCUMENT_KIND, id: row.ticketId }}
              label={row.ticketNumber}
              style={styles.historyRow}
              testID={`${testID}.${row.ticketId}`}
            >
              {(link) => (
                <>
                  <View style={styles.historyTop}>
                    <Text style={[styles.historyLabel, link]}>{deviceText(row.device)}</Text>
                    {row.commission === null ? null : <Amount value={row.commission} />}
                  </View>
                  {row.commission === null ? (
                    <View style={styles.chipRow}>
                      <Chip label={tpay('pay.person.waitingPrice')} icon="clock" tone="warning" />
                    </View>
                  ) : null}
                  <View style={styles.historyTop}>
                    <Pieces
                      parts={[
                        keepCodeWhole(row.ticketNumber),
                        row.customer,
                        row.partCost === null
                          ? null
                          : tpay('pay.person.profit', {
                              amount: formatMoney(row.revenue - row.partCost),
                            }),
                      ].filter((part) => part !== null)}
                    />
                    <Text style={styles.meta}>{dayText(row.earnedAt)}</Text>
                  </View>
                </>
              )}
            </RecordPressRow>
          ))}
        </Rows>
      )}
      {all || newest.length <= SERVISAN_SHOWN ? null : (
        <ShowAll count={newest.length} onPress={() => setAll(true)} testID={`${testID}.all`} />
      )}
      {statement.adjustments.length === 0 ? null : (
        <AdjustmentRows statement={statement} testID={`${testID}.adjustments`} />
      )}
    </Section>
  );
}

function SalesSection({
  statement,
  testID,
}: {
  readonly statement: PayStatement;
  readonly testID: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  // An empty list repeats the commission of nothing already in the breakdown.
  if (statement.sales.length === 0) return null;
  const newest = [...statement.sales].reverse();
  const shown = all ? newest : newest.slice(0, SERVISAN_SHOWN);
  return (
    <Section title={tpay('pay.person.sales')} testID={testID}>
      <Rows testID={`${testID}.lines`}>
        {shown.map((row) => (
          <RecordPressRow
            key={row.saleId}
            record={{ kind: SALES_DOCUMENT_KIND, id: row.saleId, at: row.earnedAt }}
            label={row.saleNumber}
            style={styles.historyRow}
            testID={`${testID}.${row.saleId}`}
          >
            {(link) => (
              <>
                <View style={styles.historyTop}>
                  <Text style={[styles.historyLabel, link]}>{keepCodeWhole(row.saleNumber)}</Text>
                  {row.commission === null ? null : <Amount value={row.commission} />}
                </View>
                {/* On its own row: beside the number it runs off a phone at a large font. */}
                {row.commission === null ? (
                  <View style={styles.chipRow}>
                    <Chip label={tpay('pay.person.waitingCost')} icon="clock" tone="warning" />
                  </View>
                ) : null}
                <View style={styles.historyTop}>
                  <Pieces
                    parts={
                      row.goodsCost === null
                        ? [tpay('pay.person.sold', { amount: formatMoney(row.revenue) })]
                        : [
                            tpay('pay.person.sold', { amount: formatMoney(row.revenue) }),
                            tpay('pay.person.profit', {
                              amount: formatMoney(row.revenue - row.goodsCost),
                            }),
                          ]
                    }
                  />
                  <Text style={styles.meta}>{dayText(row.earnedAt)}</Text>
                </View>
              </>
            )}
          </RecordPressRow>
        ))}
      </Rows>
      {all || newest.length <= SERVISAN_SHOWN ? null : (
        <ShowAll count={newest.length} onPress={() => setAll(true)} testID={`${testID}.all`} />
      )}
    </Section>
  );
}

/** Under the rows shown: the long section title leaves no room for it beside it. */
function ShowAll({
  count,
  onPress,
  testID,
}: {
  readonly count: number;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.showAll}>
      <TextButton
        label={tpay('pay.person.showAll', { count })}
        onPress={onPress}
        edge="end"
        testID={testID}
      />
    </View>
  );
}

function AdjustmentRows({
  statement,
  testID,
}: {
  readonly statement: PayStatement;
  readonly testID: string;
}): React.JSX.Element {
  const by = useStaffName();
  return (
    <View style={styles.subsection}>
      <Text style={styles.subTitle}>{tpay('pay.person.adjustments')}</Text>
      <Rows testID={testID}>
        {statement.adjustments.map((row) => (
          <HistoryRow
            key={row.id}
            label={row.reason}
            who={[by(row.createdBy)]}
            at={row.createdAt}
            amount={row.amount}
            voided={row.voidReason}
            testID={`${testID}.${row.id}`}
          />
        ))}
      </Rows>
    </View>
  );
}

/** The year's PPh 21 so far, as the A1 slip reports it; nothing while no month was taxed. */
function TaxYearSection({
  statement,
  testID,
}: {
  readonly statement: PayStatement;
  readonly testID: string;
}): React.JSX.Element | null {
  if (statement.taxYear === null) return null;
  const settled = taxYearSettled(statement);
  return (
    <Section
      title={tpay('pay.taxYear.title', { year: statement.month.slice(0, 4) })}
      testID={testID}
    >
      <Text style={styles.sectionHint}>{taxYearNote(statement)}</Text>
      <Rows testID={`${testID}.lines`}>
        {taxYearLines(statement.taxYear, statement.ptkp, settled).map((line) => (
          <AmountRow
            key={line.key}
            label={line.label}
            value={line.amount}
            strong={line.key === 'result'}
            testID={`${testID}.${line.key}`}
          />
        ))}
      </Rows>
    </Section>
  );
}

function PayoutsSection({
  statement,
  onSlip,
  testID,
}: {
  readonly statement: PayStatement;
  readonly onSlip: PaySlipActions['open'];
  readonly testID: string;
}): React.JSX.Element | null {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  // This month's payout is the summary at the top; the history is the months before it.
  const current = monthPayout(statement);
  const earlier = statement.payouts.filter((row) => row !== current);
  if (earlier.length === 0) return null;
  return (
    <Section title={tpay('pay.person.payouts')} testID={testID}>
      <Rows testID={`${testID}.lines`}>
        {earlier.map((row) => (
          <HistoryRow
            key={row.id}
            label={monthText(row.month)}
            who={[accountName(row.account), by(row.createdBy)]}
            at={row.createdAt}
            note={row.note}
            amount={row.paid}
            voided={row.voidReason}
            after={
              onSlip === undefined || row.voidReason !== null ? null : (
                <TextButton
                  label={tpay('pay.slip.open')}
                  edge="start"
                  onPress={() => onSlip(row)}
                  testID={`${testID}.${row.id}.slip`}
                />
              )
            }
            testID={`${testID}.${row.id}`}
          >
            {payoutParts(row).map((part) => (
              <View key={part.key} style={styles.part}>
                <Text style={styles.partLabel}>{part.label}</Text>
                <Text style={styles.partValue}>{formatMoney(part.amount)}</Text>
              </View>
            ))}
          </HistoryRow>
        ))}
      </Rows>
    </Section>
  );
}

/** The paid month's slip: sent as a PDF, or printed. */
function PaySlipSheet({
  slip,
}: {
  readonly slip: NonNullable<PaySlipActions['slip']>;
}): React.JSX.Element {
  return (
    <Sheet
      title={slip.title}
      closeLabel={t('core.action.close')}
      onClose={slip.close}
      testID="pay.slip"
    >
      <View style={styles.slip}>
        {slip.problem === null && slip.done === null ? null : (
          <Banner
            variant={slip.problem === null ? 'info' : 'danger'}
            message={slip.problem ?? slip.done ?? ''}
            testID="pay.slip.said"
          />
        )}
        {slip.pdf === null ? null : (
          <Button
            label={slip.pdf.label}
            disabled={slip.busy}
            onPress={slip.pdf.make}
            testID="pay.slip.pdf"
          />
        )}
        <Button
          label={tpay('pay.slip.print')}
          variant="secondary"
          disabled={slip.busy}
          onPress={slip.print}
          testID="pay.slip.print"
        />
      </View>
    </Sheet>
  );
}

/** What "Gaji saya" lets its reader do: read, nothing else. */
const READ_ONLY: PayAbilities = {
  view: true,
  kasbon: false,
  givesKasbon: false,
  pay: false,
  manage: false,
  bpjs: false,
};

export interface OwnPayProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

/**
 * "Gaji saya": the signed-in person's salary and rate, the commission they earned since their last
 * payout, their kasbon and the months paid, read live from the server. Nothing to change here.
 */
export function OwnPay({
  chrome,
  now,
  onBack,
  testID = 'pay.own',
}: OwnPayProps): React.JSX.Element {
  const { pay, retry } = useOwnPay(now);
  const paySlip = usePaySlip(pay.status === 'ready' ? pay.data : null);
  return (
    <AppShell
      scrollable
      title={tpay('pay.own.title')}
      overlay={paySlip.slip === null ? undefined : <PaySlipSheet slip={paySlip.slip} />}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      onBack={onBack}
      backLabel={t('core.action.back')}
      testID={testID}
    >
      {pay.status === 'loading' ? (
        <View testID={`${testID}.loading`}>
          <LoadingState variant="spinner" />
        </View>
      ) : pay.status === 'ready' ? (
        <>
          <MonthSummary statement={pay.data} own onSlip={paySlip.open} testID={testID} />
          {pay.data.given.length === 0 ? null : (
            // What was given; a THR still to come is the owner's to decide and tell.
            <ExtrasSection statement={{ ...pay.data, thrDue: null }} testID={`${testID}.extras`} />
          )}
          <ServisanSection statement={pay.data} testID={`${testID}.servisan`} />
          <SalesSection statement={pay.data} testID={`${testID}.sales`} />
          {pay.data.kasbon === undefined ? null : (
            <KasbonSection
              kasbon={pay.data.kasbon}
              first={false}
              hideEmpty
              testID={`${testID}.kasbon`}
            />
          )}
          <TaxYearSection statement={pay.data} testID={`${testID}.taxYear`} />
          <PayoutsSection statement={pay.data} onSlip={paySlip.open} testID={`${testID}.payouts`} />
        </>
      ) : (
        <ErrorState
          title={tpay(
            pay.status === 'failed' && pay.why === 'offline' ? 'pay.own.offline' : 'pay.own.failed',
          )}
          retryLabel={tpay('pay.own.retry')}
          onRetry={retry}
          testID={`${testID}.error`}
        />
      )}
    </AppShell>
  );
}

/** Shown beside the list on a wide screen before anyone is picked. */
export function NoPersonOpen({ testID = 'pay.noPerson' }: { readonly testID?: string }) {
  return <EmptyState title={tpay('pay.board.pickOne')} testID={testID} />;
}

const styles = StyleSheet.create({
  slip: { gap: space.sm, paddingBottom: space.lg },
  over: { marginBottom: space.lg },
  // Where every section's action stands.
  showAll: { flexDirection: 'row', justifyContent: 'flex-end' },
  setTerms: { marginTop: space.md, alignItems: 'flex-start' },
  unset: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    rowGap: space.sm,
  },
  unsetText: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  meta: { ...type.caption, color: color.textMuted },
  chipRow: { flexDirection: 'row' },
  // The sheet's rows reach its edges, so their text lines up with the sheet title.
  sheetRows: { marginHorizontal: -space.lg },
  pieces: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  body: { ...type.bodySm, color: color.textMuted },
  status: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  parts: { marginTop: space.md },
  historyRow: { paddingVertical: space.md, gap: space.xs },
  historyTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  historyLabel: { ...type.bodySm, fontWeight: '600', color: color.text, flex: 1 },
  historyLabelVoid: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.textMuted,
    flex: 1,
    textDecorationLine: 'line-through',
  },
  part: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  partLabel: { ...type.caption, color: color.textMuted, flexShrink: 1 },
  partValue: { ...type.caption, color: color.text },
  subsection: { marginTop: space.lg },
  subTitle: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  sectionHint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
});
