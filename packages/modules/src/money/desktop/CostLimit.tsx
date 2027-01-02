// "Biaya toko" in Batas wewenang on the PC: one field of that page, saved with the page's own bar.
import { Card } from '@bolusi/ui-web';

import { ActionError } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { MAX_AMOUNT } from '../constants.js';
import { costLimitMeaning, type CostLimitForm } from '../cost-limit.js';
import { tm } from '../i18n.js';

export function CostLimitCard({
  form,
  testId,
}: {
  readonly form: CostLimitForm;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <Card testId={testId}>
      <h3 className="text-body font-semibold text-text">{tm('money.costLimit.title')}</h3>
      <p className="pb-3 text-small text-text-muted">{tm('money.costLimit.counted')}</p>
      <ActionError errorCode={form.runner.errorCode} onDismiss={form.runner.clearError} />
      {/* The columns of the roles' cards under it. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
        <MoneyField
          label={tm('money.costLimit.label')}
          hint={costLimitMeaning(form.amount)}
          value={form.amount}
          onChange={form.setAmount}
          max={MAX_AMOUNT}
          prefix={tm('money.pay.currency')}
          error={form.error}
          disabled={form.runner.busy}
          data-testid={`${testId}.amount`}
        />
      </div>
    </Card>
  );
}
