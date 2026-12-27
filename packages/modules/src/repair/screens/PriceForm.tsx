/**
 * PriceForm — add a row to the price list, change one, or copy one to more phones. A row is a repair
 * type, the phones it covers (picked from the intake's phone catalog), the part grade when the type
 * is done in grades (Original, OEM, KW: the intake's list), and the price. "Tambah lagi" saves and
 * keeps the repair and the phones for the next grade. A store owner also sets what their store
 * charges instead; one who cannot change the list sees its row as facts and sets only that.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  ConfirmSheet,
  Fact,
  SwitchRow,
  Text,
  TextButton,
  SegmentedControl,
  TextInput,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ModelsField } from '../../inventory/screens/ModelsField.js';
import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import { MAX_LINE_AMOUNT } from '../constants.js';
import { tn } from '../i18n.js';
import {
  priceGradeLabel,
  priceModelsText,
  priceProblemText,
  priceTitle,
  priceTypeLabel,
  usePriceForm,
  usePriceGrades,
  usePriceTypes,
  useRepairCatalog,
  type PriceStart,
} from '../price-list.js';
import type { PriceRow } from '../prices.queries.js';

export interface PriceFormProps {
  readonly chrome: ScreenChrome;
  readonly start: PriceStart;
  /** Saved; the title of the row saved, for the list's notice. */
  readonly onDone: (saved: string) => void;
  readonly onRemoved: () => void;
  /** Start a new row from this one, for other phones. */
  readonly onCopy: (row: PriceRow) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** The grade row's choice for a price that names no grade; no grade id is empty. */
const NO_GRADE = '';

const amountText = (amount: number): string => (amount === 0 ? '' : groupedRupiah(String(amount)));

