// "Jam buka toko" on the PC, a page of its Settings (owner decision 2026-12-24): the weekdays the
// store is closed, its hours on the others, and the dates it is closed.
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Card,
  ChipGrid,
  ConfirmDialog,
  Section,
  Segmented,
  SettingsPanel,
  TextField,
} from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import {
  ActionError,
  QueryPanel,
  TaskDialog,
  type DiscardCopy,
} from '../../screen-kit/desktop/index.js';
import { tn } from '../i18n.js';
import { useStoreHoursRecord } from '../runtime.js';
import {
  HOURS_MODES,
  MAX_CLOSED_NOTE,
  STORE_WEEKDAYS,
  closedDaysText,
  closedDayText,
  comingClosures,
  savedHoursText,
  storeWeekdayText,
  useBookingsWhenClosed,
  useClosureForm,
  useClosureRemove,
  useStoreHoursForm,
  type HoursErrors,
  type HoursMode,
  type HoursText,
  type Weekday,
} from '../store-hours-form.js';
import { currentHours, type StoreClosure, type StoreHoursRecord } from '../store-hours.js';
import { FormFooter, SaveBar, useReportDirty, type RepairSettingsProps } from './Settings.js';

const testId = 'repair.desk.storeHours';

export function StoreHoursSettings({ onDirtyChange }: RepairSettingsProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const saved = useStoreHoursRecord(reload);
  return (
    <SettingsPanel
      title={tn('repair.storeHours.title')}
      lead={tn('repair.storeHours.closedHint')}
      testId={testId}
    >
      <QueryPanel query={saved} onRetry={() => setReload((n) => n + 1)}>
        {(record) => <HoursForm record={record} onDirtyChange={onDirtyChange} />}
      </QueryPanel>
    </SettingsPanel>
  );
}

const MODE_LABEL = {
  same: 'repair.storeHours.same',
  perDay: 'repair.storeHours.perDay',
} as const satisfies Record<HoursMode, string>;

