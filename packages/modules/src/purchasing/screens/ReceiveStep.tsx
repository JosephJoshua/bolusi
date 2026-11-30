/**
 * ReceiveStep — what arrived on a placed order: each part opens at what is still to come, and the
 * buyer sets what actually came, with the buy price per piece from the supplier's nota when they
 * have it (it can be filled in later). Saving adds it all to this store's stock in one go.
 */
import {
  ActionChip,
  Button,
  Chip,
  ChipRow,
  QuantityStepper,
  TextButton,
  TextInput,
  color,
  space,
  type,
  Text,
  Rows,
  InlineAction,
} from '@bolusi/ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import type { OrderDetailRow } from '../queries.js';
import {
  notaActionLabel,
  notaLineNote,
  notaStatus,
  useReceiveForm,
  type NotaScan,
} from '../receive-form.js';

export interface ReceiveStepProps {
  readonly chrome: ScreenChrome;
  readonly order: OrderDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function ReceiveStep({
  chrome,
  order,
  onDone,
  onCancel,
  testID = 'purchasing.receive',
}: ReceiveStepProps): React.JSX.Element {
  const form = useReceiveForm(order, onDone);
  const { runner, counts, prices } = form;
  const lines = receiveLines(order.lines, counts);

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.receive.title')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.receive.save')}
      onPrimary={form.save}
      primaryDisabled={form.total === 0}
      primaryHint={tp('purchasing.receive.nothing')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {form.nota === null ? null : <NotaBlock nota={form.nota} testID={`${testID}.nota`} />}
      <Rows>
        {lines.shown.map((line) => (
          <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
            <Text style={styles.name}>{line.name}</Text>
            <NotaLineNote
              nota={form.nota}
              itemId={line.itemId}
              testID={`${testID}.line.${line.itemId}.nota`}
            />
            <QuantityStepper
              label={tp('purchasing.receive.arrived')}
              value={counts[line.itemId] ?? 0}
              onChange={(qty) => form.setCount(line.itemId, qty)}
              min={0}
              max={MAX_LINE_QTY}
              decreaseLabel={tp('purchasing.form.decrease')}
              increaseLabel={tp('purchasing.form.increase')}
              caption={receiveHint(line, counts[line.itemId] ?? 0)}
              testID={`${testID}.line.${line.itemId}.qty`}
            />
            {(counts[line.itemId] ?? 0) > 0 ? (
              <TextInput
                label={tp('purchasing.receive.price')}
                value={rupiahFieldText(prices[line.itemId] ?? '', MAX_UNIT_COST)}
                onChangeText={(next) => {
                  if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
                  form.setPrice(line.itemId, next.replace(/\D/g, ''));
                }}
                keyboardType="number-pad"
                selectTextOnFocus
                testID={`${testID}.line.${line.itemId}.price`}
              />
            ) : null}
          </View>
        ))}
      </Rows>
      {lines.complete === null ? null : (
        <Text style={styles.complete} testID={`${testID}.complete`}>
          {lines.complete}
        </Text>
      )}
      <NotaExtra nota={form.nota} testID={`${testID}.nota.extra`} />
      <View style={styles.noteField}>
        <TextInput
          label={tp('purchasing.receive.note')}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** "Isi dari foto nota" and, once asked, where the reading stands with its one next step. */
function NotaBlock({ nota, testID }: { readonly nota: NotaScan; readonly testID: string }) {
  const status = notaStatus(nota.state);
  const act = status.action === 'again' ? nota.again : nota.take;
  return (
    <View style={styles.nota} testID={testID}>
      {status.text === null ? (
        <View style={styles.take}>
          <Button
            label={tp('purchasing.receive.nota.take')}
            onPress={nota.take}
            variant="secondary"
            size="compact"
            testID={`${testID}.take`}
          />
        </View>
      ) : (
        // Where the reading stands, with its one next step at the end of the same line.
        <View style={styles.notaLine}>
          <InlineAction
            action={
              status.action === null ? null : (
                <TextButton
                  label={notaActionLabel(status.action)}
                  icon={status.action === 'again' ? undefined : 'camera'}
                  onPress={act}
                  testID={`${testID}.${status.action}`}
                />
              )
            }
          >
            <View style={styles.notaStatus}>
              {nota.state.stage === 'reading' ? <ActivityIndicator color={color.primary} /> : null}
              <Text
                style={[styles.notaText, status.problem ? styles.notaProblem : null]}
                testID={`${testID}.status`}
              >
                {status.text}
              </Text>
            </View>
          </InlineAction>
        </View>
      )}
      {status.hint === null ? null : <Text style={styles.hint}>{status.hint}</Text>}
    </View>
  );
}

/** The nota's line taken as this part, as written, and a mark when it needs a look. */
function NotaLineNote({
  nota,
  itemId,
  testID,
}: {
  readonly nota: NotaScan | null;
  readonly itemId: string;
  readonly testID: string;
}) {
  const mark = nota?.lineOf(itemId) ?? null;
  const note = notaLineNote(mark);
  if (note === null) return null;
  // A part the nota seems not to list, beside nota lines no part took: one may be this part.
  const extra = mark === 'missing' && nota?.state.stage === 'read' ? nota.state.match.extra : [];
  return (
    <View style={styles.lineNoteBlock} testID={testID}>
      <View style={styles.lineNote}>
        <Text style={styles.lineNoteText}>{note.text}</Text>
        {note.check ? (
          <Chip label={tp('purchasing.receive.nota.check')} icon="warning" tone="warning" />
        ) : null}
      </View>
      {extra.length === 0 ? null : (
        <>
          <Text style={styles.lineNoteText}>{tp('purchasing.receive.nota.pick')}</Text>
          <ChipRow testID={`${testID}.pick`}>
            {extra.map((line, index) => (
              <ActionChip
                key={index}
                label={line.text}
                icon="add"
                onPress={() => nota?.assign(itemId, index)}
                testID={`${testID}.pick.${index}`}
              />
            ))}
          </ChipRow>
        </>
      )}
    </View>
  );
}

/** Lines on the nota that are no part of this order, so nothing on it goes unseen. */
function NotaExtra({ nota, testID }: { readonly nota: NotaScan | null; readonly testID: string }) {
  if (nota?.state.stage !== 'read' || nota.state.match.extra.length === 0) return null;
  return (
    <View style={styles.extra} testID={testID}>
      <Text style={styles.extraTitle}>{tp('purchasing.receive.nota.extra')}</Text>
      {nota.state.match.extra.map((line, index) => (
        <Text key={index} style={styles.lineNoteText}>
          {line.text}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  nota: { marginBottom: space.md, gap: space.xs, alignItems: 'flex-start' },
  notaLine: { alignSelf: 'stretch' },
  notaStatus: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'stretch' },
  notaText: { ...type.body, color: color.text, flexShrink: 1 },
  notaProblem: { color: color.warning },
  lineNoteBlock: { gap: space.xs },
  lineNote: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  lineNoteText: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  extra: { marginTop: space.lg, gap: space.xs },
  extraTitle: { ...type.bodyBold, color: color.text },
  noteField: { marginTop: space.xl },
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  take: { alignSelf: 'stretch' },
  complete: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  line: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  name: { ...type.bodyBold, color: color.text },
});
