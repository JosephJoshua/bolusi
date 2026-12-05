// Every price on the list with the part its margin check watches, on the counter PC: the repair and
// its phones, its price, the part with where it comes from, and what the part costs now. A row opens the same part
// picker as Perlu dicek, so a part learned wrong is put right before any margin falls.
import { formatMoney, t } from '@bolusi/i18n';
import { Dialog, SearchField } from '@bolusi/ui-web';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { tn } from '../i18n.js';
import { partSource, usePricePartList, type PricePartTarget } from '../price-margins.js';
import { PricePartDialog } from './MarginPane.js';

// The repair and its phones, its price, the part with where it comes from, and what the part costs.
const GRID = 'grid grid-cols-[minmax(0,1.2fr)_7rem_minmax(0,1fr)_7rem] gap-4 px-3';

export function PricePartsDialog({
  now,
  onClose,
  testId,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const list = usePricePartList(now);
  const [picking, setPicking] = useState<PricePartTarget | null>(null);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.prices.margin.parts')}
      description={tn('repair.prices.margin.partsHint')}
      closeLabel={t('core.action.close')}
      size="lg"
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <SearchField
          value={list.text}
          onChange={list.setText}
          placeholder={tn('repair.prices.margin.partsSearch')}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          testId={`${testId}.search`}
        />
        <QueryPanel query={list.query} onRetry={list.reload}>
          {() =>
            list.shown.length === 0 ? (
              <p className="py-4 text-center text-body text-text-muted">
                {tn('repair.prices.margin.partsNone')}
              </p>
            ) : (
              <div className="max-h-[52vh] overflow-y-auto rounded-sm border border-border">
                <div
                  className={`${GRID} sticky top-0 border-b border-border bg-surface-alt py-1.5 text-small font-semibold text-text-muted`}
                  aria-hidden
                >
                  <span>{tn('repair.prices.margin.colRepair')}</span>
                  <span className="text-right">{tn('repair.prices.margin.colPrice')}</span>
                  <span>{tn('repair.prices.margin.colPart')}</span>
                  <span className="text-right">{tn('repair.prices.margin.fact.cost')}</span>
                </div>
                <ul>
                  {list.shown.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setPicking(row)}
                        className={`${GRID} w-full cursor-pointer items-start border-b border-border py-2 text-left last:border-b-0 hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none`}
                        data-testid={`${testId}.row.${row.id}`}
                      >
                        <span className="min-w-0">
                          <span className="block break-words text-body font-semibold text-text">
                            {row.title}
                          </span>
                          <span className="block break-words text-small text-text-muted">
                            {row.phones}
                          </span>
                        </span>
                        <span className="tabular whitespace-nowrap text-right text-body text-text">
                          {formatMoney(row.price)}
                        </span>
                        {row.part === null ? (
                          // No part yet: its words take the cost's column too.
                          <span className="col-span-2 text-body text-text-muted">
                            {tn('repair.prices.margin.noPart')}
                          </span>
                        ) : (
                          <>
                            <span className="min-w-0">
                              <span className="block break-words text-body text-text">
                                {row.part.partName}
                              </span>
                              <span className="block text-small text-text-muted">
                                {partSource(row.part.uses)}
                              </span>
                            </span>
                            <span className="tabular whitespace-nowrap text-right text-body font-semibold text-text">
                              {row.part.cost === null ? '' : formatMoney(row.part.cost)}
                            </span>
                          </>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          }
        </QueryPanel>
      </div>
      {picking === null ? null : (
        <PricePartDialog
          price={picking}
          now={now}
          onChanged={list.reload}
          onClose={() => setPicking(null)}
          testIdBase={testId}
        />
      )}
    </Dialog>
  );
}
