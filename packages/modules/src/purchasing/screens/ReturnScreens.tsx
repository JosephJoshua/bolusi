/**
 * Supplier returns on the phone: a return being written (the supplier, the parts from good stock or
 * Rusak, and why), a return as it stands (what is still with the supplier and what came of the
 * rest), and the step that records what the supplier did with some of the parts.
 */
import { amountDigits, formatMoney } from '@bolusi/i18n';
import {
  Banner,
  ListRow,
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

import type { DiscardGuard } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import {
  useSendReturn,
  useSettleReturn,
  useUndoReturn,
  type ReturnUndo,
  useVoidSupplierCredit,
} from '../actions.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  MAX_RETURN_REASON,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import { wholeParts } from '../../shared/whole-parts.js';
import type { ReturnCreditRow, ReturnDetailRow } from '../returns/queries.js';
import {
  OUTCOME_LABEL,
  PLACE_LABEL,
  RETURN_PROBLEM_KEY,
  SETTLE_RETURN_PROBLEM_KEY,
  heldIn,
  openReturnLines,
  outcomeHint,
  placesOf,
  removeReturnLine,
  returnLineMax,
  returnProblem,
  setReturnPlace,
  setReturnQty,
  type ReturnDraft,
} from '../returns/return-form.js';
import { usePurchasingQuery } from '../runtime.js';
import type { ReturnShippingRow } from '../claims/queries.js';
import { RecordScreen } from '../../screen-kit/screens/record-view.js';
import type { ReturnMove } from '../returns/return-page.js';
import { useReturnPage } from '../returns/use-return-page.js';
import { sendToSupplier } from './send-message.js';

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
      dirty="asks"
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
      <AskedPart asked={problem === 'supplier'}>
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
      </AskedPart>

      <AskedPart asked={problem === 'parts' || problem === 'notHere'} section>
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
      </AskedPart>

      <View style={styles.field}>
        <AskedPart asked={problem === 'reason'}>
          <TextInput
            label={tp('purchasing.return.form.reason')}
            value={draft.reason}
            onChangeText={(reason) => onChange({ ...draft, reason })}
            multiline
            maxLength={MAX_RETURN_REASON}
            testID={`${testID}.reason`}
          />
        </AskedPart>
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
  /** Batalkan saldo: a credit note entered wrong (only for whoever reads the store's bills). */
  readonly onVoidCredit: (row: ReturnDetailRow, credit: ReturnCreditRow) => void;
  /** Batalkan hasil retur, an answer entered wrong (owners), or Batalkan retur, all of it. */
  readonly onUndo: (row: ReturnDetailRow, undo: ReturnUndo) => void;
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
  onUndo,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'purchasing.return',
}: ReturnDetailProps): React.JSX.Element {
  const { query, row, page, reload, shown, say, send } = useReturnPage({
    returnId,
    copies: false,
    sendToSupplier,
    notice,
    onClearNotice,
  });
  const move = (to: ReturnMove): void => {
    if (row === undefined) return;
    switch (to.kind) {
      case 'settle':
        return onSettle(row);
      case 'message':
        return send(row, to.shipping);
      case 'shipping':
        return onShipping(row, to.shipping);
      case 'voidCredit':
        return onVoidCredit(row, to.credit);
      case 'undoAnswer':
      case 'cancel':
        return onUndo(row, to);
    }
  };
  return (
    <RecordScreen
      title={tp('purchasing.return.title')}
      chrome={chrome}
      query={query}
      page={page}
      onRetry={reload}
      onMove={move}
      onBack={onBack}
      hideBack={hideBack}
      notice={shown === null ? null : tp(shown)}
      onClearNotice={() => say(null)}
      testID={testID}
    />
  );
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
      dirty={reason.trim() !== ''}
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

// ── undoing an answer, or the return ─────────────────────────────────────────────────────────────────────────

export interface UndoReturnStepProps {
  readonly chrome: ScreenChrome;
  readonly row: ReturnDetailRow;
  readonly undo: ReturnUndo;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Batalkan hasil retur, or the return itself: entered wrong, with why. It stays in the history. */
export function UndoReturnStep({
  chrome,
  row,
  undo,
  onDone,
  onCancel,
  testID = `purchasing.${undo.kind}`,
}: UndoReturnStepProps): React.JSX.Element {
  const form = useUndoReturn(row, undo, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={form.action}
      dirty={form.reason.trim() !== ''}
      onBack={onCancel}
      // An answer that cannot be undone says why and what to do: there is nothing to press.
      {...(form.blocked
        ? {}
        : {
            primaryLabel: form.action,
            primaryVariant: 'destructive' as const,
            onPrimary: form.save,
            primaryDisabled: !form.ready,
            primaryHint: tp('purchasing.bill.voidReasonFirst'),
          })}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>{form.title}</Text>
      <Text style={styles.meta}>{form.summary}</Text>
      <Text style={styles.meta}>{wholeParts([row.supplierName, row.returnNumber])}</Text>
      {form.blocked ? (
        <View style={styles.field}>
          <Banner variant="warning" message={form.consequence} testID={`${testID}.blocked`} />
        </View>
      ) : (
        <>
          <Text style={[styles.meta, styles.field]}>{form.consequence}</Text>
          <View style={styles.field}>
            <TextInput
              label={tp('purchasing.bill.voidReason')}
              value={form.reason}
              onChangeText={form.setReason}
              multiline
              maxLength={MAX_RETURN_REASON}
              testID={`${testID}.reason`}
            />
          </View>
        </>
      )}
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

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.return.settle.title')}
      dirty={form.dirty}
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
          {form.outcomes.map((outcome) => (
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
              if (acceptsRupiahText(text, MAX_PAYMENT)) form.set({ amount: amountDigits(text) });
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
              <Text style={styles.lineTitle}>{line.name}</Text>
              <QuantityStepper
                label={line.name}
                labelShown={false}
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
  field: { marginTop: space.xl },
  line: { paddingVertical: space.md, gap: space.sm },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  lineName: { ...type.bodyBold, color: color.text, flex: 1 },
  lineTitle: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  value: { ...type.bodyBold, color: color.text },
  from: { gap: space.xs },
  credit: { marginTop: space.xl, gap: space.md },
  label: { ...type.caption, color: color.textMuted },
  bleed: { marginHorizontal: -space.lg },
});
