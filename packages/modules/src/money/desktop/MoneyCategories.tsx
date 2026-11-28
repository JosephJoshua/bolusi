/**
 * Kategori kas in the PC's Settings: the business's categories of store costs and of other money
 * in, as the phone lists them (money/screens/MoneyCategories), over the same form and save
 * (`useCategoryForm`). A category is switched off rather than deleted, so past records keep its
 * name; "Lainnya" is always offered besides the list.
 */
import { t } from '@bolusi/i18n';
import { Banner, Button, Chip, SettingsPanel, Switch, TextField } from '@bolusi/ui-web';
import { CircleOff, Plus } from 'lucide-react';
import { useState } from 'react';

import type { MoneyCategory } from '../categories.js';
import { categoryRows, useCategoryForm, useMoneyCategories } from '../category-settings.js';
import { CATEGORY_KINDS, MAX_CATEGORY_NAME, type CategoryKind } from '../constants.js';
import { tm } from '../i18n.js';
import type { MoneyCategoryLists } from '../queries.js';

import { MoneyDialog } from './parts.js';

const KIND_TITLE = {
  expense: 'money.categories.expense',
  income: 'money.categories.income',
} as const;

interface Editing {
  readonly kind: CategoryKind;
  readonly item?: MoneyCategory | undefined;
}

export function MoneyCategoriesSettings(): React.JSX.Element {
  const lists = useMoneyCategories();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const testId = 'money.desk.categories';
  const open = (next: Editing): void => {
    setNotice(null);
    setEditing(next);
  };

  return (
    <SettingsPanel title={tm('money.categories.title')} testId={testId}>
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      {CATEGORY_KINDS.map((kind) => (
        <section key={kind} className="flex flex-col gap-3" data-testid={`${testId}.${kind}`}>
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-heading font-semibold text-text">{tm(KIND_TITLE[kind])}</h2>
            <Button
              label={tm('money.categories.add')}
              icon={Plus}
              variant="secondary"
              onClick={() => open({ kind })}
              data-testid={`${testId}.${kind}.add`}
            />
          </div>
          <ul
            aria-label={tm(KIND_TITLE[kind])}
            className="rounded-md border border-border bg-surface"
          >
            {categoryRows(kind, lists).map(({ item, name }) => (
              <li
                key={item.id}
                className="border-b border-border last:border-b-0"
                data-testid={`${testId}.${kind}.row.${item.id}`}
              >
                <button
                  type="button"
                  onClick={() => open({ kind, item })}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                >
                  <span
                    className={[
                      'min-w-0 break-words text-body font-semibold',
                      item.active ? 'text-text' : 'text-text-muted',
                    ].join(' ')}
                  >
                    {name}
                  </span>
                  {item.active ? null : (
                    <Chip label={tm('money.methods.inactive')} icon={CircleOff} />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-small text-text-muted">{tm('money.categories.otherHint')}</p>
      {editing === null ? null : (
        <CategoryDialog
          key={`${editing.kind}:${editing.item?.id ?? 'new'}`}
          kind={editing.kind}
          item={editing.item}
          lists={lists}
          onDone={(saved) => {
            setNotice(saved);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsPanel>
  );
}

function CategoryDialog({
  kind,
  item,
  lists,
  onDone,
  onClose,
}: {
  readonly kind: CategoryKind;
  readonly item: MoneyCategory | undefined;
  readonly lists: MoneyCategoryLists;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useCategoryForm(kind, item, lists);
  const testId = 'money.desk.categoryForm';
  return (
    <MoneyDialog
      title={tm(item === undefined ? 'money.categories.addTitle' : 'money.categories.editTitle')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.methods.save')}
      onSubmit={() => form.save(onDone, onClose)}
      size="sm"
      testId={testId}
    >
      <TextField
        label={tm('money.methods.name')}
        placeholder={tm('money.categories.namePlaceholder')}
        value={form.name}
        onChange={(event) => form.setName(event.target.value)}
        maxLength={MAX_CATEGORY_NAME}
        error={form.nameError ?? undefined}
        autoComplete="off"
        data-testid={`${testId}.name`}
      />
      {item === undefined ? null : (
        <Switch
          label={tm('money.methods.active')}
          caption={tm('money.categories.activeCaption')}
          checked={form.active}
          onChange={form.setActive}
          testId={`${testId}.active`}
        />
      )}
    </MoneyDialog>
  );
}
