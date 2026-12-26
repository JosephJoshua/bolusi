// "Untuk berapa lama?" on the counter PC: the months a store cost pays for (cost-months-form.tsx).
import { Segmented } from '@bolusi/ui-web';

import type { CostMonthsChoice } from '../cost-months-form.js';
import { tm } from '../i18n.js';

export function CostMonthsField({
  months,
  testId,
}: {
  /** Null where there is nothing to pick or read. */
  readonly months: CostMonthsChoice | null;
  readonly testId: string;
}): React.JSX.Element | null {
  if (months === null) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-small font-semibold text-text">{tm('money.costMonths.label')}</span>
      {months.lengths.length === 0 ? null : (
        <Segmented
          label={tm('money.costMonths.label')}
          options={months.lengths}
          value={months.length}
          onChange={months.setLength}
          testId={`${testId}.months`}
        />
      )}
      {months.starts.length === 0 ? null : (
        <div className="mt-2 flex flex-col gap-2">
          <span className="text-small font-semibold text-text">{tm('money.costMonths.start')}</span>
          <Segmented
            label={tm('money.costMonths.start')}
            options={months.starts}
            value={months.start}
            onChange={months.setStart}
            testId={`${testId}.monthsFrom`}
          />
        </div>
      )}
      {months.note === null ? null : (
        <span className="tabular text-small text-text-muted" data-testid={`${testId}.monthsNote`}>
          {months.note}
        </span>
      )}
    </div>
  );
}
