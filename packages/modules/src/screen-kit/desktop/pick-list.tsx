// Picking one of the business's own records in a PC dialog (a supplier, a store): the rows with a
// radio mark. Once the list grows past a handful it is one field that opens a search with the rows
// under it, over the dialog, which finds a record by name or phone, typo-tolerant. So a long list
// never scrolls inside a dialog that scrolls, and the rest of the form stays in sight.
import { t } from '@bolusi/i18n';
import { ChoiceList, PickButton } from '@bolusi/ui-web';
import { useMemo } from 'react';

import { matchingOptions, picksInStep, type PickOption } from '../pick-options.js';
import { useShopSynonyms } from '../shop-words.js';

const inField = (option: PickOption) => ({
  value: option.id,
  label: option.title,
  detail: option.detail ?? undefined,
});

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
  /** The search box's hint ("Cari nama atau nomor HP"). */
  readonly searchHint: string;
  readonly testId: string;
}): React.JSX.Element {
  const synonyms = useShopSynonyms();
  const rows = useMemo(() => options.map(inField), [options]);
  if (picksInStep(options.length)) {
    return (
      <PickButton
        field
        options={rows}
        value={value}
        onChange={onChange}
        placeholder={t('core.action.choose')}
        label={label}
        searchPlaceholder={searchHint}
        clearLabel={t('core.action.clearSearch')}
        noMatches={t('core.status.noMatches')}
        find={(text) => matchingOptions(options, text, synonyms).map(inField)}
        testId={testId}
      />
    );
  }
  return (
    <ChoiceList
      options={options.map((option) => ({
        value: option.id,
        label: option.detail == null ? option.title : `${option.title} · ${option.detail}`,
      }))}
      value={value}
      onChange={onChange}
      label={label}
      testId={testId}
      testIdPerOption
    />
  );
}
