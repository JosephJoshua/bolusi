/**
 * BillForm — a supplier's nota recorded as a bill, or one being corrected: who it is from (the
 * order's supplier when it bills an order), the supplier's own number and date, when it must be
 * paid, each part with its price, and the ongkir. The draft is held by the surface, so picking a
 * part and coming back keeps it.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  AmountRow,
  color,
  QuantityStepper,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextButton,
  TextInput,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { limitText, type DiscardGuard } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { groupedRupiah, acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { useSaveBill } from '../actions.js';
import {
  MAX_BILL_CHARGES,
  MAX_LINE_QTY,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_REF,
  MAX_UNIT_PRICE,
} from '../constants.js';
import { tp } from '../i18n.js';
import { FaultyNote } from './FaultyNote.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { supplierOptions } from '../order-form.js';
import {
  BILL_TERMS,
  billLinePiecesText,
  billedBeforeText,
  billLineQtyLabel,
  billLinePriceLabel,
  billLineUnits,
  draftTotal,
  dueText,
  linePrice,
  removeBillLine,
  setBillLine,
  setBillLineUnit,
  type BillDraft,
  type BilledDay,
} from '../bills/bill-form.js';
import { usePurchasingQuery } from '../runtime.js';

export interface BillFormProps {
  readonly chrome: ScreenChrome;
  /** The bill being corrected; absent for a new one. */
  readonly billId?: string | undefined;
  readonly draft: BillDraft;
  readonly onChange: (draft: BillDraft) => void;
  readonly onPickPart: () => void;
  /** Opens the supplier pick step, for a list too long to show in place. */
  readonly onPickSupplier: () => void;
  readonly onDone: (billId: string) => void;
  readonly onCancel: () => void;
  readonly dirty: boolean;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** The clock, for "today" (tests and the preview pass their own). */
  readonly now?: (() => number) | undefined;
  readonly testID?: string | undefined;
}

const DAYS: readonly BilledDay[] = ['today', 'yesterday', 'other'];

