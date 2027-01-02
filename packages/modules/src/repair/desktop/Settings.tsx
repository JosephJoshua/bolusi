// The owner's repair settings on the counter PC, each a page of the PC's Settings: one intake list
// ("Pilihan saat terima HP"), the cancellation fees, when an uncollected phone is flagged, which
// repairs each technician does, and what the slips print. They run the same
// commands and pure form logic as the phone screens; only the layout is the desktop's (inline rows
// to type in, drag to reorder, one save bar). Each page tells Settings whether it holds unsaved
// changes, so leaving it asks first.
import { useDoneNote } from '../../screen-kit/index.js';
import { t } from '@bolusi/i18n';
import type { MediaRefMime } from '@bolusi/schemas';
import {
  ActionRow,
  Banner,
  Button,
  Card,
  Chip,
  ChipGrid,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconButton,
  Section,
  SettingsPanel,
  Skeleton,
  SortableList,
  Switch,
  TextArea,
  TextField,
  ToggleChip,
  Tooltip,
} from '@bolusi/ui-web';
import { ImagePlus, OctagonX, Plus, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { ReminderSettings } from '../reminders.js';
import { repairAbilities, type RepairAbilities } from '../flows.js';
import { tn, type RepairKey } from '../i18n.js';
import {
  READY_UNKNOWN,
  type IntakeOption,
  type IntakeOptionList,
  type IntakeOptionSettings,
} from '../intake-options.js';
import { INTAKE_HINT_KEY, INTAKE_LIST_KEY, optionLabel } from '../labels.js';
import {
  addRow,
  moveRow,
  gradeWarrantyOk,
  removeRow,
  setGradeWarranty,
  toggleGrade,
  updateRow,
  type EditorRow,
  type EditorState,
  type ListProblem,
  type RowProblem,
} from '../options-editor.js';
import { MAX_RECEIPT_NOTE } from '../constants.js';
import { useOptionsEditor } from '../options-editor-form.js';
import {
  useCancelFeesForm,
  useMessagesForm,
  usePrintSettingsForm,
  useRemindersForm,
} from '../settings-forms.js';
import { monthView, offersSwitch, sentRows, type MonthView } from '../automatic-status.js';
import { useSkillsForm } from '../queue-hooks.js';
import { type PrintSettingsForm } from '../print-settings-form.js';
import type { CancelFees, PrintSettings, StoreMessages } from '../queries.js';
import {
  useAutomaticStatus,
  useCancelFees,
  useIntakeOptionSettings,
  usePrintSettings,
  usePrintStoreName,
  useRepairRuntime,
  useRepairThumbnail,
  useLateLimit,
  useReminderSettings,
  useStoreMessages,
  useUncollectedLimit,
} from '../runtime.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { MoneyField } from './parts.js';
import { INSTALL_REPAIR_TYPE } from '../intake-options.js';

/** What every settings page takes from Settings. */
export interface RepairSettingsProps {
  /** Says whether the page holds unsaved changes, so Settings asks before leaving it. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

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

/** Reports `dirty` to Settings as it changes, and clean again when the page goes. */
export function useReportDirty(
  dirty: boolean,
  onDirtyChange: RepairSettingsProps['onDirtyChange'],
): void {
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => report.current?.(false), []);
}

/**
 * The bar at the bottom of a settings form: what the last save did, a way to drop the changes and
 * the save itself (Ctrl+S as well), which waits until something changed.
 */
export function SaveBar({
  dirty,
  busy,
  saved,
  problem = null,
  onSave,
  onDiscard,
  saveLabel,
  testId,
}: {
  readonly dirty: boolean;
  readonly busy: boolean;
  /** The last save's confirmation, until the next edit. */
  readonly saved: string | null;
  /** What keeps it from saving, such as rows still to fix. */
  readonly problem?: string | null;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly saveLabel: string;
  readonly testId: string;
}): React.JSX.Element {
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        // Not from behind a dialog (the discard question, a picker): only the page in front saves.
        if (document.querySelector('[role="dialog"], [role="alertdialog"]') !== null) return;
        save.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <ActionRow
      note={
        problem !== null
          ? { text: problem, tone: 'danger', testId: `${testId}.toFix` }
          : saved === null || dirty
            ? null
            : { text: saved, tone: 'success', testId: `${testId}.saved` }
      }
    >
      {dirty ? (
        <Button
          label={tn('repair.desk.settings.discard')}
          variant="text"
          onClick={onDiscard}
          disabled={busy}
          data-testid={`${testId}.discard`}
        />
      ) : null}
      <Button
        label={saveLabel}
        variant="primary"
        shortcut="Ctrl+S"
        onClick={onSave}
        busy={busy}
        disabled={!dirty}
        data-testid={`${testId}.save`}
      />
    </ActionRow>
  );
}

// ── Pilihan saat terima HP: one list ───────────────────────────────────────────────────────────

