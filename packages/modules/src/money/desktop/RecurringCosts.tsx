/**
 * Biaya rutin in the PC's Settings: the store's monthly costs as the phone lists them
 * (money/screens/RecurringCosts), over the same form and save (`useRecurringForm`). Each month from
 * its due day a cost waits in Perlu dicek until it is recorded.
 */
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  Segmented,
  SettingsPanel,
  TextField,
} from '@bolusi/ui-web';
import { CalendarClock, CircleOff, Plus } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { tm } from '../i18n.js';
import {
  MAX_RECURRING_NAME,
  recurringLine,
  useRecurringCosts,
  useRecurringForm,
  type RecurringCost,
} from '../recurring-forms.js';

import { AmountField, MoneyDialog } from './parts.js';

/** "Lainnya" on the category choices: a cost with no category. Never a category's id. */
const OTHER_CATEGORY = '__other';

export function RecurringCostsSettings(): React.JSX.Element {
  const costs = useRecurringCosts();
  const [editing, setEditing] = useState<{ readonly cost: RecurringCost | null } | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();
  const testId = 'money.desk.recurring';
  const open = (cost: RecurringCost | null): void => {
    setNotice(null);
    setEditing({ cost });
  };
  const rows = costs ?? [];

  return (
    <SettingsPanel title={tm('money.recurring.title')} testId={testId}>
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <div className="flex items-center justify-between gap-4">
        <p className="text-body text-text-muted">{tm('money.recurring.intro')}</p>
        <Button
          label={tm('money.recurring.add')}
          icon={Plus}
          variant={rows.length === 0 ? 'primary' : 'secondary'}
          onClick={() => open(null)}
          data-testid={`${testId}.add`}
        />
      </div>
      {costs === null ? null : rows.length === 0 ? (
        <p
          className="rounded-md border border-dashed border-border px-4 py-6 text-center text-body text-text-muted"
          data-testid={`${testId}.empty`}
        >
          {tm('money.recurring.empty')}
        </p>
      ) : (
        <ul
          aria-label={tm('money.recurring.title')}
          className="rounded-md border border-border bg-surface"
        >
          {rows.map((cost) => (
            <li
              key={cost.id}
              className="border-b border-border last:border-b-0"
              data-testid={`${testId}.row.${cost.id}`}
            >
              <button
                type="button"
                onClick={() => open(cost)}
                className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
              >
                <CalendarClock
                  aria-hidden
                  className={[
                    'size-5 shrink-0',
                    cost.active ? 'text-primary' : 'text-text-muted',
                  ].join(' ')}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={[
                      'break-words text-body font-semibold',
                      cost.active ? 'text-text' : 'text-text-muted',
                    ].join(' ')}
                  >
                    {cost.name}
                  </span>
                  <span className="tabular text-small text-text-muted">{recurringLine(cost)}</span>
                </span>
                {cost.active ? null : (
                  <Chip label={tm('money.recurring.stoppedTag')} icon={CircleOff} />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing === null ? null : (
        <RecurringDialog
          key={editing.cost?.id ?? 'new'}
          cost={editing.cost}
          onDone={(saved) => {
            setNotice(saved);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsPanel>
  );
}

function RecurringDialog({
  cost,
  onDone,
  onClose,
}: {
  readonly cost: RecurringCost | null;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useRecurringForm(cost, onDone);
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const shown = tried ? form.problem : null;
  const stop = form.stop;
  const testId = 'money.desk.recurringForm';
  return (
    <>
      <MoneyDialog
        title={form.title}
        runner={form.runner}
        dirty={form.dirty}
        onClose={onClose}
        submitLabel={tm(form.stopped ? 'money.recurring.restart' : 'money.recurring.save')}
        onSubmit={() => {
          setTried(true);
          if (form.problem === null) form.submit();
        }}
        remove={
          stop === null
            ? undefined
            : {
                label: tm('money.recurring.stop'),
                onClick: () => setConfirming(true),
                testId: `${testId}.stop`,
              }
        }
        size="md"
        testId={testId}
      >
        <TextField
          label={tm('money.recurring.name')}
          placeholder={tm('money.recurring.namePlaceholder')}
          value={form.name}
          onChange={(event) => form.setName(event.target.value)}
          maxLength={MAX_RECURRING_NAME}
          error={shown === 'money.recurring.missingName' ? tm(shown) : undefined}
          autoComplete="off"
          data-testid={`${testId}.name`}
        />
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-56 flex-1">
            <AmountField
              label={tm('money.recurring.amount')}
              digits={form.digits}
              onChange={form.setDigits}
              error={shown === 'money.recurring.missingAmount' ? tm(shown) : undefined}
              testId={`${testId}.amount`}
            />
          </div>
          <TextField
            label={tm('money.recurring.dueDay')}
            value={form.dayText}
            onChange={(event) => form.setDayText(event.target.value)}
            hint={tm('money.recurring.dueDayHint')}
            error={shown === 'money.recurring.badDay' ? tm(shown) : undefined}
            inputMode="numeric"
            maxLength={2}
            autoComplete="off"
            className="w-56"
            data-testid={`${testId}.dueDay`}
          />
        </div>
        <p className="-mt-2 text-small text-text-muted">{tm('money.recurring.amountHint')}</p>
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.recurring.every')}</span>
          <Segmented
            label={tm('money.recurring.every')}
            options={form.everyChoices}
            value={form.every}
            onChange={form.setEvery}
            testId={`${testId}.every`}
          />
        </div>
        {form.monthChoices.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">
              {tm('money.recurring.nextMonth')}
            </span>
            <Segmented
              label={tm('money.recurring.nextMonth')}
              options={form.monthChoices}
              value={form.month}
              onChange={form.pickMonth}
              testId={`${testId}.nextMonth`}
            />
            {shown === 'money.recurring.missingMonth' ? (
              <p className="text-small text-danger" data-testid={`${testId}.monthMissing`}>
                {tm(shown)}
              </p>
            ) : null}
          </div>
        )}
        {form.categories.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">
              {tm('money.recurring.category')}
            </span>
            <Segmented
              label={tm('money.recurring.category')}
              options={form.categories.map((choice) => ({
                value: choice.id ?? OTHER_CATEGORY,
                label: choice.name,
              }))}
              value={form.category === undefined ? null : (form.category ?? OTHER_CATEGORY)}
              onChange={(id) => form.setCategory(id === OTHER_CATEGORY ? null : id)}
              testId={`${testId}.category`}
            />
            {shown === 'money.move.hintCategory' ? (
              <p className="text-small text-danger" data-testid={`${testId}.categoryMissing`}>
                {tm(shown)}
              </p>
            ) : null}
          </div>
        )}
      </MoneyDialog>
      {stop === null ? null : (
        <ConfirmDialog
          open={confirming}
          title={tm('money.recurring.stopTitle', { name: cost?.name ?? '' })}
          message={tm('money.recurring.stopMessage')}
          confirmLabel={tm('money.recurring.stop')}
          cancelLabel={tm('money.recurring.stopKeep')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={() => {
            setConfirming(false);
            stop();
          }}
          onCancel={() => setConfirming(false)}
          testId={`${testId}.stopConfirm`}
        />
      )}
    </>
  );
}
