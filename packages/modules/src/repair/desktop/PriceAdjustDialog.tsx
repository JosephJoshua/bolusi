// The PC sheet's "Ubah harga": every price the sheet shows now (narrowed by search and repair type)
// set to one amount, or raised or lowered by rupiah or by a percentage. It changes the sheet's cells,
// not the list: the owner sees the new prices, and saves them with the sheet's own Simpan.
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
  onApply,
  onClose,
  testId,
}: {
  /** The prices the sheet shows now, which the change applies to. */
  readonly count: number;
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
      title={tn('repair.prices.adjust.title', { count: formatNumber(count) })}
      description={tn('repair.prices.adjust.hint')}
      closeLabel={t('core.action.close')}
      size="sm"
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} />
          <Button
            label={tn('repair.prices.adjust.apply')}
            variant="primary"
            disabled={!ready}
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
          wrap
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
            label={tn('repair.prices.adjust.percent')}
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
