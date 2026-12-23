// What spending this would do to the money expected (spend-check.ts), under what is spent.
import type { SpendWarning } from '../spend-check.js';

export function SpendWarningNote({
  warning,
  testId,
}: {
  readonly warning: SpendWarning;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div role="status" className="flex flex-col gap-1 text-small" data-testid={testId}>
      <p className="tabular font-semibold text-warning">{warning.lead}</p>
      {warning.details.map((line) => (
        <p key={line} className="tabular text-text-muted">
          {line}
        </p>
      ))}
    </div>
  );
}
