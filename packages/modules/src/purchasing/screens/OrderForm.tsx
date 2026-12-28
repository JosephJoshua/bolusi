/**
 * OrderForm — a new order, or a draft being finished: the supplier, the parts and how many of each,
 * and a note for the supplier. "Pesan" places it at once; "Simpan draf" keeps it to finish later.
 * The draft is held by the surface, so picking a part or adding a supplier and coming back keeps it.
 */
import {
  Button,
  SegmentedControl,
  TextButton,
  TextInput,
  color,
  space,
  type,
  Text,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SpendWarningNote } from '../../money/screens/SpendWarningNote.js';
import { draftOrders, useOrderSpendWarning } from '../order-spend.js';
import type { DiscardGuard } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { useSaveOrder } from '../actions.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import {
  canSave,
  fromNota,
  lineQtyLabel,
  linePiecesText,
  lineUnits,
  linePieces,
  orderMissing,
  removeLine,
  setLineUnit,
  setQty,
  type OrderDraft,
} from '../order-form.js';
import { useOftenFaulty } from '../often-faulty.js';
import { usePurchasingQuery } from '../runtime.js';
import { FaultyNote } from './FaultyNote.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { supplierOptions } from '../order-form.js';

export interface OrderFormProps {
  readonly chrome: ScreenChrome;
  /** The draft being changed; absent for a new order. */
  readonly orderId?: string | undefined;
  readonly draft: OrderDraft;
  readonly onChange: (draft: OrderDraft) => void;
  readonly onPickPart: () => void;
  readonly onAddSupplier: () => void;
  /** Opens the supplier pick step, for a list too long to show in place. */
  readonly onPickSupplier: () => void;
  /** Opens "Isi dari foto nota"; absent where it is not offered (a draft being finished, no AI). */
  readonly onFromNota?: (() => void) | undefined;
  readonly onDone: (orderId: string, placed: boolean) => void;
  readonly onCancel: () => void;
  /** Something is filled in that a back press would lose. */
  readonly dirty: boolean;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function OrderForm({
  chrome,
  orderId,
  draft,
  onChange,
  onPickPart,
  onAddSupplier,
  onPickSupplier,
  onFromNota,
  onDone,
  onCancel,
  dirty,
  onRegisterDiscardGuard,
  testID = 'purchasing.form',
}: OrderFormProps): React.JSX.Element {
  const { runner, save: saveOrder } = useSaveOrder(orderId, onDone);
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
  const oftenFaulty = useOftenFaulty();
  const [reloadNonce, setReloadNonce] = useState(0);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', {})).rows,
    `suppliers:${String(reloadNonce)}`,
  );

