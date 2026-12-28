/**
 * RestockStep — "Buat pesanan dari Perlu dipesan": the parts to get in, grouped by where each comes
 * from, at what Perlu dipesan says to order. Saving makes one order draft per supplier, to check and
 * send from Belanja, and asks each store (the Gudang) for its parts; parts with no source are apart.
 */
import { color, space, type, Text, TextButton, numeric, Rows, NameLine } from '@bolusi/ui';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SpendWarningNote } from '../../money/screens/SpendWarningNote.js';
import { useOrderSpendWarning } from '../order-spend.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import type { DiscardGuard } from '../../screen-kit/index.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { PickStep, type PickOption } from '../../screen-kit/screens/pick.js';
import { tp } from '../i18n.js';
import { useOftenFaulty } from '../often-faulty.js';
import {
  restockCaption,
  restockGroupCaption,
  restockSaveLabel,
  useRestock,
  lineWithoutSource,
  noneText,
  type RestockForm,
  type RestockLine,
} from '../restock-form.js';
import { FaultyNote } from './FaultyNote.js';

export interface RestockStepProps {
  readonly chrome: ScreenChrome;
  /** Gets what to say about the drafts saved. */
  readonly onDone: (done: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function RestockStep({
  chrome,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'purchasing.restock',
}: RestockStepProps): React.JSX.Element {
  const form = useRestock(onDone);
  const { query, work, runner } = form;
  const [picking, setPicking] = useState<RestockLine | null>(null);
  const oftenFaulty = useOftenFaulty();
  const count = (work?.groups.length ?? 0) + (work?.asks.length ?? 0);
  const spendWarning = useOrderSpendWarning(work?.groups ?? []);
  const { requestLeave, overlay } = useDiscardConfirm({
    dirty: form.dirty,
    copy: entryDiscardCopy(),
    onRegisterDiscardGuard: picking === null ? onRegisterDiscardGuard : undefined,
    testID,
  });
  if (picking !== null) {
    return (
      <LineSupplierStep
        chrome={chrome}
        suppliers={form.suppliers}
        onRegisterDiscardGuard={onRegisterDiscardGuard}
        onPick={(supplierId) => {
          form.setSupplier(picking.itemId, supplierId);
          setPicking(null);
        }}
        onCancel={() => setPicking(null)}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.restock.title')}
      help={tp('purchasing.restock.lead')}
      dirty="asks"
      onBack={() => requestLeave(onCancel)}
      primaryLabel={restockSaveLabel(work)}
      onPrimary={form.save}
      primaryDisabled={count === 0}
      primaryHint={work !== null && count === 0 ? noneText(query) : undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={overlay}
      testID={testID}
    >
      <QueryView query={query} onBack={onCancel} onRetry={form.retry} testID={testID}>
        {(data) => (
          <View>
            {spendWarning === null ? null : (
              <View style={styles.spend}>
                <SpendWarningNote warning={spendWarning} testID={`${testID}.spend`} />
              </View>
            )}
            {data.groups.map((group, index) => (
              <Section
                key={group.supplierId}
                title={group.supplierName}
                first={index === 0}
                testID={`${testID}.group.${group.supplierId}`}
              >
                {restockGroupCaption(group) === null ? null : (
                  <Text style={styles.muted} testID={`${testID}.group.${group.supplierId}.draft`}>
                    {restockGroupCaption(group)}
                  </Text>
                )}
                <FaultyNote
                  note={oftenFaulty.supplier(group.supplierId)}
                  testID={`${testID}.group.${group.supplierId}.faulty`}
                />
                <Lines
                  form={form}
                  onPick={setPicking}
                  lines={group.lines}
                  noteOf={oftenFaulty.item}
                  testID={`${testID}.group.${group.supplierId}`}
                />
              </Section>
            ))}
            {data.asks.map((ask, index) => (
              <Section
                key={ask.storeId}
                title={ask.storeName}
                note={tp('purchasing.restock.askHint')}
                first={data.groups.length === 0 && index === 0}
                testID={`${testID}.ask.${ask.storeId}`}
              >
                <Lines
                  form={form}
                  onPick={setPicking}
                  lines={ask.lines}
                  testID={`${testID}.ask.${ask.storeId}`}
                />
              </Section>
            ))}
            {data.unknown.length === 0 ? null : (
              <Section
                title={tp('purchasing.restock.unknown')}
                note={tp('purchasing.restock.unknownHint')}
                first={data.groups.length === 0 && data.asks.length === 0}
                testID={`${testID}.unknown`}
              >
                <Lines
                  form={form}
                  onPick={setPicking}
                  lines={data.unknown}
                  noteOf={oftenFaulty.item}
                  testID={`${testID}.unknown`}
                />
              </Section>
            )}
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** The supplier of one part with no source; back returns to the parts. */
function LineSupplierStep({
  chrome,
  suppliers,
  onPick,
  onCancel,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly suppliers: readonly PickOption[];
  readonly onPick: (supplierId: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}): React.JSX.Element {
  // The phone's own back returns to the parts too, not out of the form.
  const back = useRef(onCancel);
  back.current = onCancel;
  useEffect(() => {
    onRegisterDiscardGuard?.(() => back.current());
    return () => onRegisterDiscardGuard?.(null);
  }, [onRegisterDiscardGuard]);
  return (
    <PickStep
      chrome={chrome}
      title={tp('purchasing.supplier.pick')}
      options={suppliers}
      value={null}
      onPick={onPick}
      onCancel={onCancel}
      searchHint={tp('purchasing.supplier.searchHint')}
      testID="purchasing.restock.pick"
    />
  );
}

function Lines({
  lines,
  noteOf,
  form,
  onPick,
  testID,
}: {
  readonly lines: readonly RestockLine[];
  /** What to say of a part that keeps failing; absent where it is asked from another store. */
  readonly noteOf?: ((itemId: string) => string | null) | undefined;
  readonly form: RestockForm;
  /** Opens the supplier pick for a part with no source. */
  readonly onPick: (line: RestockLine) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Rows>
      {lines.map((line) => {
        const id = `${testID}.line.${line.itemId}`;
        const noSource = lineWithoutSource(line);
        return (
          <View key={line.key} style={styles.line} testID={id}>
            <NameLine
              name={line.name}
              tone={line.left ? 'muted' : undefined}
              end={
                noSource ? (
                  <Text style={styles.qty}>
                    {tp('purchasing.restock.line', { count: line.qty })}
                  </Text>
                ) : line.left ? (
                  <TextButton
                    label={tp('purchasing.restock.takeBack')}
                    accessibilityLabel={`${tp('purchasing.restock.takeBack')} ${line.name}`}
                    onPress={() => form.leave(line.key)}
                    edge="end"
                    testID={`${id}.back`}
                  />
                ) : null
              }
            >
              {line.left ? (
                <Text style={styles.caption}>{tp('purchasing.restock.left')}</Text>
              ) : null}
            </NameLine>
            {line.left ? null : (
              <>
                <Text style={styles.caption}>{restockCaption(line)}</Text>
                <FaultyNote note={noteOf?.(line.itemId) ?? null} testID={`${id}.faulty`} />
                {line.note === undefined ? null : <Text style={styles.caption}>{line.note}</Text>}
                {line.swap === undefined ? null : (
                  <TextButton
                    label={line.swap}
                    onPress={() => form.swap(line.itemId)}
                    edge="start"
                    testID={`${id}.swap`}
                  />
                )}
                {noSource || line.chosen ? (
                  <TextButton
                    label={tp(
                      noSource ? 'purchasing.supplier.pick' : 'purchasing.restock.changeSupplier',
                    )}
                    accessibilityLabel={`${tp('purchasing.supplier.pick')} ${line.name}`}
                    onPress={() => onPick(line)}
                    edge="start"
                    testID={`${id}.supplier`}
                  />
                ) : null}
                {noSource ? null : (
                  <QuantityStepper
                    label={`${tp('purchasing.form.qty')} ${line.name}`}
                    labelShown={false}
                    value={line.qty}
                    onChange={(qty) => form.setCount(line.key, qty)}
                    min={1}
                    max={line.max}
                    decreaseLabel={tp('purchasing.form.decrease')}
                    increaseLabel={tp('purchasing.form.increase')}
                    testID={`${id}.qty`}
                    action={
                      <TextButton
                        label={tp('purchasing.restock.leave')}
                        accessibilityLabel={`${tp('purchasing.restock.leave')} ${line.name}`}
                        onPress={() => form.leave(line.key)}
                        edge="end"
                        testID={`${id}.leave`}
                      />
                    }
                  />
                )}
              </>
            )}
          </View>
        );
      })}
    </Rows>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  spend: { marginBottom: space['2xl'] },
  line: { gap: space.xs, paddingVertical: space.md },
  caption: { ...type.bodySm, color: color.textMuted },
  qty: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
});
