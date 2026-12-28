/**
 * CountStep — one part's count on the phone: how many are on the shelf, by the buttons or typed.
 * Saving goes back to the sheet, or, while "next" is on, straight on to the next part in the list's
 * order, so a run of parts (a paper sheet typed in top to bottom) never goes back to the list in
 * between. A part opened by a scan goes back to the sheet, where the next scan starts. Its Rusak
 * pieces, kept apart, have a box of their own once opened. A part nobody counted starts empty, so
 * pressing Simpan twice never saves a 0 nobody counted: none is said with "Tidak ada (0)". Blind: it
 * never shows what the store should have.
 */
import { Chip, SwitchRow, Text, TextButton, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AskedPart } from '../../../screen-kit/screens/asked-part.js';
import { QuantityStepper } from '../../../screen-kit/screens/quantity-stepper.js';
import { notCountText } from '../../typed-count.js';
import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { MAX_TYPED_COUNT } from '../../constants.js';
import { ti } from '../../i18n.js';
import { useCountPart } from '../../opname/actions.js';
import type { OpnameRow, OpnameSheetLine } from '../../opname/queries.js';
import { countedByText, nextLine, ownRecount, shownCount } from '../../opname/view.js';
import { useInventoryRuntime } from '../../runtime.js';

export interface CountStepProps {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  readonly line: OpnameSheetLine;
  /** The parts as the sheet listed them: "next" is the one after this. */
  readonly lines: readonly OpnameSheetLine[];
  /** The paper sheet being typed in; null while counting directly. */
  readonly sheetId: string | null;
  /** The part's row number on that sheet. */
  readonly number: number | null;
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
  number,
  scanned,
  goOn,
  onGoOn,
  onNext,
  onDone,
  testID = 'inventory.opname.countPart',
}: CountStepProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const { runner, save } = useCountPart(opname.id, sheetId);
  // Empty until counted, and again while the part waits for its recount.
  const before = { stock: shownCount(line, 'stock'), rusak: shownCount(line, 'rusak') };
  const [counted, setCounted] = useState<number | null>(before.stock);
  const [typedWrong, setTypedWrong] = useState({ stock: '', rusak: '' });
  // Rusak pieces are kept apart: counted only when someone opens their box, or sent them back.
  const [rusakOpen, setRusakOpen] = useState(
    line.countedRusak !== null || line.awaits.rusak !== null,
  );
  const [rusak, setRusak] = useState<number | null>(before.rusak);
  const missing = counted === null || (rusak === null && line.awaits.rusak !== null);
  const wrong = typedWrong.stock !== '' || typedWrong.rusak !== '';
  // The box the line over the button is about: a wrong one before an empty one.
  const asks =
    typedWrong.stock !== ''
      ? 'stock'
      : typedWrong.rusak !== ''
        ? 'rusak'
        : counted === null
          ? 'stock'
          : missing
            ? 'rusak'
            : null;
  const next = scanned ? null : nextLine(lines, line.itemId);
  const who =
    line.countedByName === null || line.recount ? null : countedByText(line.countedByName);
  const details = [
    number === null ? null : ti('inventory.opname.count.row', { number }),
    line.code,
    who,
  ].filter((part): part is string => part !== null);

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.count.title')}
      dirty={counted !== before.stock || rusak !== before.rusak || wrong}
      onBack={onDone}
      help={ti('inventory.opname.count.zeroHint')}
      primaryLabel={ti('inventory.opname.count.save')}
      onPrimary={() =>
        save(
          line.itemId,
          // Only what is new is a count: moving past a part already counted counts nothing.
          counted === before.stock ? null : counted,
          rusak === before.rusak ? null : rusak,
          next !== null && goOn ? () => onNext(next) : onDone,
        )
      }
      primaryDisabled={missing || wrong}
      primaryHint={
        wrong
          ? ti('inventory.count.fixFirst')
          : missing
            ? ti('inventory.opname.count.enterFirst')
            : undefined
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
      {ownRecount(line, runtime.userId) ? (
        <Text style={styles.note} testID={`${testID}.own`}>
          {ti('inventory.opname.count.own')}
        </Text>
      ) : null}
      {line.recount && opname.closeNote !== null && opname.closeNote !== '' ? (
        <Text style={styles.note} testID={`${testID}.note`}>
          {ti('inventory.opname.sheet.recountNote', { note: opname.closeNote })}
        </Text>
      ) : null}
      <View style={styles.stepper}>
        <AskedPart asked={asks === 'stock'}>
          <QuantityStepper
            label={ti('inventory.opname.count.qty')}
            value={counted}
            onChange={(next) => {
              setCounted(next);
              setTypedWrong((now) => ({ ...now, stock: '' }));
            }}
            onInvalid={(typed) => {
              setCounted(null);
              setTypedWrong((now) => ({ ...now, stock: typed }));
            }}
            min={0}
            max={MAX_TYPED_COUNT}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            caption={typedWrong.stock === '' ? undefined : notCountText(typedWrong.stock)}
            captionTone={typedWrong.stock === '' ? 'muted' : 'danger'}
            testID={`${testID}.qty`}
          />
        </AskedPart>
      </View>
      {counted === null && typedWrong.stock === '' ? (
        <View style={styles.link}>
          <TextButton
            label={ti('inventory.opname.count.none')}
            onPress={() => setCounted(0)}
            testID={`${testID}.none`}
          />
        </View>
      ) : null}
      {!rusakOpen ? (
        <View style={styles.link}>
          <TextButton
            label={ti('inventory.opname.count.rusakAdd')}
            icon="add"
            onPress={() => setRusakOpen(true)}
            testID={`${testID}.rusakAdd`}
          />
        </View>
      ) : (
        <View style={styles.stepper}>
          <AskedPart asked={asks === 'rusak'}>
            <QuantityStepper
              label={ti('inventory.opname.count.rusak')}
              value={rusak}
              onChange={(next) => {
                setRusak(next);
                setTypedWrong((now) => ({ ...now, rusak: '' }));
              }}
              onInvalid={(typed) => {
                setRusak(null);
                setTypedWrong((now) => ({ ...now, rusak: typed }));
              }}
              min={0}
              max={MAX_TYPED_COUNT}
              decreaseLabel={ti('inventory.stepper.decrease')}
              increaseLabel={ti('inventory.stepper.increase')}
              caption={
                typedWrong.rusak === ''
                  ? ti('inventory.opname.count.rusakHint')
                  : notCountText(typedWrong.rusak)
              }
              captionTone={typedWrong.rusak === '' ? 'muted' : 'danger'}
              testID={`${testID}.rusak`}
            />
          </AskedPart>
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
  note: { ...type.body, color: color.text, marginTop: space.sm },
  chip: { flexDirection: 'row', marginTop: space.sm },
  stepper: { marginTop: space.xl },
  // The link's own padding hangs into the gutter, so its text lines up with the rows above.
  link: { flexDirection: 'row', marginTop: space.lg, marginLeft: -space.sm },
  next: { marginTop: space.xl },
});