  const save = (place: boolean): void => saveOrder(draft, place);
  const missing = orderMissing(draft);
  const nota = fromNota(draft);
  const spendWarning = useOrderSpendWarning(
    draftOrders(
      draft.supplierId,
      draft.lines.map((line) => ({ itemId: line.itemId, qty: linePieces(line) })),
    ),
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tp(orderId === undefined ? 'purchasing.form.newTitle' : 'purchasing.form.editTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      // Goods on a nota are already here: the order is placed and goes straight to Terima barang.
      primaryLabel={tp(nota ? 'purchasing.notaOrder.place' : 'purchasing.action.place')}
      onPrimary={() => save(true)}
      primaryDisabled={!canSave(draft)}
      primaryHint={missing === null ? spendWarning?.hint : tp(missing)}
      secondary={
        nota
          ? undefined
          : {
              label: tp('purchasing.action.saveDraft'),
              onPress: () => save(false),
              disabled: !canSave(draft),
              testID: `${testID}.saveDraft`,
            }
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {onFromNota === undefined ? null : (
        <View style={styles.nota}>
          <Button
            label={tp('purchasing.receive.nota.take')}
            onPress={onFromNota}
            variant="secondary"
            size="compact"
            testID={`${testID}.fromNota`}
          />
          {nota ? (
            <Text style={styles.caption} testID={`${testID}.notaKept`}>
              {tp('purchasing.notaOrder.kept', { count: draft.notaPhotos?.length ?? 0 })}
            </Text>
          ) : null}
        </View>
      )}
      <AskedPart
        asked={missing !== null && draft.supplierId === null}
        section={onFromNota !== undefined}
      >
        <Section
          title={tp('purchasing.form.supplier')}
          first={onFromNota === undefined}
          action={
            <TextButton
              label={tp('purchasing.supplier.add')}
              onPress={onAddSupplier}
              testID={`${testID}.addSupplier`}
            />
          }
          testID={`${testID}.supplier`}
        >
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
                <View style={styles.supplier}>
                  <PickField
                    options={supplierOptions(rows)}
                    value={draft.supplierId}
                    onChange={(supplierId) => onChange({ ...draft, supplierId })}
                    onOpen={onPickSupplier}
                    placeholder={tp('purchasing.supplier.pick')}
                    testID={`${testID}.supplier`}
                  />
                  <FaultyNote
                    note={oftenFaulty.supplier(draft.supplierId)}
                    testID={`${testID}.supplier.faulty`}
                  />
                </View>
              )
            }
          </QueryView>
        </Section>
      </AskedPart>

      <AskedPart asked={missing === 'purchasing.form.partsFirst'} section>
        <Section
          title={tp('purchasing.order.lines')}
          action={
            <TextButton
              label={tp('purchasing.form.addPart')}
              onPress={onPickPart}
              testID={`${testID}.addPart`}
            />
          }
          testID={`${testID}.lines`}
        >
          {draft.lines.length === 0 ? (
            <Text style={styles.muted}>{tp('purchasing.form.noParts')}</Text>
          ) : (
            <Rows>
              {draft.lines.map((line) => (
                <View
                  key={line.itemId}
                  style={styles.line}
                  testID={`${testID}.line.${line.itemId}`}
                >
                  <View style={styles.lineHead}>
                    <View style={styles.lineTop}>
                      <Text style={styles.lineName}>{line.name}</Text>
                      <TextButton
                        label={tp('purchasing.form.remove')}
                        accessibilityLabel={`${tp('purchasing.form.remove')} ${line.name}`}
                        tone="danger"
                        onPress={() => onChange(removeLine(draft, line.itemId))}
                        edge="end"
                        testID={`${testID}.line.${line.itemId}.remove`}
                      />
                    </View>
                    <FaultyNote
                      note={oftenFaulty.item(line.itemId)}
                      testID={`${testID}.line.${line.itemId}.faulty`}
                    />
                  </View>
                  {lineUnits(line).length === 0 ? null : (
                    <SegmentedControl
                      options={lineUnits(line)}
                      value={line.inPacks ? 'pack' : 'piece'}
                      onChange={(unit) =>
                        onChange(setLineUnit(draft, line.itemId, unit === 'pack'))
                      }
                      size="compact"
                      testID={`${testID}.line.${line.itemId}.unit`}
                    />
                  )}
                  <QuantityStepper
                    label={lineQtyLabel(line)}
                    value={line.qty}
                    onChange={(qty) => onChange(setQty(draft, line.itemId, qty))}
                    min={1}
                    max={MAX_LINE_QTY}
                    decreaseLabel={tp('purchasing.form.decrease')}
                    increaseLabel={tp('purchasing.form.increase')}
                    testID={`${testID}.line.${line.itemId}.qty`}
                  />
                  {linePiecesText(line) === null ? null : (
                    <Text style={styles.caption} testID={`${testID}.line.${line.itemId}.pieces`}>
                      {linePiecesText(line)}
                    </Text>
                  )}
                </View>
              ))}
            </Rows>
          )}
        </Section>
      </AskedPart>

      {spendWarning === null ? null : (
        <View style={styles.spend}>
          <SpendWarningNote warning={spendWarning} testID={`${testID}.spend`} />
        </View>
      )}
      <View style={styles.noteField}>
        <TextInput
          label={tp('purchasing.form.note')}
          value={draft.note}
          onChangeText={(note) => onChange({ ...draft, note })}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  noteField: { marginTop: space.xl },
  spend: { marginTop: space.lg },
  nota: { alignItems: 'flex-start', gap: space.sm },
  supplier: { gap: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  bleed: { marginHorizontal: -space.lg },
  line: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  // What is said of the part stays with its name, not with its count.
  lineHead: { gap: space.xs },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  lineName: { ...type.bodyBold, color: color.text, flex: 1 },
  caption: { ...type.caption, color: color.textMuted },
});
