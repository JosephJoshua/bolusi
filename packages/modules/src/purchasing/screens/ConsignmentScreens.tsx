/**
 * A supplier's Titip jual on the phone: the section of their page (what is on the shelf, what the
 * pieces gone come to, the visits), "Terima barang titip jual", "Ambil kembali" and the statement
 * sent to the supplier. The rules and the words live in consignment-page.tsx and
 * consignment-message.ts; these only draw them.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  Button,
  Card,
  QuantityStepper,
  Rows,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { limitText } from '../../screen-kit/index.js';
import type { DiscardGuard } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { whatsAppNumber } from '../../shared/whatsapp.js';
import { sendToSupplier } from './send-message.js';
import type { ConsignmentItemRow, SupplierConsignmentRow } from '../consignment/queries.js';
import { statementMessage } from '../consignment-message.js';
import {
  STATEMENT_START_KEY,
  consignmentItemFacts,
  consignmentOwedFact,
  consignmentSoldLine,
  consignmentVisitLine,
  hasConsignment,
  statementStartShown,
  statementStarts,
  useConsignmentVisit,
  useStatementPeriod,
  useSupplierConsignment,
  visitGroups,
  type ConsignmentDirection,
} from '../consignment-page.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { tp } from '../i18n.js';
import type { SupplierRow } from '../queries.js';
import type { PaymentRow } from '../payments/queries.js';
import { useOrderStoreName } from '../runtime.js';
import { PaymentLines } from './PaymentLines.js';

/** What the section asks the surface to open. */
export type ConsignmentTask =
  | {
      readonly kind: 'visit';
      readonly direction: ConsignmentDirection;
      readonly items: readonly ConsignmentItemRow[];
    }
  | { readonly kind: 'report' }
  | { readonly kind: 'pay'; readonly owed: number }
  | { readonly kind: 'voidPayment'; readonly payment: PaymentRow };

