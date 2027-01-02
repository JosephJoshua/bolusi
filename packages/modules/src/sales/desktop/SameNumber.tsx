// Another customer has the number just typed, with the way to join the two where there is one.
import { Button } from '@bolusi/ui-web';

import { tsales } from '../i18n.js';

export function SameNumber({
  name,
  action,
  onAct,
  testId,
}: {
  readonly name: string;
  /** What to do about it, when the dialog's own buttons do not offer it. */
  readonly action?: string | undefined;
  readonly onAct?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-sm bg-warning-bg px-3 py-2">
      <p className="min-w-0 text-small font-semibold text-warning" data-testid={testId}>
        {tsales('sales.customers.sameNumber', { name })}
      </p>
      {action === undefined || onAct === undefined ? null : (
        <Button
          label={action}
          size="sm"
          className="ml-auto"
          onClick={onAct}
          data-testid={`${testId}.act`}
        />
      )}
    </div>
  );
}
