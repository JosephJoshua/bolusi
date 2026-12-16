/**
 * Supplier returns on the phone: a return being written (the supplier, the parts from good stock or
 * Rusak, and why), a return as it stands (what is still with the supplier and what came of the
 * rest), and the step that records what the supplier did with some of the parts.
 */
import { formatDayInText, formatDayTime, formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Chip,
  EmptyState,
  InlineAction,
  ListRow,
  QuantityStepper,
  Rows,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { useSendReturn, useSettleReturn, useVoidSupplierCredit } from '../actions.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  MAX_RETURN_REASON,
  PURCHASING_PERMISSION,
  RETURN_OUTCOMES,
  type ReturnOutcome,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import { wholeParts } from '../payments/pay-form.js';
import type { ReturnCreditRow, ReturnDetailRow } from '../returns/queries.js';
import {
  OUTCOME_LABEL,
  PLACE_LABEL,
  RETURN_PROBLEM_KEY,
  SETTLE_RETURN_PROBLEM_KEY,
  heldIn,
  lineOutcome,
  openReturnLines,
  outcomeHint,
  placesOf,
  removeReturnLine,
  returnChip,
  returnLineMax,
  returnProblem,
  setReturnPlace,
  setReturnQty,
  type ReturnDraft,
  creditWho,
} from '../returns/return-form.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import type { ReturnShippingRow } from '../claims/queries.js';
import { returnAllows, returnStage } from '../returns/machine.js';
import { ReturnShippingSection } from './ClaimScreens.js';

// ── the form ───────────────────────────────────────────────────────────────────────────────────

export interface ReturnFormProps {
  readonly chrome: ScreenChrome;
  readonly draft: ReturnDraft;
  readonly onChange: (draft: ReturnDraft) => void;
  readonly onPickPart: () => void;
  /** Opens the supplier pick step, for a list too long to show in place. */
  readonly onPickSupplier: () => void;
  readonly onDone: (returnId: string) => void;
  readonly onCancel: () => void;
  readonly dirty: boolean;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function ReturnForm({
  chrome,
  draft,
  onChange,
  onPickPart,
  onPickSupplier,
  onDone,
  onCancel,
  dirty,
  onRegisterDiscardGuard,
  testID = 'purchasing.returnForm',
}: ReturnFormProps): React.JSX.Element {
  const { runner, send } = useSendReturn(onDone);
  const discard = useDiscardConfirm({
    dirty,
    copy: {
      title: tp('purchasing.return.discard.title'),
      message: tp('purchasing.return.discard.message'),
      confirm: tp('purchasing.discard.confirm'),
      keep: tp('purchasing.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const [reloadNonce, setReloadNonce] = useState(0);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', {})).rows,
    `suppliers:${String(reloadNonce)}`,
  );
  const problem = returnProblem(draft);

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.return.form.title')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tp('purchasing.return.form.send')}
      onPrimary={() => send(draft)}
      primaryDisabled={problem !== null}
      primaryHint={problem === null ? undefined : tp(RETURN_PROBLEM_KEY[problem])}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Section title={tp('purchasing.return.form.supplier')} first testID={`${testID}.supplier`}>
        <QueryView
          query={suppliers}
          onBack={onCancel}
          onRetry={() => setReloadNonce((n) => n + 1)}
          testID={`${testID}.suppliers`}
        >
          {(rows) =>
            rows.length === 0 ? (
              <Text style={styles.muted}>{tp('purchasing.form.noSuppliers')}</Text>
            ) : (
              <PickField
                options={supplierOptions(rows)}
                value={draft.supplierId}
                onChange={(supplierId) => onChange({ ...draft, supplierId })}
                onOpen={onPickSupplier}
                placeholder={tp('purchasing.supplier.pick')}
                testID={`${testID}.supplier`}
              />
            )
          }
        </QueryView>
      </Section>

      <Section
        title={tp('purchasing.return.form.parts')}
        action={
          <TextButton
            label={tp('purchasing.return.form.addPart')}
            onPress={onPickPart}
            testID={`${testID}.addPart`}
          />
        }
        testID={`${testID}.lines`}
      >
        {draft.lines.length === 0 ? (
          <Text style={styles.muted}>{tp('purchasing.return.form.noParts')}</Text>
        ) : (
          <Rows>
            {draft.lines.map((line) => {
              const places = placesOf(line);
              const held = heldIn(line, line.place);
              return (
                <View
                  key={line.itemId}
                  style={styles.line}
                  testID={`${testID}.line.${line.itemId}`}
                >
                  <View style={styles.lineTop}>
                    <Text style={styles.lineName}>{line.name}</Text>
                    <TextButton
                      label={tp('purchasing.form.remove')}
                      accessibilityLabel={`${tp('purchasing.form.remove')} ${line.name}`}
                      tone="danger"
                      onPress={() => onChange(removeReturnLine(draft, line.itemId))}
                      edge="end"
                      testID={`${testID}.line.${line.itemId}.remove`}
                    />
                  </View>
                  {places.length > 1 ? (
                    <View style={styles.from}>
                      <Text style={styles.label}>{tp('purchasing.return.form.from')}</Text>
                      <SegmentedControl
                        options={places.map((place) => ({
                          value: place,
                          label: tp('purchasing.return.form.held', {
                            qty: heldIn(line, place),
                            place: tp(PLACE_LABEL[place]),
                          }),
                        }))}
                        value={line.place}
                        onChange={(place) => onChange(setReturnPlace(draft, line.itemId, place))}
                        size="compact"
                        testID={`${testID}.line.${line.itemId}.place`}
                      />
                    </View>
                  ) : null}
                  <QuantityStepper
                    label={tp('purchasing.return.form.qty')}
                    value={line.qty}
                    onChange={(qty) => onChange(setReturnQty(draft, line.itemId, qty))}
                    min={1}
                    max={Math.max(1, returnLineMax(line))}
                    decreaseLabel={tp('purchasing.form.decrease')}
                    increaseLabel={tp('purchasing.form.increase')}
                    caption={
                      held === 0
                        ? tp('purchasing.return.form.noneHere')
                        : places.length > 1
                          ? undefined
                          : tp('purchasing.return.form.held', {
                              qty: held,
                              place: tp(PLACE_LABEL[line.place]),
                            })
                    }
                    testID={`${testID}.line.${line.itemId}.qty`}
                  />
                </View>
              );
            })}
          </Rows>
        )}
      </Section>

      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.return.form.reason')}
          value={draft.reason}
          onChangeText={(reason) => onChange({ ...draft, reason })}
          multiline
          maxLength={MAX_RETURN_REASON}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

// ── the detail ─────────────────────────────────────────────────────────────────────────────────

export interface ReturnDetailProps {
  readonly returnId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onSettle: (row: ReturnDetailRow) => void;
  /** Opens the step that notes the courier, resi and shipping cost. */
  readonly onShipping: (row: ReturnDetailRow, shipping: ReturnShippingRow) => void;
  /** Batalkan kredit: a credit note entered wrong (only for whoever reads the store's bills). */
  readonly onVoidCredit: (row: ReturnDetailRow, credit: ReturnCreditRow) => void;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function ReturnDetail({
  returnId,
  chrome,
  onBack,
  onSettle,
  onShipping,
  onVoidCredit,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'purchasing.return',
}: ReturnDetailProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const settles = runtime.hasPermission(INVENTORY_PERMISSION.returnParts);
  // How a return travels is read by whoever buys (the `returnShipping` read).
  const readsShipping = runtime.hasPermission(PURCHASING_PERMISSION.buy);
  const [sendFailed, setSendFailed] = useState(false);
  const readsCredit = runtime.hasPermission(PURCHASING_PERMISSION.bills);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getReturn', { returnId })).rows[0],
    `return:${returnId}:${String(reloadNonce)}`,
  );
  // Credit notes are money: read only by whoever reads the store's bills.
  const credits = usePurchasingQuery(
    async (rt) => (readsCredit ? (await rt.query('returnCredits', { returnId })).rows : []),
    `returnCredits:${returnId}:${String(readsCredit)}:${String(reloadNonce)}`,
  );
  const found = query.status === 'ready' ? query.data : undefined;

  return (
    <AppShell
      scrollable
      title={tp('purchasing.return.title')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        found !== undefined && returnAllows(returnStage(found), 'settle') && settles ? (
          <Button
            label={tp('purchasing.return.settleAction')}
            onPress={() => onSettle(found)}
            testID={`${testID}.settle`}
          />
        ) : undefined
      }
      banner={
        sendFailed ? (
          <Banner
            variant="info"
            message={tp('purchasing.message.sendFailed')}
            onPress={() => setSendFailed(false)}
            testID={`${testID}.sendFailed`}
          />
        ) : notice === null ? undefined : (
          <Banner
            variant="info"
            message={tp(notice)}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) =>
          row === undefined ? (
            <EmptyState title={t('core.errors.ENTITY_NOT_FOUND')} testID={`${testID}.missing`} />
          ) : (
            renderReturn(row)
          )
        }
      </QueryView>
    </AppShell>
  );

  function renderReturn(row: ReturnDetailRow): React.JSX.Element {
    const chip = returnChip(row);
    const creditOf = (settlementId: string) =>
      credits.status === 'ready'
        ? credits.data.find((credit) => credit.id === settlementId && credit.voidedAt === null)
        : undefined;
    // A voided credit's result is gone with it; the note stays in the history with why.
    const voided =
      credits.status === 'ready' ? credits.data.filter((credit) => credit.voidedAt !== null) : [];
    return (
      <View testID={`${testID}.content`}>
        <Card testID={`${testID}.summary`}>
          <Text style={styles.supplier}>{row.supplierName}</Text>
          <View style={styles.chipLine}>
            <Chip
              label={tp(chip.key)}
              icon={chip.icon}
              tone={chip.tone}
              testID={`${testID}.stage`}
            />
          </View>
          <Text style={styles.meta}>
            {wholeParts([
              row.returnNumber,
              tp('purchasing.return.sent', { date: formatDayInText(row.sentAt) }),
            ])}
          </Text>
          <Text style={styles.note}>
            {tp('purchasing.return.reasonLine', { reason: row.reason })}
          </Text>
        </Card>

        {readsShipping ? (
          <ReturnShippingSection
            row={row}
            nonce={reloadNonce}
            onEdit={(shipping) => onShipping(row, shipping)}
            onSendFailed={() => setSendFailed(true)}
            testID={`${testID}.shipping`}
          />
        ) : null}

        <Section title={tp('purchasing.return.lines')} testID={`${testID}.lines`}>
          <Rows>
            {row.lines.map((line) => (
              <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
                <Text style={styles.lineName}>{line.name}</Text>
                <Text style={styles.lineMeta}>
                  {tp('purchasing.return.lineSent', {
                    qty: line.sent,
                    place: tp(PLACE_LABEL[line.place]),
                  })}
                </Text>
                <Text style={line.open > 0 ? styles.lineOpen : styles.lineMeta}>
                  {lineOutcome(line)}
                </Text>
              </View>
            ))}
          </Rows>
        </Section>

        {row.settlements.length === 0 && voided.length === 0 ? null : (
          <Section title={tp('purchasing.return.history')} testID={`${testID}.history`}>
            <Rows>
              {row.settlements.map((settlement) => {
                const credit = creditOf(settlement.id);
                const count = settlement.lines.reduce((sum, line) => sum + line.qty, 0);
                return (
                  <View
                    key={settlement.id}
                    style={styles.line}
                    testID={`${testID}.settlement.${settlement.id}`}
                  >
                    <Text style={styles.lineName}>
                      {tp('purchasing.return.historyTitle', {
                        outcome: tp(OUTCOME_LABEL[settlement.outcome]),
                        count,
                      })}
                    </Text>
                    <Text style={styles.lineMeta}>
                      {settlement.lines
                        .map((line) => `${line.name} (${String(line.qty)})`)
                        .join('\n')}
                    </Text>
                    {credit === undefined ? null : (
                      <InlineAction
                        // The amount stays whole: at a large font the action goes under it.
                        besideMax={0.45}
                        action={
                          <TextButton
                            label={tp('purchasing.return.voidCredit')}
                            tone="danger"
                            onPress={() => onVoidCredit(row, credit)}
                            testID={`${testID}.voidCredit.${credit.id}`}
                          />
                        }
                      >
                        <Text style={styles.lineMeta}>
                          {tp('purchasing.return.creditLine', {
                            amount: formatMoney(credit.amount),
                          })}
                        </Text>
                        <Text style={styles.lineMeta}>
                          {credit.billNumber === null
                            ? tp('purchasing.return.creditHeld')
                            : tp('purchasing.return.creditBill', { bill: credit.billNumber })}
                        </Text>
                      </InlineAction>
                    )}
                    {settlement.note === null ? null : (
                      <Text style={styles.lineMeta}>
                        {tp('purchasing.bill.noteLine', { note: settlement.note })}
                      </Text>
                    )}
                    <Text style={styles.caption}>
                      {settlement.userName === null
                        ? formatDayTime(settlement.at)
                        : `${settlement.userName} · ${formatDayTime(settlement.at)}`}
                    </Text>
                  </View>
                );
              })}
              {voided.map((credit) => (
                <View
                  key={credit.id}
                  style={styles.line}
                  testID={`${testID}.voidedCredit.${credit.id}`}
                >
                  <Text style={styles.voidedName}>
                    {tp('purchasing.return.creditVoided', { amount: formatMoney(credit.amount) })}
                  </Text>
                  <Text style={styles.lineMeta}>
                    {tp('purchasing.return.reasonLine', { reason: credit.voidReason ?? '' })}
                  </Text>
                  <Text style={styles.caption}>{creditWho(credit)}</Text>
                </View>
              ))}
            </Rows>
          </Section>
        )}
      </View>
    );
  }
}

// ── voiding a credit ───────────────────────────────────────────────────────────────────────────

export interface VoidCreditStepProps {
  readonly chrome: ScreenChrome;
  readonly row: ReturnDetailRow;
  readonly credit: ReturnCreditRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function VoidCreditStep({
  chrome,
  row,
  credit,
  onDone,
  onCancel,
  testID = 'purchasing.voidCredit',
}: VoidCreditStepProps): React.JSX.Element {
  const { runner, reason, setReason, save } = useVoidSupplierCredit(credit, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.return.voidCreditTitle')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.return.voidCredit')}
      primaryVariant="destructive"
      onPrimary={save}
      primaryDisabled={reason.trim() === ''}
      primaryHint={tp('purchasing.bill.voidReasonFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>
        {tp('purchasing.return.creditLine', { amount: formatMoney(credit.amount) })}
      </Text>
      <Text style={styles.meta}>{wholeParts([row.supplierName, row.returnNumber])}</Text>
      <Text style={[styles.meta, styles.field]}>{tp('purchasing.return.voidCreditHint')}</Text>
      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.voidReason')}
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={MAX_RETURN_REASON}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

// ── settling ───────────────────────────────────────────────────────────────────────────────────

export interface SettleReturnStepProps {
  readonly chrome: ScreenChrome;
  readonly row: ReturnDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function SettleReturnStep({
  chrome,
  row,
  onDone,
  onCancel,
  testID = 'purchasing.returnSettle',
}: SettleReturnStepProps): React.JSX.Element {
  const form = useSettleReturn(row, onDone);
  const { draft } = form;
  const lines = openReturnLines(row);
  const outcomes: readonly ReturnOutcome[] = RETURN_OUTCOMES.filter(
    (outcome) => outcome !== 'credited' || form.canCredit,
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.return.settle.title')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.return.settle.save')}
      onPrimary={form.save}
      primaryDisabled={form.problem !== null}
      primaryHint={form.problem === null ? undefined : tp(SETTLE_RETURN_PROBLEM_KEY[form.problem])}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>{row.supplierName}</Text>
      <Text style={styles.meta}>{row.returnNumber}</Text>

      <Section title={tp('purchasing.return.settle.outcome')} testID={`${testID}.outcome`}>
        {/* Each answer says what it does with the parts, so the choice is made knowing it. */}
        <Rows style={styles.bleed}>
          {outcomes.map((outcome) => (
            <ListRow
              key={outcome}
              primaryText={tp(OUTCOME_LABEL[outcome])}
              secondaryText={outcomeHint(outcome, lines)}
              selected={draft.outcome === outcome}
              onPress={() => form.set({ outcome })}
              testID={`${testID}.outcome.${outcome}`}
            />
          ))}
        </Rows>
      </Section>

      {draft.outcome === 'credited' ? (
        <View style={styles.credit} testID={`${testID}.credit`}>
          <TextInput
            label={tp('purchasing.return.settle.amount')}
            value={rupiahFieldText(draft.amount, MAX_PAYMENT)}
            onChangeText={(text) => {
              if (acceptsRupiahText(text, MAX_PAYMENT))
                form.set({ amount: text.replace(/\D/g, '') });
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            testID={`${testID}.amount`}
          />
          {/* The label sits on its rows: the rows' own padding is the gap. */}
          <View>
            <Text style={styles.label}>{tp('purchasing.return.settle.against')}</Text>
            <Rows style={styles.bleed}>
              <ListRow
                primaryText={tp('purchasing.return.settle.held')}
                selected={draft.billId === null}
                onPress={() => form.set({ billId: null })}
                testID={`${testID}.bill.none`}
              />
              {form.bills.map((bill) => (
                <ListRow
                  key={bill.id}
                  primaryText={wholeParts([
                    tp('purchasing.return.settle.billOwed', {
                      bill: bill.billNumber,
                      amount: formatMoney(bill.balance),
                    }),
                  ])}
                  secondaryText={bill.supplierRef ?? undefined}
                  selected={draft.billId === bill.id}
                  onPress={() => form.set({ billId: bill.id })}
                  testID={`${testID}.bill.${bill.id}`}
                />
              ))}
            </Rows>
          </View>
          <TextInput
            label={tp('purchasing.return.settle.reference')}
            value={draft.reference}
            onChangeText={(reference) => form.set({ reference })}
            maxLength={MAX_PAYMENT_REFERENCE}
            testID={`${testID}.reference`}
          />
        </View>
      ) : null}

      <Section title={tp('purchasing.return.lines')} testID={`${testID}.lines`}>
        <Rows>
          {lines.map((line) => (
            <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
              <QuantityStepper
                label={line.name}
                value={draft.counts[line.itemId] ?? 0}
                onChange={(qty) => form.setCount(line.itemId, qty)}
                min={0}
                max={line.open}
                decreaseLabel={tp('purchasing.form.decrease')}
                increaseLabel={tp('purchasing.form.increase')}
                caption={tp('purchasing.return.settle.open', { count: line.open })}
                testID={`${testID}.line.${line.itemId}.qty`}
              />
            </View>
          ))}
        </Rows>
      </Section>

      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.return.settle.note')}
          value={draft.note}
          onChangeText={(note) => form.set({ note })}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted },
  leaves: { marginTop: space.md },
  field: { marginTop: space.xl },
  line: { paddingVertical: space.md, gap: space.sm },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  lineName: { ...type.bodyBold, color: color.text, flex: 1 },
  // A voided credit reads as reversed: muted, not as a live result.
  voidedName: { ...type.bodyBold, color: color.textMuted },
  lineMeta: { ...type.bodySm, color: color.textMuted },
  lineOpen: { ...type.bodySm, color: color.text, fontWeight: '600' },
  supplier: { ...type.heading, color: color.text },
  chipLine: { flexDirection: 'row', marginTop: space.sm },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  caption: { ...type.caption, color: color.textMuted },
  value: { ...type.bodyBold, color: color.text },
  from: { gap: space.xs },
  credit: { marginTop: space.xl, gap: space.md },
  label: { ...type.caption, color: color.textMuted },
  bleed: { marginHorizontal: -space.lg },
});