/** The supplier page's Titip jual section; nothing for a supplier who never had any. */
export function ConsignmentSection({
  consignment,
  canMove,
  canPay,
  onTask,
  testID,
}: {
  readonly consignment: SupplierConsignmentRow | null;
  readonly canMove: boolean;
  readonly canPay: boolean;
  readonly onTask: (task: ConsignmentTask) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!hasConsignment(consignment)) return null;
  const { items, money, visits, payments } = consignment;
  const held = items.some((item) => item.onHand > 0 || item.rusak > 0);
  const owed = money === null ? null : consignmentOwedFact(money);
  return (
    <Section
      title={tp('purchasing.consignment.title')}
      action={
        money === null ? undefined : (
          <TextButton
            label={tp('purchasing.consignment.report')}
            onPress={() => onTask({ kind: 'report' })}
            testID={`${testID}.report`}
          />
        )
      }
      testID={testID}
    >
      {money === null || owed === null ? null : (
        <View style={styles.owed} testID={`${testID}.owed`}>
          <View style={styles.owedText}>
            <Text style={styles.owedLabel}>{owed.label}</Text>
            {owed.amount === null ? null : (
              <Text style={styles.owedAmount} testID={`${testID}.owed.value`}>
                {formatMoney(owed.amount)}
              </Text>
            )}
          </View>
          {canPay && money.owed > 0 ? (
            <Button
              label={tp('purchasing.consignment.pay')}
              accessibilityLabel={tp('purchasing.consignment.payTitle')}
              variant="secondary"
              size="compact"
              onPress={() => onTask({ kind: 'pay', owed: money.owed })}
              testID={`${testID}.pay`}
            />
          ) : null}
        </View>
      )}
      <Rows>
        {items.map((item) => {
          const sold = consignmentSoldLine(item);
          return (
            <View key={item.itemId} style={styles.item} testID={`${testID}.item.${item.itemId}`}>
              <Text style={styles.itemName}>{item.name}</Text>
              <View style={styles.facts}>
                {consignmentItemFacts(item).map((fact) => (
                  <Text key={fact} style={styles.fact}>
                    {fact}
                  </Text>
                ))}
              </View>
              {sold === null ? null : (
                <View style={styles.sold}>
                  <Text style={styles.soldLabel}>{sold.label}</Text>
                  <Text style={styles.amount}>{sold.amount}</Text>
                </View>
              )}
            </View>
          );
        })}
      </Rows>
      {canMove ? (
        <View style={styles.actions}>
          <Button
            label={tp('purchasing.consignment.receive')}
            variant="secondary"
            fill
            onPress={() => onTask({ kind: 'visit', direction: 'in', items })}
            testID={`${testID}.receive`}
          />
          {held ? (
            <View style={styles.takeBack}>
              <TextButton
                label={tp('purchasing.consignment.takeBack')}
                onPress={() => onTask({ kind: 'visit', direction: 'out', items })}
                testID={`${testID}.takeBack`}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {payments.length === 0 ? null : (
        <View style={styles.visits} testID={`${testID}.payments`}>
          <Text style={styles.visitsTitle}>{tp('purchasing.pay.payments')}</Text>
          <PaymentLines
            rows={payments}
            onVoid={canPay ? (payment) => onTask({ kind: 'voidPayment', payment }) : null}
            testID={`${testID}.payment`}
          />
        </View>
      )}
      {visits.length === 0 ? null : (
        <View style={styles.visits} testID={`${testID}.visits`}>
          <Text style={styles.visitsTitle}>{tp('purchasing.consignment.history')}</Text>
          <Rows>
            {visits.map((visit) => {
              const line = consignmentVisitLine(visit);
              return (
                <View key={visit.id} style={styles.visit} testID={`${testID}.visit.${visit.id}`}>
                  <Text style={styles.visitTitle}>{line.title}</Text>
                  <Text style={styles.visitMeta}>{line.meta}</Text>
                </View>
              );
            })}
          </Rows>
        </View>
      )}
    </Section>
  );
}

export interface ConsignmentVisitStepProps {
  readonly chrome: ScreenChrome;
  readonly supplier: Pick<SupplierRow, 'id' | 'name'>;
  readonly direction: ConsignmentDirection;
  readonly items: readonly ConsignmentItemRow[];
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** "Terima barang titip jual" or "Ambil kembali": how many of each of the supplier's items. */
export function ConsignmentVisitStep({
  chrome,
  supplier,
  direction,
  items,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'purchasing.consignmentVisit',
}: ConsignmentVisitStepProps): React.JSX.Element {
  const form = useConsignmentVisit(direction, supplier.id, items, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: entryDiscardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tp(
        direction === 'in'
          ? 'purchasing.consignment.receiveTitle'
          : 'purchasing.consignment.takeBackTitle',
      )}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={form.primaryLabel}
      onPrimary={form.save}
      primaryDisabled={form.gap !== null}
      primaryHint={form.gap ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.payee}>{supplier.name}</Text>
      {form.lines.length === 0 ? (
        <Text style={styles.empty} testID={`${testID}.empty`}>
          {tp('purchasing.consignment.nothingHere')}
        </Text>
      ) : (
        <View style={styles.lines}>
          <Rows>
            {visitGroups(form.lines).map((group) => (
              <View key={group.itemId} style={styles.group}>
                <Text style={styles.name}>{group.name}</Text>
                {group.lines.map((line) => (
                  <View key={line.key} style={styles.line} testID={`${testID}.line.${line.key}`}>
                    <Text style={styles.place}>{line.detail}</Text>
                    <QuantityStepper
                      label={tp('purchasing.consignment.qty', { name: line.name })}
                      labelShown={false}
                      value={line.qty}
                      onChange={(qty) => form.setQty(line.key, qty)}
                      min={0}
                      max={line.max}
                      decreaseLabel={tp('purchasing.form.decrease')}
                      increaseLabel={tp('purchasing.form.increase')}
                      limitLabel={limitText}
                      testID={`${testID}.line.${line.key}.qty`}
                    />
                  </View>
                ))}
              </View>
            ))}
          </Rows>
        </View>
      )}
      <View style={styles.note}>
        <TextInput
          label={tp('purchasing.consignment.note')}
          value={form.note}
          onChangeText={form.setNote}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

export interface ConsignmentReportStepProps {
  readonly chrome: ScreenChrome;
  readonly supplier: Pick<SupplierRow, 'id' | 'name' | 'phone'>;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** "Kirim laporan": the statement as it will be sent, counted from the day picked. */
export function ConsignmentReportStep({
  chrome,
  supplier,
  onCancel,
  testID = 'purchasing.consignmentReport',
}: ConsignmentReportStepProps): React.JSX.Element {
  const period = useStatementPeriod();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const { query } = useSupplierConsignment(supplier.id, period.since, retry);
  // Whether Titip jual was ever paid does not change with the period, so the choices stay put
  // while another period loads.
  const [everPaid, setEverPaid] = useState<boolean | null>(null);
  const storeName = useOrderStoreName();
  const statement = query.status === 'ready' ? query.data : null;
  const paidNow = statement === null ? null : statement.lastPaidAt !== null;
  useEffect(() => {
    if (paidNow !== null) setEverPaid(paidNow);
  }, [paidNow]);
  const shown = statementStartShown(period, statement);
  const input =
    statement === null
      ? null
      : {
          supplierName: supplier.name,
          supplierPhone: supplier.phone,
          storeName,
          today: Date.now(),
          statement,
        };
  const reachable = whatsAppNumber(supplier.phone) !== null;
  const send = (): void => {
    if (input === null) return;
    void sendToSupplier(supplier.phone, statementMessage(input)).then((said) => {
      if (said !== null) setFailed(true);
    });
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.consignment.reportTitle')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={tp(reachable ? 'purchasing.consignment.send' : 'purchasing.consignment.share')}
      onPrimary={send}
      primaryDisabled={input === null}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      notice={failed ? tp('purchasing.message.sendFailed') : null}
      onClearNotice={() => setFailed(false)}
      testID={testID}
    >
      <Text style={styles.payee}>{supplier.name}</Text>
      {everPaid === false ? (
        <Text style={styles.detail} testID={`${testID}.neverPaid`}>
          {tp('purchasing.consignment.neverPaid')}
        </Text>
      ) : null}
      <Section title={tp('purchasing.consignment.period')} testID={`${testID}.period`}>
        <SegmentedControl
          options={statementStarts(everPaid === true).map((start) => ({
            value: start,
            label: tp(STATEMENT_START_KEY[start]).replaceAll(' ', '\u00A0'),
          }))}
          value={shown}
          onChange={period.setStart}
          testID={`${testID}.start`}
        />
        {shown === 'other' ? (
          <View style={styles.note}>
            <DayField
              label={tp('purchasing.consignment.dateField')}
              value={period.day}
              onChange={period.setDay}
              now={Date.now()}
              max={Date.now()}
              testID={`${testID}.date`}
            />
          </View>
        ) : null}
      </Section>
      {period.since === null ? null : (
        <Section title={tp('purchasing.consignment.preview')} testID={`${testID}.preview`}>
          <QueryView
            query={query}
            onBack={onCancel}
            onRetry={() => setRetry((n) => n + 1)}
            testID={`${testID}.query`}
          >
            {() =>
              input === null ? null : (
                <Card testID={`${testID}.message`}>
                  <Text style={styles.message} selectable>
                    {statementMessage(input)}
                  </Text>
                </Card>
              )
            }
          </QueryView>
        </Section>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // What is left to pay leads the section: its amount a step larger, "Bayar" level with it.
  owed: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    marginBottom: space.sm,
  },
  owedText: { flexShrink: 1 },
  owedLabel: { ...type.caption, color: color.textMuted },
  owedAmount: { ...type.title, color: color.text, ...numeric },
  // One left edge with the section's title; the name takes the whole width.
  item: { paddingVertical: space.md, gap: space.xs },
  itemName: { ...type.bodyBold, color: color.text },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  fact: { ...type.bodySm, color: color.textMuted },
  sold: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
  },
  soldLabel: { ...type.bodySm, color: color.text, flexShrink: 1 },
  amount: { ...type.bodyBold, color: color.text, ...numeric },
  actions: { marginTop: space.md, gap: space.sm },
  takeBack: { alignItems: 'center' },
  visits: { marginTop: space.lg },
  visitsTitle: { ...type.caption, color: color.textMuted },
  visit: { paddingVertical: space.sm },
  visitTitle: { ...type.bodySm, color: color.text },
  visitMeta: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  payee: { ...type.heading, color: color.text },
  detail: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  empty: { ...type.body, color: color.textMuted, marginTop: space.lg },
  lines: { marginTop: space.md },
  group: { paddingVertical: space.md, gap: space.sm },
  // The label and its stepper share a row where both fit, else the stepper goes under its label.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
    rowGap: space.sm,
  },
  name: { ...type.bodyBold, color: color.text },
  place: { ...type.bodySm, color: color.text, flexGrow: 1, flexShrink: 1, flexBasis: 128 },
  note: { marginTop: space.lg },
  message: { ...type.bodySm, color: color.text },
});
