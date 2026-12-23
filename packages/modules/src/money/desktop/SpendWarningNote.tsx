// What spending this would do to the money expected (spend-check.ts), under what is spent.
import { TriangleAlert } from 'lucide-react';

import type { SpendWarning } from '../spend-check.js';

export function SpendWarningNote({
  warning,
  testId,
}: {
  readonly warning: SpendWarning;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div role="status" className="flex gap-2 text-small" data-testid={testId}>
      <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="tabular font-semibold text-warning">{warning.lead}</p>
        {warning.details.map((line) => (
          <p key={line} className="tabular text-text-muted">
            {line}
          </p>
        ))}
        {warning.most === null ? null : (
          <p className="tabular font-semibold text-text">{warning.most}</p>
        )}
      </div>
    </div>
  );
}
