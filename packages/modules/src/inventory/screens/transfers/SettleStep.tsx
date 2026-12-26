/**
 * SettleStep — the sending owner closes what a transfer left open. Parts that never arrived go back
 * into this store's stock or are written off with a reason; parts the other store recorded beyond
 * what was sent are settled as arrived, and come off this store's stock unless they were written off.
 */
import { QuantityStepper, TextInput, color, space, type, Text, numeric, Rows } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { limitText } from '../../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import { useSettleTransfer } from '../../transfers/actions.js';
import { placeWord, settleLines, settleOpen, settleTitle } from '../../transfers/form.js';
import { MAX_TRANSFER_NOTE } from '../../transfers/operations.js';
import type { TransferDetailRow } from '../../transfers/queries.js';
import { overSettleCaption } from '../../transfers/view.js';

export interface SettleStepProps {
  readonly chrome: ScreenChrome;
  readonly transfer: TransferDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function SettleStep({
  chrome,
  transfer,
  onDone,
  onCancel,
  testID = 'inventory.settle',
}: SettleStepProps): React.JSX.Element {
  const { runner, counts, set, reason, setReason, over, problem, writesOff, dirty, save } =
    useSettleTransfer(transfer, onDone);

  return (
    <FlowScreen
      chrome={chrome}
      title={settleTitle(over)}
      dirty={dirty}
      onBack={onCancel}
      primaryLabel={ti('inventory.transfer.settle.save')}
      onPrimary={save}
      primaryDisabled={problem !== null}
      primaryHint={
        problem === null
          ? undefined
          : ti(
              problem === 'nothing'
                ? 'inventory.transfer.settle.nothing'
                : problem === 'tooMany'
                  ? 'inventory.transfer.settle.tooMany'
                  : 'inventory.transfer.settle.needReason',
            )
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Rows>
        {settleLines(transfer).map((line) => {
          const open = settleOpen(line);
          const back = counts.back[line.itemId] ?? 0;
          const lost = counts.lost[line.itemId] ?? 0;
          return (
            <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
              <View style={styles.lineTop}>
                <Text style={styles.name}>{line.name}</Text>
                <Text style={styles.open}>
                  {ti(over ? 'inventory.transfer.settle.over' : 'inventory.transfer.settle.open', {
                    count: open,
                  })}
                </Text>
              </View>
              {over ? (
                <QuantityStepper
                  label={ti('inventory.transfer.settle.arrived')}
                  value={counts.arrived[line.itemId] ?? 0}
                  onChange={(qty) => set('arrived', line.itemId, qty)}
                  min={0}
                  max={open}
                  decreaseLabel={ti('inventory.stepper.decrease')}
                  increaseLabel={ti('inventory.stepper.increase')}
                  limitLabel={limitText}
                  caption={overSettleCaption(
                    line,
                    counts.arrived[line.itemId] ?? 0,
                    transfer.place,
                  )}
                  testID={`${testID}.line.${line.itemId}.arrived`}
                />
              ) : (
                // Two steppers are two questions: more room between them than inside one.
                <View style={styles.steppers}>
                  <QuantityStepper
                    label={ti('inventory.transfer.settle.back', {
                      place: placeWord(transfer.place),
                    })}
                    value={back}
                    onChange={(qty) => set('back', line.itemId, qty)}
                    min={0}
                    max={open}
                    decreaseLabel={ti('inventory.stepper.decrease')}
                    increaseLabel={ti('inventory.stepper.increase')}
                    limitLabel={limitText}
                    testID={`${testID}.line.${line.itemId}.back`}
                  />
                  <QuantityStepper
                    label={ti('inventory.transfer.settle.lost')}
                    value={lost}
                    onChange={(qty) => set('lost', line.itemId, qty)}
                    min={0}
                    max={open}
                    decreaseLabel={ti('inventory.stepper.decrease')}
                    increaseLabel={ti('inventory.stepper.increase')}
                    limitLabel={limitText}
                    testID={`${testID}.line.${line.itemId}.lost`}
                  />
                </View>
              )}
            </View>
          );
        })}
      </Rows>
      {/* Asked for only once something is written off: the reason is for the write-off. */}
      {over || !writesOff ? null : (
        <View style={styles.noteField}>
          <TextInput
            label={ti('inventory.transfer.settle.reason')}
            value={reason}
            onChangeText={setReason}
            multiline
            maxLength={MAX_TRANSFER_NOTE}
            testID={`${testID}.reason`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  noteField: { marginTop: space.xl },
  steppers: { gap: space.md },
  line: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  // The count under the name, always: beside it, a short "Lebih 1" fitted and a longer one wrapped.
  lineTop: { gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  open: { ...type.bodySm, color: color.warning, ...numeric },
});
