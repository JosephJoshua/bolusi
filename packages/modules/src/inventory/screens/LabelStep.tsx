/**
 * LabelStep — Cetak label on the phone: the parts and how many labels of each, with the price for a
 * shelf label, and where on the A4 sheet the first one goes. The print dialog it opens shows the
 * sheet itself. The rules live in label-form.tsx, shared with the PC's dialog.
 */
import {
  Banner,
  border,
  color,
  QuantityStepper,
  Rows,
  space,
  SwitchRow,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { limitText } from '../../screen-kit/index.js';
import type { BulkRow, DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { LABEL_SHEET, LABELS_PER_SHEET, MAX_LABEL_COPIES } from '../barcode-label.js';
import { ti } from '../i18n.js';
import { labelLineCaption, useLabelForm, type LabelForm, type LabelLine } from '../label-form.js';
import type { LabelPrinter } from '../runtime.js';
import { PickPartStep } from './PickPartStep.js';

export interface LabelStepProps {
  readonly chrome: ScreenChrome;
  readonly printer: LabelPrinter;
  /** The ticked items or the open part, one label each. */
  readonly start: readonly BulkRow[];
  /** Finding one more part to label, held above so Android's back closes it first. */
  readonly picking: boolean;
  readonly onPicking: (picking: boolean) => void;
  /** Gets what to tell once the print dialog opened. */
  readonly onDone: (message: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function LabelStep({
  chrome,
  printer,
  start,
  picking,
  onPicking,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.labels',
}: LabelStepProps): React.JSX.Element {
  const form = useLabelForm(printer, start, onDone);
  const discard = useDiscardConfirm({
    dirty: form.lines.length > start.length,
    copy: {
      title: ti('inventory.label.discard.title'),
      message: ti('inventory.label.discard.message'),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  if (picking) {
    return (
      <PickPartStep
        chrome={chrome}
        title={ti('inventory.label.addPart')}
        picked={new Set(form.lines.map((line) => line.itemId))}
        onPick={(item) => {
          form.add(item);
          onPicking(false);
        }}
        onCancel={() => onPicking(false)}
        testID={`${testID}.pick`}
      />
    );
  }

  return (
    <FlowScreen
      dirty="asks"
      chrome={
        form.problem === null
          ? chrome
          : {
              ...chrome,
              banner: (
                <Banner variant="danger" message={form.problem} testID={`${testID}.problem`} />
              ),
            }
      }
      title={ti('inventory.label.title')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={
        form.total === 0
          ? ti('inventory.label.printNone')
          : ti('inventory.label.print', { count: form.total })
      }
      onPrimary={form.print}
      primaryDisabled={form.blocker !== null}
      primaryHint={form.blocker ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <SwitchRow
        label={ti('inventory.label.withPrice')}
        caption={ti('inventory.label.withPriceHint')}
        value={form.withPrice}
        onValueChange={form.setWithPrice}
        testID={`${testID}.withPrice`}
      />
      <Section
        title={ti('inventory.label.parts')}
        action={
          <TextButton
            label={ti('inventory.label.addPart')}
            onPress={() => onPicking(true)}
            testID={`${testID}.addPart`}
          />
        }
        testID={`${testID}.lines`}
      >
        {form.lines.length === 0 ? (
          <Text style={styles.muted}>{ti('inventory.label.pickParts')}</Text>
        ) : (
          <Rows>
            {form.lines.map((line) => (
              <Line
                key={line.itemId}
                line={line}
                form={form}
                testID={`${testID}.line.${line.itemId}`}
              />
            ))}
          </Rows>
        )}
      </Section>
      <SheetPlace form={form} testID={`${testID}.sheet`} />
    </FlowScreen>
  );
}

function Line({
  line,
  form,
  testID,
}: {
  readonly line: LabelLine;
  readonly form: LabelForm;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.line} testID={testID}>
      <View style={styles.lineTop}>
        <Text style={styles.lineName}>{line.name}</Text>
        <TextButton
          label={ti('inventory.label.remove')}
          accessibilityLabel={`${ti('inventory.label.remove')} ${line.name}`}
          tone="danger"
          onPress={() => form.remove(line.itemId)}
          edge="end"
          testID={`${testID}.remove`}
        />
      </View>
      <QuantityStepper
        label={line.name}
        labelShown={false}
        value={line.copies}
        onChange={(copies) => form.setCopies(line.itemId, copies)}
        min={1}
        max={MAX_LABEL_COPIES}
        decreaseLabel={ti('inventory.stepper.decrease')}
        increaseLabel={ti('inventory.stepper.increase')}
        limitLabel={limitText}
        caption={labelLineCaption(line, form.withPrice)}
        testID={`${testID}.copies`}
      />
    </View>
  );
}

/** The places on a sheet, 1 to 36, row by row. */
const SHEET_ROWS = Array.from({ length: LABEL_SHEET.rows }, (_, row) =>
  Array.from({ length: LABEL_SHEET.columns }, (__, i) => row * LABEL_SHEET.columns + i + 1),
);

/** Where on the first A4 sheet the labels start, beside a small picture of that sheet. */
function SheetPlace({
  form,
  testID,
}: {
  readonly form: LabelForm;
  readonly testID: string;
}): React.JSX.Element {
  const last = form.startAt + Math.max(form.total, 1) - 1;
  return (
    <Section title={ti('inventory.label.paper')} testID={testID}>
      <Text style={styles.muted}>
        {form.total === 0 ? '' : `${ti('inventory.label.sheets', { count: form.sheets })}. `}
        {ti('inventory.label.paperHint')}
      </Text>
      <View style={styles.place}>
        <View style={styles.startAt}>
          <QuantityStepper
            label={ti('inventory.label.startAt')}
            value={form.startAt}
            onChange={form.setStartAt}
            min={1}
            max={LABELS_PER_SHEET}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            limitLabel={limitText}
            testID={`${testID}.startAt`}
          />
        </View>
        <View
          style={styles.map}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID={`${testID}.map`}
        >
          {SHEET_ROWS.map((places) => (
            <View key={places[0]} style={styles.mapRow}>
              {places.map((place) => (
                <View
                  key={place}
                  style={[
                    styles.cell,
                    place < form.startAt ? styles.used : place <= last ? styles.filled : null,
                  ]}
                />
              ))}
            </View>
          ))}
        </View>
      </View>
      <Text style={styles.muted}>
        {`${ti('inventory.label.startAtHint')} ${ti('inventory.label.sheetUsed')}`}
      </Text>
    </Section>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.caption, color: color.textMuted },
  line: { paddingVertical: space.md, gap: space.sm },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  lineName: { ...type.bodyBold, color: color.text, flex: 1 },
  place: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.lg,
    marginVertical: space.md,
  },
  startAt: { flexGrow: 1 },
  // The first sheet at a glance: used places grey, the labels this print puts there blue.
  map: {
    gap: border.hairline,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.border,
  },
  mapRow: { flexDirection: 'row', gap: border.hairline },
  cell: { width: space.lg, height: space.md, backgroundColor: color.surface },
  used: { backgroundColor: color.textDisabled },
  filled: { backgroundColor: color.primary },
});
