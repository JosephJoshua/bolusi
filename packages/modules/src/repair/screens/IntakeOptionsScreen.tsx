/**
 * IntakeOptionsScreen — the owner's lists the counter picks from at intake: condition checks,
 * accessories, photo angles, quick brands and ready-by choices. The owner edits each list for every
 * store (rename, reorder, add, remove); anyone allowed to at this store marks the items it doesn't
 * use. Each list is edited on its own screen and saved at once, so nothing half-done reaches the
 * counters, and leaving with unsaved changes asks first.
 */
import { t } from '@bolusi/i18n';
import {
  ChipRow,
  ConfirmSheet,
  ListRow,
  ReorderableList,
  SwitchRow,
  TextButton,
  TextInput,
  ToggleChip,
  color,
  space,
  touch,
  type,
  Text,
  ValueText,
  Rows,
} from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { type DiscardGuard, type StepBack } from '../../screen-kit/index.js';

import { repairAbilities, type RepairAbilities } from '../flows.js';
import {
  INTAKE_OPTION_LISTS,
  READY_UNKNOWN,
  type IntakeOption,
  type IntakeOptionList,
  type IntakeOptionSettings,
} from '../intake-options.js';
import {
  addRow,
  moveRow,
  gradeWarrantyOk,
  removeRow,
  setGradeWarranty,
  toggleGrade,
  updateRow,
  type EditorGrade,
  type EditorRow,
  type ListProblem,
  type RowProblem,
} from '../options-editor.js';

import { tn, type RepairKey } from '../i18n.js';
import { INTAKE_HINT_KEY, INTAKE_LIST_KEY, optionLabel } from '../labels.js';
import { useOptionsEditor } from '../options-editor-form.js';
import { FlowScreen, QueryView, repairStyles, type RepairChrome } from './parts.js';
import { useIntakeOptionSettings, useRepairRuntime } from '../runtime.js';
import { INSTALL_REPAIR_TYPE } from '../intake-options.js';

const PROBLEM_KEY: Readonly<Record<RowProblem | ListProblem, RepairKey>> = {
  emptyLabel: 'repair.options.problem.emptyLabel',
  labelTooLong: 'repair.options.problem.labelTooLong',
  duplicate: 'repair.options.problem.duplicate',
  badReadyBy: 'repair.options.problem.badReadyBy',
  badWarranty: 'repair.options.problem.badWarranty',
  empty: 'repair.options.problem.empty',
  tooMany: 'repair.options.problem.tooMany',
  hidesAll: 'repair.options.problem.hidesAll',
};

