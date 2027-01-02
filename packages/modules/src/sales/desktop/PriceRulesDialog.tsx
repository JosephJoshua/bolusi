/**
 * "Potongan harga Reseller" on the PC: how far under Umum one price category buys each item
 * category's goods, with what it comes to on one of them, over the same form as the phone
 * (price-rules.tsx).
 */
import { Button, TextField } from '@bolusi/ui-web';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { categoryName } from '../category-settings.js';
import { tsales } from '../i18n.js';
import { usePriceRulesForm, type PriceRuleLine } from '../price-rules.js';
import type { PriceCategoryRow } from '../queries.js';

export function PriceRulesDialog({
  category,
  rows,
  onClose,
  onDone,
  onDirtyChange,
}: {
  readonly category: PriceCategoryRow;
  readonly rows: readonly PriceRuleLine[];
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}): React.JSX.Element {
  const form = usePriceRulesForm(category, rows);
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current?.(form.dirty);
  }, [form.dirty]);
  const testId = 'sales.desk.rules';
  const name = categoryName(category);
  return (
    <TaskDialog
      title={tsales('sales.rules.title', { name })}
      description={tsales('sales.rules.help', { name })}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tsales('sales.discard.title'),
        message: tsales('sales.rules.discard'),
        confirm: tsales('sales.discard.confirm'),
        keep: tsales('sales.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tsales('sales.rules.save')}
      onSubmit={() => form.save(onDone)}
      submitDisabled={!form.ready}
      hint={form.hint}
      size="md"
      testId={testId}
    >
      {form.fields.length > 1 ? (
        // A tool over the list, not one of its rows.
        <div className="flex items-center gap-3 rounded-md bg-surface-alt px-4 py-2">
          <span className="min-w-0 flex-1 text-body font-semibold text-text">
            {tsales('sales.rules.all')}
          </span>
          <PercentField
            label={tsales('sales.rules.all')}
            value={form.all}
            onChange={form.setAll}
            testId={`${testId}.all`}
          />
          <Button
            label={tsales('sales.rules.apply')}
            size="field"
            disabled={form.applyAll === null}
            onClick={() => form.applyAll?.()}
            data-testid={`${testId}.apply`}
          />
        </div>
      ) : null}
      <ul>
        {form.fields.map((field) => (
          <li
            key={field.itemCategoryId}
            className="flex items-start gap-4 border-b border-border px-4 py-2 last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col py-1.5">
              <span className="break-words text-body font-semibold text-text">
                {field.name}
                <span className="font-normal text-text-muted">{` · ${field.items}`}</span>
              </span>
              {field.example === null ? null : (
                <>
                  <span className="break-words text-small text-text-muted">
                    {field.example.name}
                  </span>
                  <span className="tabular text-small text-text">{field.example.prices}</span>
                </>
              )}
              {field.belowCost === null ? null : (
                <span
                  className="text-small font-semibold text-warning"
                  data-testid={`${testId}.belowCost.${field.itemCategoryId}`}
                >
                  <TriangleAlert size={16} aria-hidden className="mr-1 inline align-[-2px]" />
                  {field.belowCost}
                </span>
              )}
            </span>
            <PercentField
              label={tsales('sales.rules.field', { name: field.name })}
              value={field.text}
              placeholder="0"
              onChange={(text) => form.setText(field.itemCategoryId, text)}
              testId={`${testId}.percent.${field.itemCategoryId}`}
            />
          </li>
        ))}
      </ul>
    </TaskDialog>
  );
}

/** A percent at its row's end, on one edge with the others; empty is no discount. */
function PercentField({
  label,
  value,
  placeholder,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly onChange: (text: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextField
      label={label}
      labelHidden
      value={value}
      onChange={(event) => onChange(event.target.value)}
      inputMode="numeric"
      placeholder={placeholder}
      suffix="%"
      selectOnFocus
      className="w-28 shrink-0"
      inputClassName="tabular text-right"
      data-testid={testId}
    />
  );
}
