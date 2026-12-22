/** Prices Tanya AI filled in, checked old beside new and saved inside the chat (PC). */
import { Button } from '@bolusi/ui-web';
import { ArrowRight, Check } from 'lucide-react';

import { usePriceChangeCard, type PriceChangeCardProps } from '../price-change.js';
import { DraftCard } from './draft-card.js';

export function PriceChangeCard({
  testId,
  ...props
}: PriceChangeCardProps & { readonly testId: string }): React.JSX.Element | null {
  const card = usePriceChangeCard(props);
  const { state, runner, save } = props;
  if (state.kind === 'reading') return null;
  return (
    <DraftCard
      title={card.title}
      headline={card.headline}
      lines={[]}
      place={card.place}
      warning={card.warning}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      primary={
        state.kind === 'open'
          ? { label: card.saveLabel, onPress: save, icon: Check, busy: runner.busy }
          : undefined
      }
      // Under the new prices, where the eye ends.
      actionsAtEnd
      outcome={card.outcome}
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        {card.note === null ? null : <p className="text-body text-text">{card.note}</p>}
        <ul className="flex flex-col divide-y divide-border border-t border-border">
          {card.rows.map((row) => (
            <li key={row.key} className="relative flex items-center justify-between gap-4 py-2">
              <div className="flex min-w-0 flex-col">
                {row.title === null ? null : (
                  <span className="text-body font-semibold text-text">{row.title}</span>
                )}
                {row.detail === null ? null : (
                  <span className="text-small text-text-muted">{row.detail}</span>
                )}
              </div>
              <span className="sr-only">{row.said}</span>
              <span
                aria-hidden
                className="ms-auto flex shrink-0 items-center gap-2 text-body tabular-nums"
              >
                {row.before === null ? null : (
                  <>
                    <span className="text-text-muted">{row.before}</span>
                    <ArrowRight size={14} className="text-text-muted" />
                  </>
                )}
                <span className="font-semibold text-text">{row.after}</span>
              </span>
            </li>
          ))}
        </ul>
        {card.showAll === null ? null : (
          <div className="flex flex-col border-t border-border pt-1">
            <Button
              variant="text"
              label={card.showAll.label}
              onClick={card.showAll.onPress}
              data-testid={`${testId}.all`}
            />
          </div>
        )}
      </div>
    </DraftCard>
  );
}
