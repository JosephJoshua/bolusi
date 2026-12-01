// A price under the owner's margin, open beside Perlu dicek's table on the counter PC: the repair
// and its phones, the part watched (with naming another when the learned one is wrong:
// `PricePartDialog`), then the price now, the part's cost and the margin left. Its answers sit in
// the footer as on the phone's sheet: take the price that keeps the margin, or keep the price.
import { formatMoney, t } from '@bolusi/i18n';
import { Button, Dialog, Fact, FactGrid, SearchField } from '@bolusi/ui-web';
import { Check, X } from 'lucide-react';
import { useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { ti } from '../../inventory/i18n.js';
import { stockText } from '../../inventory/labels.js';
import { tn } from '../i18n.js';
import {
  marginFacts,
  partSource,
  usePricePartPicker,
  type MarginAnswers,
  type MarginFlag,
} from '../price-margins.js';

const TEST_ID = 'repair.desk.attention.margin';

/** "Harga beli Rp 450.000", or that none was bought yet. */
function costNote(cost: number | null): string {
  return cost === null
    ? tn('repair.prices.margin.noCost')
    : tn('repair.prices.margin.cost', { amount: formatMoney(cost) });
}

export function MarginPane({
  flag,
  answers,
  now,
  onChanged,
  onClose,
}: {
  readonly flag: MarginFlag;
  readonly answers: MarginAnswers;
  readonly now: () => number;
  /** The row's part was named (or put back): read Perlu dicek again. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [picking, setPicking] = useState(false);
  return (
    <section
      aria-label={flag.title}
      data-testid={TEST_ID}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <header className="flex items-start gap-2 border-b border-border px-6 pb-4 pt-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-bold text-text">{flag.title}</h2>
          <p className="mt-1 break-words text-body text-text-muted">{flag.phones}</p>
        </div>
        <Button
          label={t('core.action.close')}
          icon={X}
          variant="text"
          onClick={onClose}
          data-testid={`${TEST_ID}.close`}
        />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        <ActionError errorCode={answers.runner.errorCode} onDismiss={answers.runner.clearError} />
        {/* The part watched, where it comes from, and the way to name another beside it. */}
        <div className="flex flex-col items-start gap-1">
          <p className="break-words text-body font-semibold text-text">{flag.row.partName}</p>
          <p className="text-small text-text-muted">{partSource(flag.row.uses)}</p>
          <span className="-mx-2">
            <Button
              label={tn('repair.prices.margin.change')}
              variant="text"
              disabled={answers.runner.busy}
              onClick={() => setPicking(true)}
              data-testid={`${TEST_ID}.change`}
            />
          </span>
        </div>
        <FactGrid>
          {marginFacts(flag.row).map((fact, n) => (
            <Fact
              key={fact.label}
              label={fact.label}
              value={fact.value}
              testId={`${TEST_ID}.fact.${String(n)}`}
            />
          ))}
        </FactGrid>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-3">
        <Button
          label={tn('repair.prices.margin.keep')}
          disabled={answers.runner.busy}
          onClick={() => answers.keep(flag.row)}
          data-testid={`${TEST_ID}.keep`}
        />
        <Button
          label={tn('repair.prices.margin.use', { amount: formatMoney(flag.row.suggested) })}
          variant="primary"
          disabled={answers.runner.busy}
          onClick={() => answers.apply(flag.row)}
          data-testid={`${TEST_ID}.use`}
        />
      </footer>
      {!picking ? null : (
        <PricePartDialog
          flag={flag}
          now={now}
          onChanged={onChanged}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}

/**
 * Name the part a row's margin watches: the part in use now, then the parts that fit the row's
 * phones, or those the search finds, each with what it costs this store. A click names it.
 */
export function PricePartDialog({
  flag,
  now,
  onChanged,
  onClose,
}: {
  readonly flag: MarginFlag;
  readonly now: () => number;
  readonly onChanged: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const picker = usePricePartPicker(flag.row.id, now, onChanged);
  const current = picker.current.status === 'ready' ? picker.current.data : null;
  const testId = `${TEST_ID}.part`;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.prices.margin.pickTitle')}
      description={`${flag.title} · ${flag.phones}`}
      closeLabel={t('core.action.close')}
      banner={
        <ActionError errorCode={picker.runner.errorCode} onDismiss={picker.runner.clearError} />
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        {current === null ? null : (
          <div
            className="flex items-start gap-3 rounded-sm border border-border px-3 py-2"
            data-testid={`${testId}.current`}
          >
            <div className="min-w-0 flex-1">
              <p className="text-small text-text-muted">{tn('repair.prices.margin.current')}</p>
              <p className="break-words text-body font-semibold text-text">{current.partName}</p>
              <p className="text-small text-text-muted">
                {`${costNote(current.cost)} · ${partSource(current.uses)}`}
              </p>
            </div>
            {current.uses !== null ? null : (
              <Button
                label={tn('repair.prices.margin.learn')}
                variant="text"
                disabled={picker.runner.busy}
                onClick={() => picker.choose(null, onClose)}
                data-testid={`${testId}.learn`}
              />
            )}
          </div>
        )}
        <SearchField
          value={picker.text}
          onChange={picker.setText}
          placeholder={tn('repair.prices.margin.searchHint')}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          testId={`${testId}.search`}
        />
        <QueryPanel query={picker.choices} onRetry={picker.retry}>
          {(rows) =>
            rows.length === 0 ? (
              <p
                className="py-4 text-center text-body text-text-muted"
                data-testid={`${testId}.none`}
              >
                {tn('repair.prices.margin.none')}
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {picker.text.trim() !== '' ? null : (
                  <p className="text-small font-semibold text-text-muted">
                    {tn('repair.prices.margin.fits')}
                  </p>
                )}
                <ul className="max-h-80 overflow-y-auto rounded-sm border border-border">
                  {rows.map((row) => {
                    const inUse = current?.itemId === row.id;
                    return (
                      <li key={row.id}>
                        <button
                          type="button"
                          disabled={picker.runner.busy}
                          aria-pressed={inUse}
                          onClick={() => picker.choose({ id: row.id, name: row.name }, onClose)}
                          className="flex w-full cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none disabled:cursor-default"
                          data-testid={`${testId}.choice.${row.id}`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-body font-semibold text-text">
                              {row.name}
                            </span>
                            <span className="tabular block text-small text-text-muted">
                              {ti('inventory.pick.stock', { count: stockText(row.onHand) })}
                            </span>
                          </span>
                          <span className="tabular shrink-0 text-small text-text-muted">
                            {costNote(row.cost)}
                          </span>
                          {inUse ? (
                            <Check size={16} aria-hidden className="shrink-0 text-primary" />
                          ) : (
                            <span aria-hidden className="w-4 shrink-0" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )
          }
        </QueryPanel>
      </div>
    </Dialog>
  );
}
