// Another customer has the number just typed, with the way to them: picked for the sale, or joined.
import { Button } from '@bolusi/ui-web';

import { tsales } from '../i18n.js';

export function SameNumber({
  name,
  action,
  onAct,
  testId,
}: {
  readonly name: string;
  readonly action: string;
  /** Absent for someone who may only be told. */
  readonly onAct: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="min-w-0 text-small font-semibold text-warning" data-testid={testId}>
        {tsales('sales.customers.sameNumber', { name })}
      </p>
      {onAct === undefined ? null : (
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