export function IntakeListSettings({
  list,
  onDirtyChange,
}: RepairSettingsProps & { readonly list: IntakeOptionList }): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => repairAbilities(runtime.hasPermission), [runtime]);
  const [reload, setReload] = useState(0);
  const settings = useIntakeOptionSettings(reload);
  const testId = `repair.desk.options.${list}`;
  return (
    <SettingsPanel
      title={tn(INTAKE_LIST_KEY[list])}
      lead={`${tn(INTAKE_HINT_KEY[list])} ${tn(
        can.manageIntakeOptions ? 'repair.options.intro' : 'repair.options.introStore',
      )}`}
      testId={testId}
    >
      <QueryPanel query={settings} onRetry={() => setReload((n) => n + 1)}>
        {(data) => (
          <ListEditor
            key={list}
            list={list}
            settings={data}
            can={can}
            onDirtyChange={onDirtyChange}
            testId={testId}
          />
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

function ListEditor({
  list,
  settings,
  can,
  onDirtyChange,
  testId,
}: {
  readonly list: IntakeOptionList;
  /** The lists as they are now, kept live: a change from another device shows if nothing is typed. */
  readonly settings: IntakeOptionSettings;
  readonly can: RepairAbilities;
  readonly onDirtyChange: RepairSettingsProps['onDirtyChange'];
  readonly testId: string;
}): React.JSX.Element {
  const editor = useOptionsEditor(list, settings, can);
  const { runner, state, setState, showProblems, problems, dirty, manage, hide } = editor;
  const { note: saved, say: setSaved } = useDoneNote();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  useReportDirty(dirty, onDirtyChange);

  const edit = (next: (current: EditorState) => EditorState): void => {
    setSaved(null);
    setState(next);
  };

  const save = (): void => {
    if (!dirty) return;
    editor.save({ onSaved: () => setSaved(tn('repair.options.saved')) });
  };

  const add = (text = ''): void => {
    const added = addRow(state);
    edit(() => updateRow(added.state, added.key, { text }));
    if (text === '') setFocusKey(added.key);
  };

  const hasUnknown = state.rows.some((row) => row.id === READY_UNKNOWN);
  const reorderable = manage && list !== 'readyBy';
  const listProblems = showProblems ? problems.list : [];

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="rounded-md border border-border bg-surface" data-testid={`${testId}.rows`}>
        <div
          className="flex items-center gap-3 border-b border-border px-3 py-2 text-small font-semibold text-text-muted"
          aria-hidden
        >
          {reorderable ? <span className="w-8 shrink-0" /> : null}
          <span className="min-w-0 flex-1">
            {tn(list === 'readyBy' ? 'repair.options.readyByName' : 'repair.options.name')}
          </span>
          {list === 'repairTypes' ? (
            <>
              <span className="w-28 shrink-0">{tn('repair.options.warrantyDays')}</span>
              <span className="w-20 shrink-0">{tn('repair.options.videoShort')}</span>
            </>
          ) : null}
          {/* Each column as wide as its cells below, so a header sits over its own controls. */}
          {hide ? <span className="w-36 shrink-0">{tn('repair.options.showHere')}</span> : null}
          {manage ? <span className="w-8 shrink-0" /> : null}
        </div>
        <SortableList
          items={state.rows}
          keyOf={(row) => row.key}
          onMove={(from, to) => edit((s) => moveRow(s, from, to))}
          handleLabel={reorderable ? tn('repair.desk.options.dragHandle') : null}
          label={tn(INTAKE_LIST_KEY[list])}
          testId={`${testId}.order`}
          renderItem={(row, handle) => (
            <OptionRow
              list={list}
              row={row}
              manage={manage}
              hide={hide}
              handle={handle}
              focus={focusKey === row.key}
              problem={showProblems ? problems.rows.get(row.key) : undefined}
              grades={settings.lists.grades}
              onChange={(patch) => edit((s) => updateRow(s, row.key, patch))}
              onToggleGrade={(gradeId) => edit((s) => toggleGrade(s, row.key, gradeId))}
              onGradeWarranty={(gradeId, warranty) =>
                edit((s) => setGradeWarranty(s, row.key, gradeId, warranty))
              }
              onRemove={() => edit((s) => removeRow(s, row.key))}
              testId={`${testId}.row.${row.key}`}
            />
          )}
        />
      </div>
      {manage ? (
        <div className="-ml-2 flex flex-wrap gap-2">
          <Button
            label={tn('repair.options.add')}
            icon={Plus}
            variant="text"
            onClick={() => add()}
            data-testid={`${testId}.add`}
          />
          {list === 'readyBy' && !hasUnknown ? (
            <Button
              label={tn('repair.options.addUnknown')}
              icon={Plus}
              variant="text"
              onClick={() => add(READY_UNKNOWN)}
              data-testid={`${testId}.addUnknown`}
            />
          ) : null}
          {editor.addInstall === null ? null : (
            <Button
              label={tn('repair.options.addInstall')}
              icon={Plus}
              variant="text"
              onClick={() => {
                setSaved(null);
                editor.addInstall?.();
              }}
              data-testid={`${testId}.addInstall`}
            />
          )}
        </div>
      ) : null}
      {listProblems.map((problem) => (
        <Banner key={problem} tone="danger" message={tn(PROBLEM_KEY[problem])} />
      ))}
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={dirty}
          busy={runner.busy}
          saved={saved}
          onSave={save}
          onDiscard={editor.discard}
          saveLabel={tn('repair.options.save')}
          testId={testId}
        />
      </FormFooter>
    </div>
  );
}

/**
 * The part grades a repair type is done with, under its name: each grade on the franchise list as a
 * chip, and the warranty days of each one picked beside it.
 */
function GradeTermsField({
  row,
  name,
  grades,
  manage,
  showProblems,
  onToggleGrade,
  onGradeWarranty,
  testId,
}: {
  readonly row: EditorRow;
  readonly name: string;
  readonly grades: readonly IntakeOption[];
  readonly manage: boolean;
  /** Saving was tried with a warranty the rules refuse: point at the field. */
  readonly showProblems: boolean;
  readonly onToggleGrade: (gradeId: string) => void;
  readonly onGradeWarranty: (gradeId: string, warranty: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div
      className="mb-1 mt-2 flex flex-wrap items-center gap-x-6 gap-y-2"
      role="group"
      aria-label={`${tn('repair.options.grades')}: ${name}`}
      data-testid={testId}
    >
      <span className="text-small text-text-muted">{tn('repair.options.grades')}</span>
      {grades.map((grade) => {
        const gradeName = optionLabel('grades', grade);
        const terms = row.grades.find((offered) => offered.id === grade.id);
        if (!manage) {
          return terms === undefined ? null : (
            <span key={grade.id} className="text-small text-text">
              {terms.warranty === '' || terms.warranty === '0'
                ? tn('repair.options.gradeNoWarranty', { grade: gradeName })
                : tn('repair.options.gradeTerms', {
                    grade: gradeName,
                    count: Number(terms.warranty),
                  })}
            </span>
          );
        }
        return (
          <span key={grade.id} className="flex items-center gap-2">
            {/* eslint-disable-next-line bolusi/even-chips -- each grade's chip leads its own warranty field */}
            <ToggleChip
              label={gradeName}
              selected={terms !== undefined}
              onToggle={() => onToggleGrade(grade.id)}
              testId={`${testId}.${grade.id}`}
            />
            {terms === undefined ? null : (
              <span className="flex items-center gap-1">
                <TextField
                  label={`${tn('repair.options.gradeWarranty', { grade: gradeName })}: ${name}`}
                  className="w-16 [&>div:first-child]:sr-only"
                  value={terms.warranty}
                  onChange={(event) =>
                    onGradeWarranty(grade.id, event.target.value.replace(/\D/g, ''))
                  }
                  inputMode="numeric"
                  maxLength={3}
                  error={
                    showProblems && !gradeWarrantyOk(terms)
                      ? tn('repair.options.problem.badWarranty')
                      : undefined
                  }
                  data-testid={`${testId}.${grade.id}.warranty`}
                />
                <span className="text-small text-text-muted">{tn('repair.options.daysUnit')}</span>
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

/**
 * One item, typed in place: its name (or a new ready-by row's days), whether this store shows it,
 * and removing it from every store. Someone who may only choose for this store sees the switch.
 */
function OptionRow({
  list,
  row,
  manage,
  hide,
  handle,
  focus,
  problem,
  grades,
  onChange,
  onToggleGrade,
  onGradeWarranty,
  onRemove,
  testId,
}: {
  readonly list: IntakeOptionList;
  readonly row: EditorRow;
  /** The franchise's part grades, which a repair type may be done with. */
  readonly grades: readonly IntakeOption[];
  readonly onToggleGrade: (gradeId: string) => void;
  readonly onGradeWarranty: (gradeId: string, warranty: string) => void;
  readonly manage: boolean;
  readonly hide: boolean;
  readonly handle: ReactNode;
  /** A row just added: the cursor goes to it, as the owner asked to type. */
  readonly focus: boolean;
  readonly problem: RowProblem | undefined;
  readonly onChange: (patch: Partial<EditorRow>) => void;
  readonly onRemove: () => void;
  readonly testId: string;
}): React.JSX.Element {
  // A ready-by choice is named by its days; only a new one (not "Belum tahu") is typed.
  const typed = manage && !(list === 'readyBy' && (row.id !== null || row.text === READY_UNKNOWN));
  const name =
    list === 'readyBy'
      ? optionLabel('readyBy', { id: row.id ?? row.text.trim(), label: null })
      : row.text;
  const problemText = problem === undefined ? undefined : tn(PROBLEM_KEY[problem]);
  // Sold as it is: no warranty, and its quality is the sparepart's own.
  const install = list === 'repairTypes' && row.id === INSTALL_REPAIR_TYPE;
  return (
    <div
      className="flex flex-wrap items-start gap-x-3 border-b border-border px-3 py-2 last:border-b-0"
      data-testid={testId}
    >
      {handle === null ? null : <div className="pt-1">{handle}</div>}
      <div className="min-w-0 flex-1">
        {typed ? (
          <TextField
            label={tn(list === 'readyBy' ? 'repair.options.days' : 'repair.options.name')}
            // The column header names the field; the label stays for screen readers.
            className="[&>div:first-child]:sr-only"
            value={row.text}
            onChange={(event) => onChange({ text: event.target.value })}
            inputMode={list === 'readyBy' ? 'numeric' : undefined}
            maxLength={list === 'readyBy' ? 2 : 60}
            error={problemText}
            autoFocus={focus}
            data-testid={`${testId}.name`}
          />
        ) : (
          <div className="flex min-h-10 flex-col justify-center">
            <p className={row.hidden ? 'text-body text-text-muted' : 'text-body text-text'}>
              {name}
            </p>
            {problemText === undefined ? null : (
              <p role="alert" className="text-small text-danger">
                {problemText}
              </p>
            )}
          </div>
        )}
      </div>
      {list === 'repairTypes' ? (
        // Each type's terms: the warranty from pickup, and whether intake needs the ownership video.
        <>
          <div className="w-28 shrink-0">
            {row.grades.length > 0 ? (
              <p className="flex min-h-10 items-center text-body text-text-muted">
                {tn('repair.options.perGrade')}
              </p>
            ) : manage && !install ? (
              <TextField
                label={`${tn('repair.options.warrantyDays')}: ${name}`}
                className="[&>div:first-child]:sr-only"
                value={row.warranty}
                onChange={(event) => onChange({ warranty: event.target.value.replace(/\D/g, '') })}
                inputMode="numeric"
                maxLength={3}
                data-testid={`${testId}.warranty`}
              />
            ) : (
              <p className="flex min-h-10 items-center text-body text-text">
                {row.warranty === '' || row.warranty === '0'
                  ? tn('repair.options.noWarranty')
                  : tn('repair.options.warranty', { count: Number(row.warranty) })}
              </p>
            )}
          </div>
          <div className="flex h-10 w-20 shrink-0 items-center">
            <SwitchOnly
              label={`${tn('repair.options.needsVideo')}: ${name}`}
              checked={row.needsVideo}
              onChange={(needsVideo) => onChange({ needsVideo })}
              disabled={!manage}
              testId={`${testId}.needsVideo`}
            />
          </div>
        </>
      ) : null}
      {hide ? (
        <div className="flex h-10 w-36 shrink-0 items-center">
          {row.id === null ? (
            <Tooltip label={tn('repair.options.notSavedYet')}>
              <span tabIndex={0} className="rounded-xs" data-testid={`${testId}.new`}>
                <Chip label={tn('repair.desk.options.new')} icon={Sparkles} tone="info" />
              </span>
            </Tooltip>
          ) : (
            <SwitchOnly
              label={`${tn('repair.options.showHere')}: ${name}`}
              checked={!row.hidden}
              onChange={(shown) => onChange({ hidden: !shown })}
              testId={`${testId}.shown`}
            />
          )}
        </div>
      ) : null}
      {manage ? (
        <div className="flex h-10 shrink-0 items-center">
          <IconButton
            icon={Trash2}
            label={tn('repair.options.remove')}
            onClick={onRemove}
            size="sm"
            data-testid={`${testId}.remove`}
          />
        </div>
      ) : null}
      {list === 'repairTypes' && grades.length > 0 && !install ? (
        // On a line of its own under the row, lined up with the name, so every grade fits beside
        // the others.
        <div className={handle === null ? 'basis-full' : 'basis-full pl-11'}>
          <GradeTermsField
            row={row}
            name={name}
            grades={grades}
            manage={manage}
            showProblems={problem === 'badWarranty'}
            onToggleGrade={onToggleGrade}
            onGradeWarranty={onGradeWarranty}
            testId={`${testId}.grades`}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A switch in a table cell, named for screen readers by its row. */
function SwitchOnly({
  label,
  checked,
  onChange,
  disabled = false,
  testId,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <Switch
      label={label}
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      className="[&>label]:sr-only"
      testId={testId}
    />
  );
}

/** The save bar, pinned to the bottom of the settings view while the form scrolls. */
export function FormFooter({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <div className="sticky bottom-0 z-10 -mb-6 mt-auto border-t border-border bg-surface scroll-pane-bleed-6 py-3">
      {children}
    </div>
  );
}

// ── Biaya pembatalan ───────────────────────────────────────────────────────────────────────────

export function CancelFeesSettings({ onDirtyChange }: RepairSettingsProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const fees = useCancelFees(reload);
  return (
    <SettingsPanel
      title={tn('repair.fees.title')}
      lead={tn('repair.fees.help')}
      testId="repair.desk.fees"
    >
      <QueryPanel query={fees} onRetry={() => setReload((n) => n + 1)}>
        {(saved) => <FeesForm saved={saved} onDirtyChange={onDirtyChange} />}
      </QueryPanel>
    </SettingsPanel>
  );
}

function FeesForm({
  saved,
  onDirtyChange,
}: {
  readonly saved: CancelFees;
  readonly onDirtyChange: RepairSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const form = useCancelFeesForm(saved);
  const { runner, fees, dirty } = form;
  useReportDirty(dirty, onDirtyChange);
  const testId = 'repair.desk.fees';

  const field = (key: keyof CancelFees, label: RepairKey): React.JSX.Element => (
    <MoneyField
      label={tn(label)}
      value={fees[key]}
      onChange={(value) => form.setFee(key, value)}
      error={form.attempted && fees[key] === null ? tn('repair.fees.hint') : undefined}
      data-testid={`${testId}.${key}`}
    />
  );

  return (
    <div className="flex flex-1 flex-col gap-4">
      <Card>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
          {field('beforeWork', 'repair.fees.beforeWork')}
          {field('afterWork', 'repair.fees.afterWork')}
          {field('unrepairable', 'repair.fees.unrepairable')}
        </div>
      </Card>
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={dirty}
          busy={runner.busy}
          saved={form.notice}
          onSave={() => form.save()}
          onDiscard={form.discard}
          saveLabel={tn('repair.fees.save')}
          testId={testId}
        />
      </FormFooter>
    </div>
  );
}

// ── Batas waktu ───────────────────────────────────────────────────────────────────────────────────

export function UncollectedSettings({ onDirtyChange }: RepairSettingsProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const limit = useUncollectedLimit(reload);
  const reminders = useReminderSettings(reload);
  const late = useLateLimit(reload);
  const both =
    limit.status !== 'ready'
      ? limit
      : reminders.status !== 'ready'
        ? reminders
        : late.status !== 'ready'
          ? late
          : {
              status: 'ready' as const,
              data: { days: limit.data.days, reminders: reminders.data, late: late.data.days },
            };
  return (
    <SettingsPanel
      title={tn('repair.uncollected.title')}
      lead={tn('repair.uncollected.lead')}
      testId="repair.desk.uncollected"
    >
      <QueryPanel query={both} onRetry={() => setReload((n) => n + 1)}>
        {(saved) => (
          <UncollectedForm
            savedDays={saved.days}
            savedReminders={saved.reminders}
            savedLate={saved.late}
            onDirtyChange={onDirtyChange}
          />
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

function UncollectedForm({
  savedDays,
  savedReminders,
  savedLate,
  onDirtyChange,
}: {
  readonly savedDays: number;
  readonly savedReminders: ReminderSettings;
  readonly savedLate: number;
  readonly onDirtyChange: RepairSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const form = useRemindersForm(savedDays, savedReminders, savedLate);
  const { runner, dirty } = form;
  useReportDirty(dirty, onDirtyChange);
  const testId = 'repair.desk.uncollected';

  return (
    <div className="flex flex-1 flex-col gap-6">
      <Card>
        <Section title={tn('repair.late.title')} testId={`${testId}.late`}>
          <div className="max-w-xs">
            <TextField
              label={tn('repair.late.days')}
              suffix={tn('repair.options.daysUnit')}
              hint={tn('repair.late.intro')}
              value={form.lateText}
              onChange={(event) => form.setLateText(event.target.value)}
              inputMode="numeric"
              error={form.lateError}
              data-testid={`${testId}.lateDays`}
            />
          </div>
        </Section>
      </Card>
      <Card>
        <Section
          title={tn('repair.reminders.pickupTitle')}
          note={tn('repair.reminders.pickupNote')}
          testId={`${testId}.pickup`}
        >
          <div className="grid max-w-xl grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
            {form.draft.pickupDays.map((text, index) => (
              <TextField
                key={index}
                label={tn('repair.reminders.pickupDay', { number: index + 1 })}
                suffix={tn('repair.options.daysUnit')}
                value={text}
                onChange={(event) => form.setPickupDay(index, event.target.value)}
                inputMode="numeric"
                error={form.errorAt('pickupDays', index)}
                data-testid={`${testId}.pickup.${index}`}
              />
            ))}
          </div>
          <div className="max-w-xs">
            <TextField
              label={tn('repair.uncollected.days')}
              suffix={tn('repair.options.daysUnit')}
              value={form.daysText}
              onChange={(event) => form.setDaysText(event.target.value)}
              inputMode="numeric"
              error={form.daysError}
              data-testid={`${testId}.days`}
            />
          </div>
        </Section>
      </Card>
      <Card>
        <Section title={tn('repair.reminders.reviewTitle')} testId={`${testId}.review`}>
          <div className="grid max-w-xl gap-4">
            <TextField
              label={tn('repair.reminders.reviewLink')}
              hint={tn('repair.reminders.reviewLinkHint')}
              placeholder={tn('repair.reminders.reviewLinkPlaceholder')}
              value={form.draft.reviewLink}
              onChange={(event) => form.setReviewLink(event.target.value)}
              inputMode="url"
              error={form.errorAt('reviewLink')}
              data-testid={`${testId}.reviewLink`}
            />
            <div className="max-w-xs">
              <TextField
                label={tn('repair.reminders.reviewDays')}
                suffix={tn('repair.options.daysUnit')}
                value={form.draft.reviewDays}
                onChange={(event) => form.setReviewDays(event.target.value)}
                inputMode="numeric"
                error={form.errorAt('reviewDays')}
                data-testid={`${testId}.reviewDays`}
              />
            </div>
          </div>
        </Section>
      </Card>
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={dirty}
          busy={runner.busy}
          saved={form.notice}
          onSave={() => form.save()}
          onDiscard={form.discard}
          saveLabel={tn('repair.reminders.save')}
          testId={testId}
        />
      </FormFooter>
    </div>
  );
}

// ── WhatsApp otomatis ─────────────────────────────────────────────────────────────────────────────

/** Whether the store sends WhatsApp messages by itself, what it may cost, and this month so far. */
export function MessagesSettings({
  onDirtyChange,
  onLinkNumber,
}: RepairSettingsProps & {
  /** Opens "Nomor WhatsApp", for whoever may link one. */
  readonly onLinkNumber?: (() => void) | undefined;
}): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const messages = useStoreMessages(reload);
  const reminders = useReminderSettings(reload);
  const both =
    messages.status !== 'ready'
      ? messages
      : reminders.status !== 'ready'
        ? reminders
        : {
            status: 'ready' as const,
            data: { messages: messages.data, reminders: reminders.data },
          };
  return (
    <SettingsPanel
      title={tn('repair.messages.title')}
      lead={tn('repair.messages.lead')}
      testId="repair.desk.messages"
    >
      <QueryPanel query={both} onRetry={() => setReload((n) => n + 1)}>
        {(saved) => (
          <MessagesForm
            saved={saved.messages}
            onLinkNumber={onLinkNumber}
            reminders={saved.reminders}
            onDirtyChange={onDirtyChange}
          />
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

const LEVEL_FILL: Readonly<Record<MonthView['level'], string>> = {
  ok: 'bg-primary',
  near: 'bg-warning',
  usedUp: 'bg-danger',
};

function MessagesForm({
  saved,
  reminders,
  onDirtyChange,
  onLinkNumber,
}: {
  readonly onLinkNumber: (() => void) | undefined;
  readonly saved: StoreMessages;
  readonly reminders: ReminderSettings;
  readonly onDirtyChange: RepairSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const form = useMessagesForm(saved);
  const status = useAutomaticStatus();
  const month = monthView(saved, status);
  const { runner, dirty } = form;
  useReportDirty(dirty, onDirtyChange);
  const testId = 'repair.desk.messages';
  const offered = offersSwitch(saved, status);

  return (
    <div className="flex flex-1 flex-col gap-6">
      {offered ? (
        <Card>
          <div className="flex flex-col gap-4">
            <Switch
              label={tn('repair.messages.sends')}
              caption={tn('repair.messages.sendsHint')}
              checked={form.sends}
              onChange={form.setSends}
              testId={`${testId}.sends`}
            />
            <div className="max-w-xs">
              <MoneyField
                label={tn('repair.messages.limit')}
                hint={tn('repair.messages.limitHint')}
                value={form.limit}
                onChange={form.setLimit}
                error={form.limitError}
                data-testid={`${testId}.limit`}
              />
            </div>
          </div>
        </Card>
      ) : status.kind === 'loading' ? (
        <Skeleton className="h-14" />
      ) : (
        <div data-testid={`${testId}.blocked`}>
          <Banner
            tone="info"
            message={tn(
              status.kind !== 'read'
                ? 'repair.messages.needsInternet'
                : onLinkNumber === undefined
                  ? 'repair.messages.needsNumber'
                  : 'repair.messages.canLink',
            )}
            action={
              status.kind !== 'read' || onLinkNumber === undefined ? undefined : (
                <Button
                  label={tn('repair.messages.link')}
                  variant="secondary"
                  size="sm"
                  onClick={onLinkNumber}
                  data-testid={`${testId}.link`}
                />
              )
            }
          />
        </div>
      )}
      {offered ? (
        <Card>
          <Section title={tn('repair.messages.month')} testId={`${testId}.month`}>
            {month === null ? (
              status.kind === 'loading' ? (
                <Skeleton className="h-14" />
              ) : (
                <p className="text-body text-text-muted">{tn('repair.messages.offline')}</p>
              )
            ) : (
              <div className="flex flex-col gap-4">
                {month.problem === null ? null : <Banner tone="danger" message={month.problem} />}
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="tabular text-body text-text-muted">
                      <span className="text-title font-semibold text-text">{month.spentText}</span>{' '}
                      {month.ofText}
                    </p>
                    {month.levelText === null ? null : (
                      <Chip
                        label={month.levelText}
                        icon={month.level === 'usedUp' ? OctagonX : TriangleAlert}
                        tone={month.level === 'usedUp' ? 'danger' : 'warning'}
                      />
                    )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden>
                    <div
                      className={`h-full rounded-full ${LEVEL_FILL[month.level]}`}
                      style={{ width: `${String(Math.round(month.share * 100))}%` }}
                    />
                  </div>
                </div>
                <FactGrid>
                  <Fact label={tn('repair.messages.sent')} value={month.countText} />
                  <Fact label={tn('repair.messages.number')} value={month.numberText} />
                </FactGrid>
              </div>
            )}
          </Section>
        </Card>
      ) : null}
      <Card>
        <Section
          title={tn(offered ? 'repair.messages.what' : 'repair.messages.whatWould')}
          testId={`${testId}.what`}
        >
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 @lg:grid-cols-2">
            {sentRows(reminders).map((row) => (
              <Fact key={row.key} label={row.label} value={row.when} />
            ))}
          </dl>
        </Section>
      </Card>
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      {offered ? (
        <FormFooter>
          <SaveBar
            dirty={dirty}
            busy={runner.busy}
            saved={form.notice}
            onSave={() => form.save()}
            onDiscard={form.discard}
            saveLabel={tn('repair.messages.save')}
            testId={testId}
          />
        </FormFooter>
      ) : null}
    </div>
  );
}

// ── Keahlian teknisi ─────────────────────────────────────────────────────────────────────────────

export function SkillsSettings({ onDirtyChange }: RepairSettingsProps): React.JSX.Element {
  const form = useSkillsForm();
  const { runner, changed } = form;
  useReportDirty(changed, onDirtyChange);
  const testId = 'repair.desk.skills';
  return (
    <SettingsPanel
      title={tn('repair.skills.title')}
      lead={tn('repair.skills.help')}
      testId={testId}
    >
      <QueryPanel query={form.query} onRetry={form.retry}>
        {() => (
          <div className="flex flex-1 flex-col gap-4">
            {form.rows.length === 0 || form.repairTypes.length === 0 ? (
              <Card>
                <p className="text-body text-text-muted" data-testid={`${testId}.none`}>
                  {tn(
                    form.rows.length === 0
                      ? 'repair.skills.noTechnicians'
                      : 'repair.skills.noTypes',
                  )}
                </p>
              </Card>
            ) : (
              <Card>
                <ul className="divide-y divide-border">
                  {form.rows.map((row) => (
                    <li
                      key={row.id}
                      className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0"
                      data-testid={`${testId}.row.${row.id}`}
                    >
                      <h3 className="text-body font-semibold text-text">{row.name}</h3>
                      <Switch
                        label={tn('repair.skills.all')}
                        checked={row.repairTypes === null}
                        onChange={(on) => form.setTakesAll(row, on)}
                        testId={`${testId}.row.${row.id}.all`}
                      />
                      {row.repairTypes === null ? null : (
                        <ChipGrid
                          label={`${tn('repair.skills.types')}: ${row.name}`}
                          options={form.repairTypes.map((type) => ({
                            value: type.id,
                            label: type.label,
                          }))}
                          isSelected={(type) => form.takes(row, type)}
                          onToggle={(type) => form.toggle(row, type)}
                          testIdOf={(type) => `${testId}.row.${row.id}.type.${type}`}
                        />
                      )}
                      {form.empty?.id === row.id ? (
                        <p className="text-small text-danger" role="alert">
                          {tn('repair.skills.pickOne', { name: row.name })}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
            <FormFooter>
              <SaveBar
                dirty={changed && form.empty === null}
                busy={runner.busy}
                saved={form.notice}
                onSave={form.save}
                onDiscard={form.discard}
                saveLabel={tn('repair.skills.save')}
                testId={testId}
              />
            </FormFooter>
          </div>
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

// ── Tampilan nota dan struk ─────────────────────────────────────────────────────────────────────

export function SlipSettings({ onDirtyChange }: RepairSettingsProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const settings = usePrintSettings(reload);
  return (
    <SettingsPanel title={tn('repair.printSettings.title')} testId="repair.desk.slip">
      <QueryPanel query={settings} onRetry={() => setReload((n) => n + 1)}>
        {(saved) => <SlipForm saved={saved} onDirtyChange={onDirtyChange} />}
      </QueryPanel>
    </SettingsPanel>
  );
}

function SlipForm({
  saved,
  onDirtyChange,
}: {
  readonly saved: PrintSettings;
  readonly onDirtyChange: RepairSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const settings = usePrintSettingsForm(saved);
  const { runner, form, edit, dirty } = settings;
  useReportDirty(dirty, onDirtyChange);
  const storeName = usePrintStoreName();
  const testId = 'repair.desk.slip';
  const fields = useRef<HTMLDivElement>(null);
  const save = (): void => {
    settings.save();
    // Refused: the first field to fix may be out of sight, so the cursor goes there.
    requestAnimationFrame(() =>
      fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  };

  return (
    <div ref={fields} className="flex flex-1 flex-col gap-6">
      <Card>
        <Section title={tn('repair.printSettings.header')} testId={`${testId}.header`}>
          {!settings.canPickLogo && form.logo === null ? null : (
            <div className="flex flex-col gap-3">
              <LogoRow
                logo={form.logo}
                canPick={settings.canPickLogo}
                disabled={runner.busy}
                onPick={settings.pickLogo}
                onRemove={() => edit({ logo: null, logoOnDotMatrix: false })}
                testId={`${testId}.logo`}
              />
              {form.logo === null ? null : (
                <Switch
                  label={tn('repair.printSettings.logoOnDotMatrix')}
                  caption={tn('repair.printSettings.logoOnDotMatrixHint')}
                  checked={form.logoOnDotMatrix}
                  onChange={(logoOnDotMatrix) => edit({ logoOnDotMatrix })}
                  className="max-w-xl"
                  testId={`${testId}.logoOnDotMatrix`}
                />
              )}
            </div>
          )}
          <div className="grid max-w-xl gap-4">
            <TextField
              label={tn('repair.printSettings.name')}
              hint={
                storeName === ''
                  ? undefined
                  : tn('repair.printSettings.nameHint', { name: storeName })
              }
              value={form.name}
              onChange={(event) => edit({ name: event.target.value })}
              maxLength={100}
              spellCheck={false}
              data-testid={`${testId}.name`}
            />
            <TextArea
              label={tn('repair.printSettings.address')}
              value={form.address}
              onChange={(event) => edit({ address: event.target.value })}
              maxLength={300}
              rows={2}
              data-testid={`${testId}.address`}
            />
            <TextField
              label={tn('repair.printSettings.phone')}
              value={form.phone}
              onChange={(event) => edit({ phone: event.target.value })}
              error={settings.phoneError}
              maxLength={100}
              inputMode="tel"
              data-testid={`${testId}.phone`}
            />
          </div>
        </Section>
      </Card>
      <Card>
        <Section
          title={tn('repair.printSettings.terms')}
          note={tn('repair.printSettings.termsHint')}
          testId={`${testId}.terms`}
        >
          <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
            <TextArea
              label={tn('repair.printSettings.intakeTerms')}
              hint={settings.daysHint}
              value={form.intakeTerms}
              onChange={(event) => edit({ intakeTerms: event.target.value })}
              maxLength={2000}
              rows={7}
              data-testid={`${testId}.intakeTerms`}
            />
            <TextArea
              label={tn('repair.printSettings.handoverTerms')}
              value={form.handoverTerms}
              onChange={(event) => edit({ handoverTerms: event.target.value })}
              maxLength={2000}
              rows={7}
              data-testid={`${testId}.handoverTerms`}
            />
          </div>
        </Section>
      </Card>
      <Card>
        <Section title={tn('repair.printSettings.receipt')} testId={`${testId}.receipt`}>
          <TextArea
            className="max-w-xl"
            label={tn('repair.printSettings.receiptNote')}
            hint={tn('repair.printSettings.receiptNoteHint')}
            value={form.receiptNote}
            onChange={(event) => edit({ receiptNote: event.target.value })}
            maxLength={MAX_RECEIPT_NOTE}
            rows={3}
            data-testid={`${testId}.receiptNote`}
          />
        </Section>
      </Card>
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={dirty}
          busy={runner.busy}
          saved={settings.notice}
          onSave={save}
          onDiscard={settings.discard}
          saveLabel={tn('repair.printSettings.save')}
          testId={testId}
        />
      </FormFooter>
    </div>
  );
}

function LogoRow({
  logo,
  canPick,
  disabled,
  onPick,
  onRemove,
  testId,
}: {
  readonly logo: PrintSettingsForm['logo'];
  readonly canPick: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
  readonly onRemove: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const thumbnail = useRepairThumbnail(
    logo === null ? null : { kind: 'signed', ...logo, mime: logo.mime as MediaRefMime },
  );
  return (
    <div className="flex flex-wrap items-center gap-4" data-testid={testId}>
      <div className="flex h-[72px] w-[120px] shrink-0 items-center justify-center rounded-sm bg-surface-alt p-2">
        {thumbnail.kind === 'ready' && logo !== null ? (
          <img
            src={thumbnail.uri}
            alt={tn('repair.printSettings.logoTitle')}
            className="size-full object-contain"
            data-testid={`${testId}.image`}
          />
        ) : (
          <span className="text-small text-text-muted">{tn('repair.printSettings.logo')}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {canPick ? (
          <Button
            label={tn(
              logo === null ? 'repair.printSettings.pickLogo' : 'repair.printSettings.changeLogo',
            )}
            icon={logo === null ? ImagePlus : undefined}
            onClick={onPick}
            disabled={disabled}
            data-testid={`${testId}.pick`}
          />
        ) : null}
        {logo === null ? null : (
          <Button
            label={tn('repair.printSettings.removeLogo')}
            variant="dangerText"
            onClick={onRemove}
            disabled={disabled}
            data-testid={`${testId}.remove`}
          />
        )}
      </div>
    </div>
  );
}

/** Asks before Settings drops a page's unsaved changes. */
export function DiscardChangesDialog({
  open,
  onDiscard,
  onKeep,
}: {
  readonly open: boolean;
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
}): React.JSX.Element {
  return (
    <ConfirmDialog
      open={open}
      title={tn('repair.options.discardTitle')}
      message={tn('repair.options.discardMessage')}
      confirmLabel={tn('repair.options.discard')}
      cancelLabel={tn('repair.options.keepEditing')}
      closeLabel={t('core.action.close')}
      destructive
      onConfirm={onDiscard}
      onCancel={onKeep}
      testId="desktop.settings.discard"
    />
  );
}
