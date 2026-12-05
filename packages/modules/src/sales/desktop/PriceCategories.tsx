/**
 * Kategori harga in the PC's Settings: the business's price categories and each one's default bon
 * limit, over the same form and save as the phone (`usePriceCategoriesForm`). Umum leads and stays;
 * removing another asks first, since its customers buy at Umum again once it is saved.
 */
import { t } from '@bolusi/i18n';
import { Button, Card, ConfirmDialog, IconButton, SettingsPanel, TextField } from '@bolusi/ui-web';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { FormFooter, SaveBar } from '../../repair/desktop/Settings.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';

import {
  usePriceCategories,
  usePriceCategoriesForm,
  type CategoryDraft,
} from '../category-settings.js';
import { MAX_BON_LIMIT, MAX_CATEGORY_NAME } from '../constants.js';
import { tsales } from '../i18n.js';
import type { PriceCategoryRow } from '../queries.js';

/** Name, bon limit and the remove button, under one header row. */
const ROW = 'grid grid-cols-[minmax(0,1fr)_200px_2.25rem] items-start gap-3';

export interface PriceCategoriesSettingsProps {
  /** Says whether the page holds unsaved changes, so Settings asks before leaving it. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

export function PriceCategoriesSettings({
  onDirtyChange,
}: PriceCategoriesSettingsProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const saved = usePriceCategories(retry);
  return (
    <SettingsPanel
      title={tsales('sales.categories.title')}
      lead={tsales('sales.categories.intro')}
      testId="sales.desk.categories"
    >
      <QueryPanel query={saved} onRetry={() => setRetry((n) => n + 1)}>
        {(rows) => <CategoriesForm saved={rows} onDirtyChange={onDirtyChange} />}
      </QueryPanel>
    </SettingsPanel>
  );
}

function CategoriesForm({
  saved,
  onDirtyChange,
}: {
  readonly saved: readonly PriceCategoryRow[];
  readonly onDirtyChange: PriceCategoriesSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const form = usePriceCategoriesForm(saved);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CategoryDraft | null>(null);
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current?.(form.dirty);
  }, [form.dirty]);
  useEffect(() => () => report.current?.(false), []);
  const testId = 'sales.desk.categories';

  return (
    <div className="flex flex-1 flex-col gap-4">
      <Card>
        <div className="flex max-w-2xl flex-col gap-3" data-testid={`${testId}.rows`}>
          <div className={`${ROW} text-small font-semibold text-text`} aria-hidden>
            <span>{tsales('sales.categories.name')}</span>
            <span className="text-right">{tsales('sales.categories.bon')}</span>
            <span />
          </div>
          {form.rows.map((row) => {
            const problems = form.problems.get(row.key);
            const name = row.name.trim();
            return (
              <div key={row.key} className={ROW} data-testid={`${testId}.row.${row.key}`}>
                <TextField
                  label={tsales('sales.categories.name')}
                  labelHidden
                  value={row.name}
                  maxLength={MAX_CATEGORY_NAME}
                  placeholder={tsales('sales.categories.namePlaceholder')}
                  error={problems?.name ?? undefined}
                  onChange={(event) => {
                    setNotice(null);
                    form.setName(row.key, event.target.value);
                  }}
                  data-testid={`${testId}.row.${row.key}.name`}
                />
                <MoneyField
                  label={tsales('sales.categories.bon')}
                  labelHidden
                  prefix={tsales('sales.amount.currency')}
                  max={MAX_BON_LIMIT}
                  value={row.bonDigits === '' ? null : Number(row.bonDigits)}
                  placeholder={tsales('sales.categories.bonPlaceholder')}
                  error={problems?.bon ?? undefined}
                  onChange={(value) => {
                    setNotice(null);
                    form.setBon(row.key, value === null ? '' : String(value));
                  }}
                  data-testid={`${testId}.row.${row.key}.bon`}
                />
                {row.isUmum ? (
                  <span />
                ) : (
                  <IconButton
                    icon={Trash2}
                    label={
                      name === ''
                        ? tsales('sales.categories.remove')
                        : tsales('sales.categories.removeNamed', { name })
                    }
                    onClick={() => {
                      if (form.isSaved(row.key)) setRemoving(row);
                      else form.remove(row.key);
                    }}
                    data-testid={`${testId}.row.${row.key}.remove`}
                  />
                )}
              </div>
            );
          })}
          {form.canAdd ? (
            <div className="pt-1">
              <Button
                label={tsales('sales.categories.add')}
                icon={Plus}
                variant="secondary"
                onClick={() => {
                  setNotice(null);
                  form.add();
                }}
                data-testid={`${testId}.add`}
              />
            </div>
          ) : null}
        </div>
      </Card>
      <ActionError errorCode={form.runner.errorCode} onDismiss={form.runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={form.dirty}
          busy={form.runner.busy}
          saved={notice}
          onSave={() => form.save(setNotice)}
          onDiscard={form.reset}
          saveLabel={tsales('sales.categories.save')}
          testId={testId}
        />
      </FormFooter>
      <ConfirmDialog
        open={removing !== null}
        title={tsales('sales.categories.removeTitle', { name: removing?.name.trim() ?? '' })}
        message={tsales('sales.categories.removeMessage')}
        confirmLabel={tsales('sales.categories.removeConfirm')}
        cancelLabel={t('core.action.cancel')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) form.remove(removing.key);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${testId}.removeConfirm`}
      />
    </div>
  );
}