function HoursForm({
  record,
  onDirtyChange,
}: RepairSettingsProps & { readonly record: StoreHoursRecord }): React.JSX.Element {
  const now = Date.now;
  const hours = useMemo(() => currentHours(record), [record]);
  const form = useStoreHoursForm(hours.week, () => savedHoursText(booked));
  useReportDirty(form.dirty, onDirtyChange);
  const { note, say } = useDoneNote();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StoreClosure | null>(null);
  const removal = useClosureRemove(now, say);
  // Of the week as filled in, so the customers it would turn away are seen before it is saved.
  const booked = useBookingsWhenClosed({ week: form.week, closures: hours.closures }, now);
  const closures = comingClosures(record.closures, now());
  return (
    <div className="flex flex-1 flex-col gap-6">
      <Card>
        <Section title={tn('repair.storeHours.closedOn')}>
          <ChipGrid<Weekday>
            options={STORE_WEEKDAYS.map((day) => ({ value: day, label: storeWeekdayText(day) }))}
            isSelected={form.isClosed}
            onToggle={form.toggleClosed}
            label={tn('repair.storeHours.closedOn')}
            testId={`${testId}.closed`}
            testIdOf={(day) => `${testId}.closed.${day}`}
          />
        </Section>
      </Card>
      <Card>
        <Section title={tn('repair.storeHours.hours')}>
          <div className="flex flex-col items-start gap-4">
            <Segmented<HoursMode>
              label={tn('repair.storeHours.hours')}
              options={HOURS_MODES.map((mode) => ({ value: mode, label: tn(MODE_LABEL[mode]) }))}
              value={form.mode}
              onChange={form.setMode}
              testId={`${testId}.mode`}
            />
            {form.mode === 'same' ? (
              <HoursFields
                text={form.shared}
                errors={form.sharedErrors}
                onChange={form.setShared}
                testId={`${testId}.all`}
              />
            ) : (
              <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-8 gap-y-4">
                {form.days.map(({ day, text, errors, set }) => (
                  <div key={day} role="group" aria-label={storeWeekdayText(day)}>
                    <p className="mb-1 text-body font-semibold text-text">
                      {storeWeekdayText(day)}
                    </p>
                    <HoursFields
                      text={text}
                      errors={errors}
                      onChange={set}
                      testId={`${testId}.${day}`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      </Card>
      {booked === 0 ? null : (
        <div data-testid={`${testId}.booked`}>
          <Banner tone="warning" message={tn('repair.storeHours.booked', { count: booked })} />
        </div>
      )}
      <Card>
        <Section
          title={tn('repair.storeHours.closures')}
          action={
            <Button
              label={tn('repair.storeHours.addTitle')}
              icon={Plus}
              variant="secondary"
              onClick={() => setAdding(true)}
              data-testid={`${testId}.add`}
            />
          }
        >
          {closures.length === 0 ? (
            <p className="text-body text-text-muted" data-testid={`${testId}.none`}>
              {tn('repair.storeHours.noClosures')}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {closures.map((closure) => (
                <li
                  key={closure.id}
                  className="flex items-center gap-3 py-2"
                  data-testid={`${testId}.closure.${closure.fromDay}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="break-words text-body font-semibold text-text">
                      {closedDaysText(closure, now())}
                    </span>
                    {closure.note === null ? null : (
                      <span className="break-words text-small text-text-muted">{closure.note}</span>
                    )}
                  </span>
                  <Button
                    label={tn('repair.storeHours.remove')}
                    variant="dangerText"
                    aria-label={tn('repair.storeHours.removeTitle', {
                      days: closedDaysText(closure, now()),
                    })}
                    onClick={() => setRemoving(closure)}
                    data-testid={`${testId}.remove.${closure.fromDay}`}
                  />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </Card>
      <ActionError
        errorCode={form.runner.errorCode ?? removal.runner.errorCode}
        onDismiss={() => {
          form.runner.clearError();
          removal.runner.clearError();
        }}
      />
      <FormFooter>
        <SaveBar
          dirty={form.dirty}
          busy={form.runner.busy}
          saved={form.notice ?? note}
          problem={form.problem}
          onSave={() => form.save()}
          onDiscard={form.discard}
          saveLabel={tn('repair.storeHours.save')}
          testId={testId}
        />
      </FormFooter>
      {adding ? (
        <ClosureDialog
          now={now}
          onClose={() => setAdding(false)}
          onDone={(notice) => {
            setAdding(false);
            say(notice);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title={
          removing === null
            ? ''
            : tn('repair.storeHours.removeTitle', { days: closedDaysText(removing, now()) })
        }
        message={tn('repair.storeHours.removeMessage')}
        confirmLabel={tn('repair.storeHours.remove')}
        cancelLabel={tn('repair.storeHours.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) removal.remove(removing);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${testId}.removing`}
      />
    </div>
  );
}

/** "Buka" and "Tutup", side by side. */
function HoursFields({
  text,
  errors,
  onChange,
  testId: id,
}: {
  readonly text: HoursText;
  readonly errors: HoursErrors;
  readonly onChange: (typed: Partial<HoursText>) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex w-60 gap-3">
      <TextField
        label={tn('repair.storeHours.open')}
        value={text.open}
        onChange={(event) => onChange({ open: event.target.value })}
        inputMode="numeric"
        maxLength={5}
        autoComplete="off"
        error={errors.open}
        className="flex-1"
        data-testid={`${id}.open`}
      />
      <TextField
        label={tn('repair.storeHours.close')}
        value={text.close}
        onChange={(event) => onChange({ close: event.target.value })}
        inputMode="numeric"
        maxLength={5}
        autoComplete="off"
        error={errors.close}
        className="flex-1"
        data-testid={`${id}.close`}
      />
    </div>
  );
}

const discardCopy = (): DiscardCopy => ({
  title: tn('repair.options.discardTitle'),
  message: tn('repair.options.discardMessage'),
  confirm: tn('repair.options.discard'),
  keep: tn('repair.options.keepEditing'),
});

/** "Tambah tanggal tutup": from which day to which, and why. */
function ClosureDialog({
  now,
  onClose,
  onDone,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
}): React.JSX.Element {
  const form = useClosureForm(now, onDone);
  const id = `${testId}.closure`;
  return (
    <TaskDialog
      title={tn('repair.storeHours.addTitle')}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tn('repair.storeHours.addSave')}
      onSubmit={form.submit}
      submitDisabled={form.problem !== null}
      hint={form.problem}
      testId={id}
    >
      <div className="flex w-72 flex-col gap-3">
        <DayField
          label={tn('repair.storeHours.from')}
          value={form.from}
          onChange={form.setFrom}
          now={form.openedAt}
          say={(at) => closedDayText(at, form.openedAt)}
          min={form.firstFrom}
          max={form.lastFrom}
          testId={`${id}.from`}
        />
        {form.from === null ? null : (
          <DayField
            label={tn('repair.storeHours.to')}
            value={form.to}
            onChange={form.setTo}
            now={form.openedAt}
            say={(at) => closedDayText(at, form.openedAt)}
            min={form.from}
            max={form.lastTo}
            testId={`${id}.to`}
          />
        )}
      </div>
      {form.affected === 0 ? null : (
        <div data-testid={`${id}.affected`}>
          <Banner
            tone="warning"
            message={tn('repair.storeHours.affected', { count: form.affected })}
          />
        </div>
      )}
      <TextField
        label={tn('repair.storeHours.note')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        placeholder={tn('repair.storeHours.notePlaceholder')}
        maxLength={MAX_CLOSED_NOTE}
        autoComplete="off"
        data-testid={`${id}.note`}
      />
    </TaskDialog>
  );
}
