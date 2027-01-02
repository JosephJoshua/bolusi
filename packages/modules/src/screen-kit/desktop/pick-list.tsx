// Picking one of the business's own records in a PC dialog (a supplier, a store): the rows with a
// radio mark. Once the list grows past a handful it works like the phone's pick: a search above rows
// that scroll in a short frame finds a record by name or phone, typo-tolerant, and a pick settles
// into one line with "Ganti", so the rest of the dialog stays in sight.
import { t } from '@bolusi/i18n';
import { Button, ChoiceList, SearchField } from '@bolusi/ui-web';
import { useMemo, useState } from 'react';

import { matchingOptions, picksInStep, type PickOption } from '../pick-options.js';
import { useShopSynonyms } from '../shop-words.js';

/** Rows a long list shows before it scrolls, so a short dialog keeps its other fields in view. */
const LONG_LIST_ROWS = 3;

export function PickList({
  options,
  value,
  onChange,
  label,
  searchHint,
  inPage = false,
  testId,
}: {
  readonly options: readonly PickOption[];
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  /** The question the rows answer, read aloud ("Supplier"). */
  readonly label: string;
  /** The search box's hint ("Cari nama atau nomor HP"). */
  readonly searchHint: string;
  /**
   * On a page that scrolls by itself: every row at its full height, never a second scrollbar, and a
   * short list settles into one line too, so what comes after it is in sight.
   */
  readonly inPage?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const [changing, setChanging] = useState(false);
  const searchable = picksInStep(options.length);
  const synonyms = useShopSynonyms();
  const found = useMemo(
    () => (searchable ? matchingOptions(options, text, synonyms) : options),
    [options, searchable, text, synonyms],
  );
  const picked = options.find((option) => option.id === value);
  const line = (option: PickOption): string =>
    option.detail == null ? option.title : `${option.title} · ${option.detail}`;

  if ((searchable || inPage) && picked !== undefined && !changing) {
    return (
      <div
        className="flex min-h-10 items-center gap-3 rounded-sm border border-border bg-surface-alt px-3 py-2"
        data-testid={`${testId}.picked`}
      >
        <span className="min-w-0 flex-1 text-body text-text">{line(picked)}</span>
        <Button
          variant="text"
          edge="end"
          label={t('core.action.change')}
          aria-label={`${t('core.action.change')}: ${picked.title}`}
          onClick={() => {
            setText('');
            setChanging(true);
          }}
          data-testid={`${testId}.change`}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {searchable ? (
        <SearchField
          value={text}
          onChange={setText}
          placeholder={searchHint}
          label={t('core.action.search')}
          clearLabel={t('core.action.clearSearch')}
          autoFocus={changing}
          testId={`${testId}.search`}
        />
      ) : null}
      {found.length === 0 ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.noMatches`}>
          {t('core.status.noMatches')}
        </p>
      ) : (
        <ChoiceList
          options={found.map((option) => ({ value: option.id, label: line(option) }))}
          value={value}
          onChange={(id) => {
            setChanging(false);
            onChange(id);
          }}
          label={label}
          visibleRows={searchable && !inPage ? LONG_LIST_ROWS : undefined}
          testId={testId}
          testIdPerOption
        />
      )}
    </div>
  );
}