export interface IntakeOptionsScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Hardware back closes an open list first (through its discard confirm). */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function IntakeOptionsScreen({
  chrome,
  onClose,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  testID = 'repair.options',
}: IntakeOptionsScreenProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => repairAbilities(runtime.hasPermission), [runtime]);
  const settings = useIntakeOptionSettings();
  const [open, setOpen] = useState<IntakeOptionList | null>(null);
  // The open list's own leave: its discard confirm when it has unsaved changes.
  const [listGuard, setListGuard] = useState<DiscardGuard | null>(null);
  const registerListGuard = useCallback(
    (guard: DiscardGuard | null) => setListGuard(() => guard),
    [],
  );

  useEffect(() => {
    onRegisterDiscardGuard?.(listGuard);
    return () => onRegisterDiscardGuard?.(null);
  }, [listGuard, onRegisterDiscardGuard]);

  useEffect(() => {
    onRegisterStepBack?.(() => {
      if (open === null) return false;
      if (listGuard === null) setOpen(null);
      else listGuard(() => setOpen(null));
      return true;
    });
    return () => onRegisterStepBack?.(null);
  });

  if (open !== null && settings.status === 'ready') {
    return (
      <ListEditor
        key={open}
        list={open}
        settings={settings.data}
        can={can}
        chrome={chrome}
        onDone={() => setOpen(null)}
        onRegisterGuard={registerListGuard}
        testID={`${testID}.list.${open}`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.options.title')}
      dirty={false}
      onBack={onClose}
      help={tn(can.manageIntakeOptions ? 'repair.options.intro' : 'repair.options.introStore')}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView query={settings} onBack={onClose} onRetry={() => undefined} testID={testID}>
        {(data) => (
          <View>
            <Rows style={styles.overview}>
              {INTAKE_OPTION_LISTS.map((list) => (
                <ListRow
                  key={list}
                  primaryText={tn(INTAKE_LIST_KEY[list])}
                  secondaryText={listSummary(data, list)}
                  onPress={() => setOpen(list)}
                  testID={`${testID}.open.${list}`}
                />
              ))}
            </Rows>
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** "9 pilihan · 2 tidak dipakai di toko ini". */
function listSummary(settings: IntakeOptionSettings, list: IntakeOptionList): string {
  const ids = new Set(settings.lists[list].map((option) => option.id));
  const hidden = settings.hidden[list].filter((id) => ids.has(id)).length;
  const count = tn('repair.options.count', { count: ids.size });
  return hidden === 0 ? count : `${count} · ${tn('repair.options.hiddenCount', { count: hidden })}`;
}

function ListEditor({
  list,
  settings,
  can,
  chrome,
  onDone,
  onRegisterGuard,
  testID,
}: {
  readonly list: IntakeOptionList;
  readonly settings: IntakeOptionSettings;
  readonly can: RepairAbilities;
  readonly chrome: RepairChrome;
  readonly onDone: () => void;
  readonly onRegisterGuard: (guard: DiscardGuard | null) => void;
  readonly testID: string;
}): React.JSX.Element {
  const editor = useOptionsEditor(list, settings, can);
  const { runner, state, setState, showProblems, problems, dirty, manage, hide } = editor;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    onRegisterGuard(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterGuard(null);
  }, [dirty, onRegisterGuard]);

  const leave = (): void => (dirty ? setPendingLeave(() => onDone) : onDone());

  const save = (): void =>
    editor.save({
      onSaved: onDone,
      onProblems: () => {
        const first = state.rows.find((row) => problems.rows.has(row.key));
        if (first !== undefined) setExpanded(first.key);
      },
    });

  const add = (): void => {
    const added = addRow(state);
    setState(added.state);
    setExpanded(added.key);
  };
  const hasUnknown = state.rows.some((row) => row.id === READY_UNKNOWN);
  const reorderable = manage && list !== 'readyBy';

  return (
    <FlowScreen
      chrome={chrome}
      title={tn(INTAKE_LIST_KEY[list])}
      dirty="asks"
      onBack={leave}
      help={tn(INTAKE_HINT_KEY[list])}
      primaryLabel={tn('repair.options.save')}
      onPrimary={save}
      primaryDisabled={!dirty}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={
        pendingLeave === null ? null : (
          <ConfirmSheet
            title={tn('repair.options.discardTitle')}
            message={tn('repair.options.discardMessage')}
            confirmLabel={tn('repair.options.discard')}
            onConfirm={() => {
              const proceed = pendingLeave;
              setPendingLeave(null);
              proceed();
            }}
            cancelLabel={tn('repair.options.keepEditing')}
            onCancel={() => setPendingLeave(null)}
            testID={`${testID}.discard`}
          />
        )
      }
      testID={testID}
    >
      <View style={styles.rows} testID={`${testID}.rows`}>
        <ReorderableList
          items={state.rows}
          keyOf={(row) => row.key}
          onMove={(from, to) => setState((s) => moveRow(s, from, to))}
          handleLabel={tn('repair.options.dragHandle')}
          moveUpLabel={tn('repair.options.moveUp')}
          moveDownLabel={tn('repair.options.moveDown')}
          testID={`${testID}.order`}
          renderItem={(row, handle) => (
            <OptionRow
              list={list}
              row={row}
              expanded={manage && expanded === row.key}
              manage={manage}
              hide={hide}
              // An open row holds still while it is being edited, as on iOS.
              handle={reorderable && expanded !== row.key ? handle : null}
              problem={showProblems ? problems.rows.get(row.key) : undefined}
              onToggleExpanded={() => setExpanded((key) => (key === row.key ? null : row.key))}
              grades={settings.lists.grades}
              onChange={(patch) => setState((s) => updateRow(s, row.key, patch))}
              onToggleGrade={(gradeId) => setState((s) => toggleGrade(s, row.key, gradeId))}
              onGradeWarranty={(gradeId, warranty) =>
                setState((s) => setGradeWarranty(s, row.key, gradeId, warranty))
              }
              onRemove={() => {
                setState((s) => removeRow(s, row.key));
                setExpanded(null);
              }}
              testID={`${testID}.row.${row.key}`}
            />
          )}
        />
      </View>
      {manage ? (
        <View style={styles.adds}>
          <TextButton
            label={tn('repair.options.add')}
            icon="add"
            onPress={add}
            testID={`${testID}.add`}
          />
          {list === 'readyBy' && !hasUnknown ? (
            <TextButton
              label={tn('repair.options.addUnknown')}
              icon="add"
              onPress={() => {
                const added = addRow(state);
                setState(updateRow(added.state, added.key, { text: READY_UNKNOWN }));
              }}
              testID={`${testID}.addUnknown`}
            />
          ) : null}
          {editor.addInstall === null ? null : (
            <TextButton
              label={tn('repair.options.addInstall')}
              icon="add"
              onPress={editor.addInstall}
              testID={`${testID}.addInstall`}
            />
          )}
        </View>
      ) : null}
      {showProblems
        ? problems.list.map((problem) => (
            <Text key={problem} style={styles.problem} testID={`${testID}.problem.${problem}`}>
              {tn(PROBLEM_KEY[problem])}
            </Text>
          ))
        : null}
    </FlowScreen>
  );
}

/**
 * One item: its name, and whether this store shows it. The owner taps it open to rename or remove
 * it and drags it by its handle to reorder; someone who may only choose for this store switches it
 * where it stands.
 */
function OptionRow({
  list,
  row,
  expanded,
  manage,
  hide,
  handle,
  problem,
  grades,
  onToggleExpanded,
  onChange,
  onToggleGrade,
  onGradeWarranty,
  onRemove,
  testID,
}: {
  readonly list: IntakeOptionList;
  readonly row: EditorRow;
  readonly expanded: boolean;
  readonly manage: boolean;
  readonly hide: boolean;
  readonly handle: ReactNode;
  readonly problem: RowProblem | undefined;
  /** The franchise's part grades, which a repair type may be done with. */
  readonly grades: readonly IntakeOption[];
  readonly onToggleExpanded: () => void;
  readonly onChange: (patch: Partial<EditorRow>) => void;
  readonly onToggleGrade: (gradeId: string) => void;
  readonly onGradeWarranty: (gradeId: string, warranty: string) => void;
  readonly onRemove: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const newReady = list === 'readyBy' && row.id === null;
  // A ready-by choice is named by its days; one being added shows them as typed.
  const name =
    list === 'readyBy'
      ? newReady
        ? row.text === READY_UNKNOWN
          ? optionLabel('readyBy', { id: READY_UNKNOWN, label: null })
          : row.text.trim() === ''
            ? ''
            : optionLabel('readyBy', { id: row.text.trim(), label: null })
        : optionLabel('readyBy', { id: row.id!, label: null })
      : row.text;
  const editableName =
    manage && !(list === 'readyBy' && (row.id !== null || row.text === READY_UNKNOWN));
  const setShown = (shown: boolean): void => onChange({ hidden: !shown });
  // Sold as it is: no warranty, and its quality is the sparepart's own.
  const install = list === 'repairTypes' && row.id === INSTALL_REPAIR_TYPE;

  if (expanded) {
    return (
      <View style={[styles.row, styles.expanded]} testID={testID}>
        {editableName ? (
          <TextInput
            label={tn(list === 'readyBy' ? 'repair.options.days' : 'repair.options.name')}
            value={row.text}
            onChangeText={(text) => onChange({ text })}
            keyboardType={list === 'readyBy' ? 'number-pad' : 'default'}
            errorMessage={
              problem === undefined || problem === 'badWarranty'
                ? undefined
                : tn(PROBLEM_KEY[problem])
            }
            autoFocus={row.id === null}
            testID={`${testID}.name`}
          />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: true }}
            onPress={onToggleExpanded}
            style={styles.expandedTitle}
          >
            <Text style={styles.name}>{name}</Text>
          </Pressable>
        )}
        {list === 'repairTypes' ? (
          <View style={styles.terms}>
            {grades.length === 0 || install ? null : (
              <View>
                <Text style={styles.termsLabel}>{tn('repair.options.grades')}</Text>
                <ChipRow testID={`${testID}.grades`}>
                  {grades.map((grade) => (
                    <ToggleChip
                      key={grade.id}
                      label={optionLabel('grades', grade)}
                      selected={row.grades.some((offered) => offered.id === grade.id)}
                      onToggle={() => onToggleGrade(grade.id)}
                      testID={`${testID}.grade.${grade.id}`}
                    />
                  ))}
                </ChipRow>
              </View>
            )}
            {/* A graded type's warranty is each grade's; one without grades has its own. */}
            {install ? (
              <Text style={styles.termsLabel}>{tn('repair.options.noWarranty')}</Text>
            ) : gradesShown(row, grades).length === 0 ? (
              <TextInput
                label={tn('repair.options.warrantyDays')}
                value={row.warranty}
                onChangeText={(warranty) => onChange({ warranty: warranty.replace(/\D/g, '') })}
                keyboardType="number-pad"
                maxLength={3}
                errorMessage={
                  problem === 'badWarranty' ? tn('repair.options.problem.badWarranty') : undefined
                }
                testID={`${testID}.warranty`}
              />
            ) : (
              gradesShown(row, grades).map(({ grade, terms }) => (
                <TextInput
                  key={grade.id}
                  label={tn('repair.options.gradeWarranty', {
                    grade: optionLabel('grades', grade),
                  })}
                  value={terms.warranty}
                  onChangeText={(warranty) =>
                    onGradeWarranty(grade.id, warranty.replace(/\D/g, ''))
                  }
                  keyboardType="number-pad"
                  maxLength={3}
                  errorMessage={
                    problem === 'badWarranty' && !gradeWarrantyOk(terms)
                      ? tn('repair.options.problem.badWarranty')
                      : undefined
                  }
                  testID={`${testID}.gradeWarranty.${grade.id}`}
                />
              ))
            )}
            <SwitchRow
              label={tn('repair.options.needsVideo')}
              caption={tn('repair.options.needsVideoCaption')}
              value={row.needsVideo}
              onValueChange={(needsVideo) => onChange({ needsVideo })}
              testID={`${testID}.needsVideo`}
            />
          </View>
        ) : null}
        {hide ? (
          row.id === null ? (
            <Text style={[repairStyles.caption, styles.notSaved]}>
              {tn('repair.options.notSavedYet')}
            </Text>
          ) : (
            <View style={styles.useHere}>
              <SwitchRow
                label={tn('repair.options.showHere')}
                caption={tn('repair.options.showHereCaption')}
                value={!row.hidden}
                onValueChange={setShown}
                testID={`${testID}.shown`}
              />
            </View>
          )
        ) : null}
        <View style={styles.actions}>
          <TextButton
            label={tn('repair.options.done')}
            onPress={onToggleExpanded}
            testID={`${testID}.done`}
          />
          <TextButton
            label={tn('repair.options.remove')}
            icon="remove"
            tone="danger"
            onPress={onRemove}
            testID={`${testID}.remove`}
          />
        </View>
      </View>
    );
  }

  const terms = list === 'repairTypes' ? termsSummary(row, grades) : null;
  const caption =
    problem !== undefined ? (
      <Text style={styles.rowProblem}>{tn(PROBLEM_KEY[problem])}</Text>
    ) : row.hidden || terms !== null ? (
      <Text style={repairStyles.caption}>
        {[terms, row.hidden ? tn('repair.options.hiddenHere') : null]
          .filter((part) => part !== null)
          .join(' · ')}
      </Text>
    ) : null;

  if (!manage) {
    // Only this store's choice to make: the switch is the row.
    return (
      <View style={[styles.row, styles.switchRow]} testID={testID}>
        {hide && row.id !== null ? (
          <SwitchRow
            label={name}
            caption={row.hidden ? tn('repair.options.hiddenHere') : undefined}
            value={!row.hidden}
            onValueChange={setShown}
            testID={`${testID}.shown`}
          />
        ) : (
          <Text style={styles.name}>{name}</Text>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.row, styles.collapsed, handle === null ? null : styles.withHandle]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: false }}
        accessibilityLabel={[name, terms ?? '', row.hidden ? tn('repair.options.hiddenHere') : '']
          .filter((s) => s !== '')
          .join(', ')}
        accessibilityHint={t('core.action.edit')}
        onPress={onToggleExpanded}
        style={({ pressed }) => [styles.rowPress, pressed ? styles.pressed : null]}
      >
        <View style={styles.rowText}>
          <ValueText lines={2} style={[styles.name, row.hidden ? styles.hiddenName : null]}>
            {name === '' ? ' ' : name}
          </ValueText>
          {caption}
        </View>
        <Text style={styles.editLabel}>{t('core.action.edit')}</Text>
      </Pressable>
      {handle}
    </View>
  );
}

/** The grades on the list this repair type is offered in, in the list's order, with their terms. */
function gradesShown(
  row: EditorRow,
  grades: readonly IntakeOption[],
): { grade: IntakeOption; terms: EditorGrade }[] {
  return grades.flatMap((grade) => {
    const terms = row.grades.find((offered) => offered.id === grade.id);
    return terms === undefined ? [] : [{ grade, terms }];
  });
}

/**
 * A repair type's terms under its name: "Garansi 30 hari · Perlu video", or each grade's warranty
 * for one done in grades, "Original 30 hari · KW 7 hari" ("Original, OEM, KW · Garansi 30 hari"
 * when they are all the same).
 */
function termsSummary(row: EditorRow, grades: readonly IntakeOption[]): string {
  const shown = gradesShown(row, grades);
  const days = Number(row.warranty);
  const gradeDays = shown.map(({ terms }) =>
    terms.warranty.trim() === '' ? 0 : Number(terms.warranty),
  );
  const sameForAll = gradeDays.length > 0 && gradeDays.every((d) => d === gradeDays[0]);
  const warranty =
    shown.length > 0 && !(sameForAll && (gradeDays[0] ?? 0) > 0)
      ? shown
          .map(({ grade }, index) => {
            const name = optionLabel('grades', grade);
            const count = gradeDays[index] ?? 0;
            // One grade's terms never break inside, and the dot stays with the pair before it.
            return whole(
              count === 0
                ? tn('repair.options.gradeNoWarranty', { grade: name })
                : tn('repair.options.gradeTerms', { grade: name, count }),
            );
          })
          .join('\u00a0· ')
      : sameForAll && (gradeDays[0] ?? 0) > 0
        ? // Every grade on the same terms: the grades once, then the warranty once.
          `${shown.map(({ grade }) => optionLabel('grades', grade)).join(', ')} · ${whole(
            tn('repair.options.warranty', { count: gradeDays[0] ?? 0 }),
          )}`
        : row.warranty.trim() === '' || days === 0
          ? tn('repair.options.noWarranty')
          : whole(tn('repair.options.warranty', { count: days }));
  return row.needsVideo ? `${warranty} · ${whole(tn('repair.options.videoShort'))}` : warranty;
}

/** One term ("Garansi 30 hari") never breaks inside: a row wraps between terms, not within one. */
function whole(term: string): string {
  return term.replace(/ /g, '\u00a0');
}

const styles = StyleSheet.create({
  overview: { marginHorizontal: -space.lg },
  rows: {
    // Rows run edge to edge so their dividers and pressed state span the screen, like the board.
    marginHorizontal: -space.lg,
  },
  row: {
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
  },
  collapsed: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    alignItems: 'center',
  },
  // The handle's own 48 dp box carries its padding, so the row gives it the right edge.
  withHandle: { paddingRight: space.xs },
  rowPress: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  pressed: { opacity: 0.6 },
  switchRow: { paddingVertical: 0 },
  expanded: { backgroundColor: color.surfaceAlt, paddingVertical: space.md },
  expandedTitle: { minHeight: touch.min, justifyContent: 'center' },
  rowText: { flex: 1 },
  name: { ...type.bodySm, color: color.text },
  hiddenName: { color: color.textMuted },
  rowProblem: { ...type.caption, color: color.danger, marginTop: space.xs },
  editLabel: { ...type.bodySm, fontWeight: '600', color: color.primary },
  useHere: { marginTop: space.sm },
  terms: { marginTop: space.md, gap: space.sm },
  termsLabel: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  notSaved: { marginTop: space.md },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: space.sm,
    marginHorizontal: -space.sm,
  },
  adds: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: space.sm,
    marginHorizontal: -space.sm,
  },
  problem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
});
