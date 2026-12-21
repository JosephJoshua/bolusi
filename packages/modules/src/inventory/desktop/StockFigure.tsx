// A stock count drawn the same everywhere on PC: below zero is a mistake to look into, so it
// carries a warning mark and red, not the colour alone; zero is muted.
import { TriangleAlert } from 'lucide-react';

import { stockText } from '../labels.js';

export function StockFigure({
  onHand,
  className = 'text-body',
  testId,
}: {
  readonly onHand: number;
  readonly className?: string;
  readonly testId?: string;
}): React.JSX.Element {
  const tone =
    onHand < 0 ? 'font-semibold text-danger' : onHand === 0 ? 'text-text-muted' : 'text-text';
  return (
    <span className={`tabular whitespace-nowrap ${className} ${tone}`} data-testid={testId}>
      {onHand < 0 ? (
        <TriangleAlert size={14} aria-hidden className="mr-1 inline align-[-2px]" />
      ) : null}
      {stockText(onHand)}
    </span>
  );
}
