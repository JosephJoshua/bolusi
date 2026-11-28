// Picking one of the business's own records in a PC dialog (a supplier, a store): the rows with a
// radio mark, and once the list grows past a handful a search above them that finds a record by name
// or phone, typo-tolerant, like the phone's pick step.
import { t } from '@bolusi/i18n';
import { ChoiceList, SearchField } from '@bolusi/ui-web';
import { useMemo, useState } from 'react';

import { matchingOptions, picksInStep, type PickOption } from '../pick-options.js';

export function PickList({
  options,
  value,
  onChange,
  label,
  searchHint,
  testId,
}: {
  readonly options: readonly PickOption[];
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  /** The question the rows answer, read aloud ("Supplier"). */
  readonly label: string;
  /** The search box's hint ("Cari nama atau nomor supplier"). */
  readonly searchHint: string;
  readonly testId: string;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const searchable = picksInStep(options.length);
  const shown = useMemo(
    () => (searchable ? matchingOptions(options, text) : options),
    [options, searchable, text],
  );
  return (
    <div className="flex flex-col gap-2">
      {searchable ? (
        <SearchField
          value={text}
          onChange={setText}
          placeholder={searchHint}
          label={t('core.action.search')}
          clearLabel={t('core.action.clearSearch')}
          testId={`${testId}.search`}
        />
      ) : null}
      {shown.length === 0 ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.noMatches`}>
          {t('core.status.noMatches')}
        </p>
      ) : (
        <ChoiceList
          options={shown.map((option) => ({
            value: option.id,
            label: option.detail == null ? option.title : `${option.title} · ${option.detail}`,
          }))}
          value={value}
          onChange={onChange}
          label={label}
          testId={testId}
        />
      )}
    </div>
  );
}
