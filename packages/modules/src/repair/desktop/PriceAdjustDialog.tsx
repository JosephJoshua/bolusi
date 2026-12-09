// The PC's "Ubah harga": every price shown now (narrowed by search and repair type) set to one
// amount, or raised or lowered by rupiah or by a percentage. On the owner's sheet it changes the
// cells, saved with the sheet's Simpan; for a store owner it saves this store's prices at once.
import { formatNumber, t } from '@bolusi/i18n';
import { Button, Dialog, Segmented, TextField } from '@bolusi/ui-web';
import { useState } from 'react';

import { tn } from '../i18n.js';
import {
  MAX_PERCENT,
  adjustReady,
  type PriceAdjust,
  type PriceAdjustMode,
  type PriceAdjustUnit,
} from '../price-bulk.js';
import { MoneyField } from './parts.js';

export function PriceAdjustDialog({
  count,
  hint,
  busy = false,
  banner,
  onApply,
  onClose,
  testId,
}: {
  /** The prices shown now, which the change applies to; null when not counted here. */
  readonly count: number | null;
  /** What applying does: fills the sheet, or saves at once. */
  readonly hint: string;
  readonly busy?: boolean | undefined;
  /** Why the last apply was refused. */
  readonly banner?: React.ReactNode;
  readonly onApply: (adjust: PriceAdjust) => void;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const [mode, setMode] = useState<PriceAdjustMode>('raise');
  const [unit, setUnit] = useState<PriceAdjustUnit>('percent');
  const [value, setValue] = useState<number | null>(null);
  const percent = mode !== 'set' && unit === 'percent';
  const adjust: PriceAdjust = { mode, unit, value: value ?? 0 };
  const ready = adjustReady(adjust);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={
        count === null
          ? tn('repair.prices.adjust.action')
          : tn('repair.prices.adjust.title', { count: formatNumber(count) })
      }
      banner={banner}
      description={hint}
      closeLabel={t('core.action.close')}
      size="sm"
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} />
          <Button
            label={tn('repair.prices.adjust.apply')}
            variant="primary"
            disabled={!ready}
            busy={busy}
            onClick={() => onApply(adjust)}
            data-testid={`${testId}.apply`}
          />
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        <Segmented
          options={[
            { value: 'raise', label: tn('repair.prices.adjust.raise') },
            { value: 'lower', label: tn('repair.prices.adjust.lower') },
            { value: 'set', label: tn('repair.prices.adjust.set') },
          ]}
          value={mode}
          onChange={(next) => {
            setMode(next);
            setValue(null);
          }}
          label={tn('repair.prices.adjust.how')}
          testId={`${testId}.mode`}
        />
        {mode === 'set' ? null : (
          <Segmented
            options={[
              { value: 'percent', label: tn('repair.prices.adjust.byPercent') },
              { value: 'rupiah', label: tn('repair.prices.adjust.byRupiah') },
            ]}
            value={unit}
            onChange={(next) => {
              setUnit(next);
              setValue(null);
            }}
            label={tn('repair.prices.adjust.unit')}
            size="sm"
            testId={`${testId}.unit`}
          />
        )}
        {percent ? (
          <TextField
            label={tn('repair.prices.adjust.byAmount')}
            suffix="%"
            hint={tn('repair.prices.adjust.rounded')}
            inputMode="numeric"
            selectOnFocus
            inputClassName="tabular text-right"
            value={value === null ? '' : String(value)}
            onChange={(event) => {
              const text = event.target.value.replace(/\D/g, '');
              const next = text === '' ? null : Number(text);
              if (next === null || next <= MAX_PERCENT) setValue(next);
            }}
            data-testid={`${testId}.value`}
          />
        ) : (
          <MoneyField
            label={tn(
              mode === 'set' ? 'repair.prices.adjust.newPrice' : 'repair.prices.adjust.byAmount',
            )}
            value={value}
            onChange={setValue}
            data-testid={`${testId}.value`}
          />
        )}
      </div>
    </Dialog>
  );
}
