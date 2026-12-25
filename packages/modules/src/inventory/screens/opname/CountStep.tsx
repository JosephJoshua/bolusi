/**
 * CountStep — one part's count on the phone: how many are on the shelf, by the buttons or typed.
 * Saving goes back to the sheet, or, while "next" is on, straight on to the next part in the list's
 * order, so a run of parts (a paper sheet typed in top to bottom) never goes back to the list in
 * between. A part opened by a scan goes back to the sheet, where the next scan starts. Its Rusak
 * pieces, kept apart, have a box of their own once opened. Blind: it never shows what the store
 * should have.
 */
import { Chip, QuantityStepper, SwitchRow, Text, TextButton, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { limitText } from '../../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { MAX_COUNTED_QTY } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useCountPart } from '../../opname/actions.js';
import type { OpnameRow, OpnameSheetLine } from '../../opname/queries.js';
import { countedByText, nextCountable } from '../../opname/view.js';
import { useInventoryRuntime } from '../../runtime.js';

export interface CountStepProps {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  readonly line: OpnameSheetLine;
  /** The parts as the sheet listed them: "next" is the one after this. */
  readonly lines: readonly OpnameSheetLine[];
  /** The paper sheet being typed in; null while counting directly. */
  readonly sheetId: string | null;
  /** Opened by a scan: saving goes back to the sheet to scan the next. */
  readonly scanned: boolean;
  /** Go on to the next part after saving; kept by the caller across parts. */
  readonly goOn: boolean;
  readonly onGoOn: (goOn: boolean) => void;
  readonly onNext: (line: OpnameSheetLine) => void;
  readonly onDone: () => void;
  readonly testID?: string | undefined;
}

export function CountStep({
  chrome,
  opname,
  line,
  lines,
  sheetId,
  scanned,
  goOn,
  onGoOn,
  onNext,
  onDone,
  testID = 'inventory.opname.countPart',
}: CountStepProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const { runner, save } = useCountPart(opname.id, sheetId);
  const [counted, setCounted] = useState(line.counted ?? 0);
  // Rusak pieces are kept apart: counted only when someone opens their box.
  const [rusak, setRusak] = useState<number | null>(line.countedRusak);
  const next = scanned ? null : nextCountable(lines, line.itemId, runtime.userId);
  const who =
    line.countedByName === null || line.recount ? null : countedByText(line.countedByName);
  const details = [line.code, who].filter((part): part is string => part !== null);

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.count.title')}
      onBack={onDone}
      help={ti('inventory.opname.count.zeroHint')}
      primaryLabel={ti('inventory.opname.count.save')}
      onPrimary={() =>
        save(
          line.itemId,
          counted,
          // An unchanged Rusak count is not counted again, unless the part was sent back.
          rusak !== line.countedRusak || line.recount ? rusak : null,
          next !== null && goOn ? () => onNext(next) : onDone,
        )
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.name} testID={`${testID}.name`}>
        {line.name}
      </Text>
      {details.length === 0 ? null : <Text style={styles.meta}>{details.join(' · ')}</Text>}
      {line.recount ? (
        <View style={styles.chip}>
          <Chip label={ti('inventory.opname.sheet.recount')} icon="retry" tone="warning" />
        </View>
      ) : null}
      <View style={styles.stepper}>
        <QuantityStepper
          label={ti('inventory.opname.count.qty')}
          value={counted}
          onChange={setCounted}
          min={0}
          max={MAX_COUNTED_QTY}
          decreaseLabel={ti('inventory.stepper.decrease')}
          increaseLabel={ti('inventory.stepper.increase')}
          limitLabel={limitText}
          testID={`${testID}.qty`}
        />
      </View>
      {rusak === null ? (
        <View style={styles.rusakAdd}>
          <TextButton
            label={ti('inventory.opname.count.rusakAdd')}
            icon="add"
            onPress={() => setRusak(0)}
            testID={`${testID}.rusakAdd`}
          />
        </View>
      ) : (
        <View style={styles.stepper}>
          <QuantityStepper
            label={ti('inventory.opname.count.rusak')}
            value={rusak}
            onChange={setRusak}
            min={0}
            max={MAX_COUNTED_QTY}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            limitLabel={limitText}
            caption={ti('inventory.opname.count.rusakHint')}
            testID={`${testID}.rusak`}
          />
        </View>
      )}
      {next === null ? null : (
        <View style={styles.next}>
          <SwitchRow
            label={ti('inventory.opname.count.goOn')}
            caption={ti('inventory.opname.count.nextIs', { name: next.name })}
            value={goOn}
            onValueChange={onGoOn}
            testID={`${testID}.goOn`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  name: { ...type.heading, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  chip: { flexDirection: 'row', marginTop: space.sm },
  stepper: { marginTop: space.xl },
  // The link's own padding hangs into the gutter, so its text lines up with the rows above.
  rusakAdd: { flexDirection: 'row', marginTop: space.lg, marginLeft: -space.sm },
  next: { marginTop: space.xl },
});
