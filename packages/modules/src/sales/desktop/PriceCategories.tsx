/**
 * Kategori harga in the PC's Settings: the business's price categories, one row each with its bon
 * limit. A row opens a dialog to rename it, change its limit or remove it; each is saved at once,
 * over the same edit as the phone (`usePriceCategoryEdit`). Under them, how far under Umum each other
 * category buys, by item category (PriceRulesDialog).
 */
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  Section,
  SettingsPanel,
  TextField,
} from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';

import {
  bonLimitText,
  canAddCategory,
  categoryEffect,
  categoryName,
  usePriceCategories,
  usePriceCategoryEdit,
} from '../category-settings.js';
import { MAX_BON_LIMIT, MAX_CATEGORY_NAME } from '../constants.js';
import { tsales } from '../i18n.js';
import { managesPriceRules, rulesSummary, usePriceRules } from '../price-rules.js';
import type { PriceCategoryRow } from '../queries.js';
import { useSalesRuntime } from '../runtime.js';
import { PriceRulesDialog } from './PriceRulesDialog.js';

export interface PriceCategoriesSettingsProps {
  /** Says whether an open edit holds unsaved changes, so Settings asks before leaving it. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

type Editing = { readonly row: PriceCategoryRow | null } | null;

export function PriceCategoriesSettings({
  onDirtyChange,
}: PriceCategoriesSettingsProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const saved = usePriceCategories(retry);
  const rules = usePriceRules(retry);
  const setsRules = managesPriceRules(useSalesRuntime());
  const [ruling, setRuling] = useState<PriceCategoryRow | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const { note: notice, say: setNotice } = useDoneNote();
  const testId = 'sales.desk.categories';
  const open = (row: PriceCategoryRow | null): void => {
    setNotice(null);
    setEditing({ row });
  };
  return (
    <SettingsPanel
      title={tsales('sales.categories.title')}
      lead={tsales('sales.categories.intro')}
      actions={
        saved.status === 'ready' && canAddCategory(saved.data) ? (
          <Button
            label={tsales('sales.categories.addTitle')}
            icon={Plus}
            variant="primary"
            onClick={() => open(null)}
            data-testid={`${testId}.add`}
          />
        ) : undefined
      }
      testId={testId}
    >
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <QueryPanel query={saved} onRetry={() => setRetry((n) => n + 1)}>
        {(rows) => (
          <>
            <ul
              aria-label={tsales('sales.categories.title')}
              className="overflow-hidden rounded-md border border-border bg-surface"
              data-testid={`${testId}.rows`}
            >
              {rows.map((row) => (
                <li key={row.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => open(row)}
                    className="flex w-full cursor-pointer items-start gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                    data-testid={`${testId}.row.${row.id}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="break-words text-body font-semibold text-text">
                        {categoryName(row)}
                      </span>
                      {categoryEffect(row) === null ? null : (
                        <span className="text-small text-text-muted">{categoryEffect(row)}</span>
                      )}
                    </span>
                    <span className="flex shrink-0 flex-col text-right">
                      <span
                        className={
                          row.bonLimit === 0
                            ? 'text-small text-text-muted'
                            : 'tabular text-body font-semibold text-text'
                        }
                        data-testid={`${testId}.row.${row.id}.bon`}
                      >
                        {bonLimitText(row.bonLimit)}
                      </span>
                      {row.bonLimit === 0 ? null : (
                        <span className="text-small text-text-muted">
                          {tsales('sales.categories.bon')}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {setsRules && rows.length > 1 && rules.status === 'ready' && rules.data.length > 0 ? (
              <Section title={tsales('sales.rules.section')} note={tsales('sales.rules.note')}>
                <ul
                  aria-label={tsales('sales.rules.section')}
                  className="overflow-hidden rounded-md border border-border bg-surface"
                  data-testid={`${testId}.rules`}
                >
                  {rows
                    .filter((row) => !row.isUmum)
                    .map((row) => {
                      const rule = rulesSummary(rules.data, row.id);
                      return (
                        <li key={row.id} className="border-b border-border last:border-b-0">
                          <button
                            type="button"
                            onClick={() => {
                              setNotice(null);
                              setRuling(row);
                            }}
                            className="flex w-full cursor-pointer items-start gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                            data-testid={`${testId}.rules.${row.id}`}
                          >
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="break-words text-body font-semibold text-text">
                                {categoryName(row)}
                              </span>
                              {rule === null ? null : (
                                <span className="text-small text-text-muted">{rule.reach}</span>
                              )}
                            </span>
                            <span
                              className={
                                rule === null
                                  ? 'shrink-0 text-right text-small text-text-muted'
                                  : 'tabular shrink-0 text-right text-body font-semibold text-text'
                              }
                            >
                              {rule?.value ?? tsales('sales.rules.none')}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </Section>
            ) : null}
            {ruling === null || rules.status !== 'ready' ? null : (
              <PriceRulesDialog
                category={ruling}
                rows={rules.data}
                onClose={() => {
                  onDirtyChange?.(false);
                  setRuling(null);
                }}
                onDone={(said) => {
                  onDirtyChange?.(false);
                  setRuling(null);
                  setNotice(said);
                }}
                onDirtyChange={onDirtyChange}
              />
            )}
            {editing === null ? null : (
              <CategoryDialog
                saved={rows}
                row={editing.row}
                onClose={() => {
                  onDirtyChange?.(false);
                  setEditing(null);
                }}
                onDone={(said) => {
                  onDirtyChange?.(false);
                  setEditing(null);
                  setNotice(said);
                }}
                onDirtyChange={onDirtyChange}
              />
            )}
          </>
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

function CategoryDialog({
  saved,
  row,
  onClose,
  onDone,
  onDirtyChange,
}: {
  readonly saved: readonly PriceCategoryRow[];
  readonly row: PriceCategoryRow | null;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  readonly onDirtyChange: PriceCategoriesSettingsProps['onDirtyChange'];
}): React.JSX.Element {
  const edit = usePriceCategoryEdit(saved, row);
  const [removing, setRemoving] = useState(false);
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current?.(edit.dirty);
  }, [edit.dirty]);
  const testId = 'sales.desk.categories.edit';
  const name = row === null ? '' : categoryName(row);
  const busy = edit.runner.busy;
  return (
    <>
      <Dialog
        open={!removing}
        onRequestClose={() => {
          if (!busy) onClose();
        }}
        title={tsales(row === null ? 'sales.categories.addTitle' : 'sales.categories.editTitle')}
        closeLabel={t('core.action.close')}
        size="md"
        testId={testId}
        aside={
          edit.canRemove ? (
            <Button
              label={tsales('sales.categories.removeNamed')}
              variant="dangerText"
              edge="start"
              onClick={() => setRemoving(true)}
              disabled={busy}
              data-testid={`${testId}.remove`}
            />
          ) : null
        }
        footer={
          <>
            <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
            <Button
              label={tsales('sales.categories.save')}
              variant="primary"
              type="submit"
              form={`${testId}.form`}
              busy={busy}
              data-testid={`${testId}.save`}
            />
          </>
        }
      >
        <form
          id={`${testId}.form`}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            edit.save(onDone, onClose);
          }}
        >
          <ActionError errorCode={edit.runner.errorCode} onDismiss={edit.runner.clearError} />
          <TextField
            label={tsales('sales.categories.name')}
            value={edit.draft.name}
            maxLength={MAX_CATEGORY_NAME}
            placeholder={tsales('sales.categories.namePlaceholder')}
            error={edit.problems?.name ?? undefined}
            onChange={(event) => edit.setName(event.target.value)}
            autoComplete="off"
            autoFocus
            disabled={busy}
            data-testid={`${testId}.name`}
          />
          <MoneyField
            label={tsales('sales.categories.bon')}
            prefix={tsales('sales.amount.currency')}
            max={MAX_BON_LIMIT}
            value={edit.draft.bonDigits === '' ? null : Number(edit.draft.bonDigits)}
            placeholder={tsales('sales.categories.bonPlaceholder')}
            hint={tsales('sales.categories.bonHint')}
            error={edit.problems?.bon ?? undefined}
            onChange={(value) => edit.setBon(value === null ? '' : String(value))}
            data-testid={`${testId}.bon`}
          />
          {Number(edit.draft.bonDigits || '0') > 0 ? (
            <TextField
              label={tsales('sales.categories.bonDays')}
              value={edit.draft.daysDigits}
              suffix={tsales('sales.categories.bonDaysUnit')}
              inputMode="numeric"
              hint={tsales('sales.categories.bonDaysHint')}
              error={edit.problems?.days ?? undefined}
              onChange={(event) => edit.setDays(event.target.value)}
              autoComplete="off"
              disabled={busy}
              data-testid={`${testId}.days`}
            />
          ) : null}
        </form>
      </Dialog>
      <ConfirmDialog
        open={removing}
        title={tsales('sales.categories.removeTitle', { name })}
        message={tsales('sales.categories.removeMessage')}
        confirmLabel={tsales('sales.categories.removeConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setRemoving(false);
          edit.remove(onDone);
        }}
        onCancel={() => setRemoving(false)}
        testId={`${testId}.removeConfirm`}
      />
    </>
  );
}