export function PriceForm({
  chrome,
  start,
  onDone,
  onRemoved,
  onCopy,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.priceForm',
}: PriceFormProps): React.JSX.Element {
  const types = usePriceTypes('business');
  const grades = usePriceGrades();
  const form = usePriceForm(start, types, grades);
  const { draft, set, row, abilities, problems, runner } = form;
  const catalog = useRepairCatalog();
  const { note: notice, say: setNotice } = useDoneNote();
  const [removing, setRemoving] = useState(false);
  const adding = row === null;
  const listEditable = abilities.edit;

  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tn('repair.prices.discard.title'),
      message: tn('repair.prices.discard.message'),
      confirm: tn('repair.prices.discard.confirm'),
      keep: tn('repair.prices.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  const save = (another = false): void => {
    setNotice(null);
    void form.save(another).then((saved) => {
      if (saved === undefined) return;
      if (another) setNotice(tn('repair.prices.saved', { price: saved }));
      else onDone(saved);
    });
  };

  const gradeChoices = grades?.forType(draft.repairType) ?? [];
  const typeLabel = priceTypeLabel(types, draft.repairType);
  const draftTitle = priceTitle(typeLabel, priceGradeLabel(grades?.all ?? null, draft.grade));
  const problem = (key: Parameters<typeof priceProblemText>[0]): string | undefined =>
    problems.has(key) ? priceProblemText(key, form.repeated, draftTitle) : undefined;
  // A phone already priced for this repair and grade is said under the grade when there is one.
  const repeatedAtGrade = gradeChoices.length > 0;

  return (
    <FlowScreen
      chrome={chrome}
      title={tn(
        adding
          ? start.kind === 'copy'
            ? 'repair.prices.copyTitle'
            : 'repair.prices.addTitle'
          : 'repair.prices.editTitle',
      )}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.prices.save')}
      onPrimary={() => save()}
      secondary={
        adding && start.kind !== 'read'
          ? {
              label: tn('repair.prices.saveAnother'),
              onPress: () => save(true),
              disabled: runner.busy,
              testID: `${testID}.another`,
            }
          : undefined
      }
      notice={notice}
      onClearNotice={() => setNotice(null)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={
        removing ? (
          <ConfirmSheet
            title={tn('repair.prices.remove.title')}
            message={tn('repair.prices.remove.message')}
            confirmLabel={tn('repair.prices.remove.confirm')}
            cancelLabel={tn('repair.prices.discard.keep')}
            onConfirm={() => {
              setRemoving(false);
              void form.remove().then((done) => {
                if (done) onRemoved();
              });
            }}
            onCancel={() => setRemoving(false)}
            testID={`${testID}.removeConfirm`}
          />
        ) : (
          discard.overlay
        )
      }
      testID={testID}
    >
      <View style={styles.fields}>
        {listEditable ? (
          <>
            {start.kind !== 'read' ? null : (
              // From "Isi dari foto": what the paper says, to complete the row from.
              <Text style={styles.readNote} testID={`${testID}.readNote`}>
                {start.note}
              </Text>
            )}
            <View>
              <Text style={styles.label}>{tn('repair.prices.repairType')}</Text>
              <SegmentedControl
                options={(types ?? []).map((type) => ({ value: type.id, label: type.label }))}
                value={draft.repairType}
                onChange={(repairType) => set({ repairType })}
                // The business's whole list, which grows: one row that scrolls, the pick in sight.
                layout="scroll"
                bleed
                testID={`${testID}.type`}
              />
              {problem('repairType') === undefined ? null : (
                <Text style={styles.error}>{problem('repairType')}</Text>
              )}
            </View>
            <View>
              <ModelsField
                label={tn('repair.prices.models')}
                value={draft.models}
                onChange={(models) => set({ models })}
                catalog={catalog}
                testID={`${testID}.models`}
              />
              {(problem('models') ?? (repeatedAtGrade ? undefined : problem('repeated'))) ===
              undefined ? null : (
                <Text style={styles.error} testID={`${testID}.modelsProblem`}>
                  {problem('models') ?? problem('repeated')}
                </Text>
              )}
            </View>
            {gradeChoices.length === 0 ? null : (
              <View>
                <Text style={styles.label}>{tn('repair.prices.grade')}</Text>
                <SegmentedControl
                  options={[
                    ...gradeChoices.map((grade) => ({ value: grade.id, label: grade.label })),
                    // Under "Kualitas", "Semua" says it, and keeps the grades on one row.
                    { value: NO_GRADE, label: tn('repair.prices.anyGrade') },
                  ]}
                  value={draft.grade ?? NO_GRADE}
                  onChange={(grade) => set({ grade: grade === NO_GRADE ? null : grade })}
                  testID={`${testID}.grade`}
                />
                {problem('repeated') === undefined ? null : (
                  <Text style={styles.error} testID={`${testID}.modelsProblem`}>
                    {problem('repeated')}
                  </Text>
                )}
              </View>
            )}
            <TextInput
              label={tn('repair.prices.amount')}
              prefix={tn('repair.desk.currency')}
              placeholder="0"
              value={amountText(draft.amount)}
              onChangeText={(text) => {
                if (acceptsRupiahText(text, MAX_LINE_AMOUNT)) {
                  set({ amount: parseRupiah(text, MAX_LINE_AMOUNT) ?? 0 });
                }
              }}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={problem('amount')}
              testID={`${testID}.amount`}
            />
            {start.kind !== 'gap' || start.gap.suggested === null ? null : (
              // From "Belum ada harga": where the price came from, to check before it is saved.
              <Text style={styles.suggested} testID={`${testID}.suggested`}>
                {tn('repair.prices.gaps.suggested', {
                  amount: formatMoney(start.gap.suggested),
                  count: start.gap.count,
                })}
              </Text>
            )}
          </>
        ) : row === null ? null : (
          <View style={styles.facts}>
            <Fact
              label={tn('repair.prices.repairType')}
              value={priceTitle(typeLabel, priceGradeLabel(grades?.all ?? null, row.grade))}
            />
            <Fact label={tn('repair.prices.models')} value={priceModelsText(row.models)} wide />
            <Fact label={tn('repair.prices.listAmount')} value={formatMoney(row.listAmount)} />
          </View>
        )}
        {abilities.store && row !== null ? (
          <View testID={`${testID}.store`}>
            <SwitchRow
              label={tn('repair.prices.storeOwn')}
              caption={tn('repair.prices.storeOwnCaption')}
              value={draft.storeAmount !== null}
              onValueChange={(on) => set({ storeAmount: on ? draft.amount : null })}
              testID={`${testID}.storeOwn`}
            />
            {draft.storeAmount === null ? null : (
              <View style={styles.storeAmount}>
                <TextInput
                  label={tn('repair.prices.storeAmount')}
                  prefix={tn('repair.desk.currency')}
                  placeholder="0"
                  value={amountText(draft.storeAmount)}
                  onChangeText={(text) => {
                    if (acceptsRupiahText(text, MAX_LINE_AMOUNT)) {
                      set({ storeAmount: parseRupiah(text, MAX_LINE_AMOUNT) ?? 0 });
                    }
                  }}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  errorMessage={problem('storeAmount')}
                  testID={`${testID}.storeAmount`}
                />
              </View>
            )}
          </View>
        ) : null}
        {row !== null && listEditable ? (
          <View style={styles.rowActions}>
            <TextButton
              label={tn('repair.prices.copy')}
              icon="add"
              onPress={() => discard.requestLeave(() => onCopy(row))}
              testID={`${testID}.copy`}
            />
            <TextButton
              label={tn('repair.prices.remove.action')}
              icon="remove"
              tone="danger"
              onPress={() => setRemoving(true)}
              testID={`${testID}.remove`}
            />
          </View>
        ) : null}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.xl },
  readNote: { ...type.body, color: color.text },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  error: { ...type.caption, color: color.danger, marginTop: space.xs },
  suggested: { ...type.caption, color: color.textMuted, marginTop: -space.lg },
  facts: { gap: space.md },
  storeAmount: { marginTop: space.md },
  rowActions: { alignItems: 'flex-start', gap: space.sm, marginLeft: -space.sm },
});
