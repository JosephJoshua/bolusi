// "Catat" on a line of the bank's file, on the counter PC: the phone's step (money/screens/BankLine)
// as a dialog over the result.
import { Segmented } from '@bolusi/ui-web';

import { useBankLineForm } from '../bank-line-form.js';
import { OTHER_CATEGORY } from '../constants.js';
import { tm } from '../i18n.js';
import type { PaymentAccountRow } from '../queries.js';
import type { StatementLine } from '../statement.js';

import { CostMonthsField } from './CostMonthsField.js';
import { ReasonField } from './KasDialogs.js';
import { MoneyDialog } from './parts.js';

export function BankLineDialog({
  line,
  account,
  now,
  onClose,
  onDone,
}: {
  readonly line: StatementLine;
  readonly account: PaymentAccountRow;
  readonly now: () => number;
  readonly onClose: () => void;
  readonly onDone: (words: string) => void;
}): React.JSX.Element {
  const form = useBankLineForm(line, account, now, onDone);
  const { categories, category } = form;
  const testId = 'money.desk.statement.line';
  return (
    <MoneyDialog
      title={tm('money.statement.line.title')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.move.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing}
      size="md"
      testId={testId}
    >
      <div>
        <p
          className="tabular text-heading font-semibold text-text"
          data-testid={`${testId}.amount`}
        >
          {form.amount}
        </p>
        {form.facts.map((fact) => (
          <p key={fact} className="break-words text-small text-text-muted">
            {fact}
          </p>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-small font-semibold text-text">
          {tm('money.statement.line.kind')}
        </span>
        <Segmented
          label={tm('money.statement.line.kind')}
          options={form.kinds}
          value={form.kind}
          onChange={form.setKind}
          testId={`${testId}.kind`}
        />
      </div>
      {categories.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.move.category')}</span>
          <Segmented
            label={tm('money.move.category')}
            options={categories.map(({ id, name }) => ({
              value: id ?? OTHER_CATEGORY,
              label: name,
            }))}
            value={category === undefined ? null : (category ?? OTHER_CATEGORY)}
            onChange={(id) => form.setCategory(id === OTHER_CATEGORY ? null : id)}
            testId={`${testId}.category`}
          />
        </div>
      )}
      <CostMonthsField months={form.months} testId={testId} />
      <ReasonField
        label={form.reasonLabel}
        value={form.reason}
        onChange={form.setReason}
        testId={`${testId}.reason`}
      />
      <div className="text-small text-text-muted">
        <p>{tm('money.statement.line.elsewhere')}</p>
        <ul className="list-disc pl-5">
          {form.elsewhere.map((where) => (
            <li key={where}>{where}</li>
          ))}
        </ul>
      </div>
    </MoneyDialog>
  );
}