export function BillForm({
  chrome,
  billId,
  draft,
  onChange,
  onPickPart,
  onPickSupplier,
  onDone,
  onCancel,
  dirty,
  onRegisterDiscardGuard,
  now = Date.now,
  testID = 'purchasing.billForm',
}: BillFormProps): React.JSX.Element {
  const discard = useDiscardConfirm({
    dirty,
    copy: {
      title: tp('purchasing.discard.title'),
      message: tp('purchasing.discard.message'),
      confirm: tp('purchasing.discard.confirm'),
      keep: tp('purchasing.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const [reloadNonce, setReloadNonce] = useState(0);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', {})).rows,
    `billSuppliers:${String(reloadNonce)}`,
  );
  const at = now();
  const { runner, gap, due, save } = useSaveBill(draft, at, billId, onDone);

  const amountField = (text: string, max: number): string | null =>
    acceptsRupiahText(text, max) ? groupedRupiah(text) : null;

  return (
    <FlowScreen
      chrome={chrome}
      title={tp(billId === undefined ? 'purchasing.bill.newTitle' : 'purchasing.bill.editTitle')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tp('purchasing.bill.save')}
      onPrimary={save}
      primaryDisabled={gap !== null}
      primaryHint={gap === null ? undefined : tp(gap)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Section title={tp('purchasing.bill.supplier')} first testID={`${testID}.supplier`}>
        <QueryView
          query={suppliers}
          onBack={onCancel}
          onRetry={() => setReloadNonce((n) => n + 1)}
          testID={`${testID}.suppliers`}
        >
          {(rows) =>
            draft.orderId !== null ? (
              // A bill for an order is from the order's supplier.
              <View testID={`${testID}.fromOrder`}>
                <Text style={styles.value}>
                  {rows.find((row) => row.id === draft.supplierId)?.name ?? ''}
                </Text>
                <Text style={styles.muted}>
                  {tp('purchasing.bill.order', { number: draft.orderNumber ?? '' })}
                </Text>
              </View>
            ) : rows.length === 0 ? (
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

      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.supplierRef')}
          value={draft.supplierRef}
          onChangeText={(supplierRef) => onChange({ ...draft, supplierRef })}
          maxLength={MAX_SUPPLIER_REF}
          autoCapitalize="characters"
          testID={`${testID}.supplierRef`}
        />
      </View>

      <Section title={tp('purchasing.bill.billedOn')} testID={`${testID}.billedOn`}>
        <SegmentedControl
          options={DAYS.map((day) => ({
            value: day,
            label: tp(
              day === 'today'
                ? 'purchasing.bill.today'
                : day === 'yesterday'
                  ? 'purchasing.bill.yesterday'
                  : 'purchasing.bill.otherDay',
            ),
          }))}
          value={draft.billedDay}
          onChange={(billedDay) => onChange({ ...draft, billedDay })}
          testID={`${testID}.day`}
        />
        {draft.billedDay === 'other' ? (
          <View style={styles.field}>
            <DayField
              label={tp('purchasing.bill.dateField')}
              value={draft.billedOther}
              onChange={(billedOther) => onChange({ ...draft, billedOther })}
              now={at}
              max={at}
              testID={`${testID}.date`}
            />
          </View>
        ) : null}
      </Section>

      <Section title={tp('purchasing.bill.terms')} testID={`${testID}.terms`}>
        <SegmentedControl
          options={[...BILL_TERMS, 'other' as const].map((term) => ({
            value: String(term),
            label:
              term === 0
                ? tp('purchasing.bill.termNone')
                : term === 'other'
                  ? tp('purchasing.bill.termOther')
                  : tp('purchasing.bill.termDays', { count: term }),
          }))}
          value={String(draft.term)}
          onChange={(picked) =>
            onChange({
              ...draft,
              term: BILL_TERMS.find((term) => String(term) === picked) ?? 'other',
            })
          }
          testID={`${testID}.term`}
        />
        {draft.term === 'other' ? (
          <View style={styles.field}>
            <TextInput
              label={tp('purchasing.bill.termDaysField')}
              value={draft.termDays}
              onChangeText={(termDays) =>
                onChange({ ...draft, termDays: termDays.replace(/\D/g, '').slice(0, 3) })
              }
              keyboardType="number-pad"
              testID={`${testID}.termDays`}
            />
          </View>
        ) : null}
        {due === null ? null : (
          <Text style={styles.caption} testID={`${testID}.due`}>
            {dueText({ dueOn: due })}
          </Text>
        )}
      </Section>

      <Section
        title={tp('purchasing.bill.lines')}
        action={
          <TextButton
            label={tp('purchasing.form.addPart')}
            onPress={onPickPart}
            testID={`${testID}.addPart`}
          />
        }
        testID={`${testID}.lines`}
      >
        <FaultyNote note={billedBeforeText(draft)} testID={`${testID}.billedBefore`} />
        {draft.lines.length === 0 ? (
          <Text style={styles.muted}>{tp('purchasing.form.noParts')}</Text>
        ) : (
          <Rows>
            {draft.lines.map((line) => {
              const price = linePrice(line);
              const units = billLineUnits(line);
              const pieces = billLinePiecesText(line);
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
                      onPress={() => onChange(removeBillLine(draft, line.itemId))}
                      edge="end"
                      testID={`${testID}.line.${line.itemId}.remove`}
                    />
                  </View>
                  {units.length === 0 ? null : (
                    <SegmentedControl
                      options={units}
                      value={line.inPacks ? 'pack' : 'piece'}
                      onChange={(unit) =>
                        onChange(setBillLineUnit(draft, line.itemId, unit === 'pack'))
                      }
                      size="compact"
                      testID={`${testID}.line.${line.itemId}.unit`}
                    />
                  )}
                  <QuantityStepper
                    label={billLineQtyLabel(line)}
                    value={line.qty}
                    onChange={(qty) => onChange(setBillLine(draft, line.itemId, { qty }))}
                    min={1}
                    max={MAX_LINE_QTY}
                    decreaseLabel={tp('purchasing.form.decrease')}
                    increaseLabel={tp('purchasing.form.increase')}
                    limitLabel={limitText}
                    testID={`${testID}.line.${line.itemId}.qty`}
                  />
                  {pieces === null ? null : (
                    <Text style={styles.caption} testID={`${testID}.line.${line.itemId}.pieces`}>
                      {pieces}
                    </Text>
                  )}
                  <TextInput
                    label={billLinePriceLabel(line)}
                    value={rupiahFieldText(line.price, MAX_UNIT_PRICE)}
                    onChangeText={(text) => {
                      const kept = amountField(text, MAX_UNIT_PRICE);
                      if (kept !== null) onChange(setBillLine(draft, line.itemId, { price: kept }));
                    }}
                    keyboardType="number-pad"
                    selectTextOnFocus
                    testID={`${testID}.line.${line.itemId}.price`}
                  />
                  {price === null || line.qty < 2 ? null : (
                    <Text style={styles.caption} testID={`${testID}.line.${line.itemId}.amount`}>
                      {tp('purchasing.bill.lineAmount', {
                        qty: line.qty,
                        price: formatMoney(price),
                        amount: formatMoney(line.qty * price),
                      })}
                    </Text>
                  )}
                </View>
              );
            })}
          </Rows>
        )}
      </Section>

      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.charges')}
          value={rupiahFieldText(draft.charges, MAX_BILL_CHARGES)}
          onChangeText={(text) => {
            const kept = amountField(text, MAX_BILL_CHARGES);
            if (kept !== null) onChange({ ...draft, charges: kept });
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          testID={`${testID}.charges`}
        />
      </View>
      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.discount')}
          value={rupiahFieldText(draft.discount, MAX_BILL_CHARGES)}
          onChangeText={(text) => {
            const kept = amountField(text, MAX_BILL_CHARGES);
            if (kept !== null) onChange({ ...draft, discount: kept });
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          testID={`${testID}.discount`}
        />
      </View>
      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.note')}
          value={draft.note}
          onChangeText={(note) => onChange({ ...draft, note })}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
      <View style={styles.total}>
        <AmountRow
          label={tp('purchasing.bill.total')}
          value={draftTotal(draft)}
          strong
          testID={`${testID}.total`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  field: { marginTop: space.md },
  muted: { ...type.bodySm, color: color.textMuted },
  value: { ...type.bodyBold, color: color.text },
  caption: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  bleed: { marginHorizontal: -space.lg },
  line: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  lineName: { ...type.bodyBold, color: color.text, flex: 1 },
  total: { marginTop: space.xl },
});
