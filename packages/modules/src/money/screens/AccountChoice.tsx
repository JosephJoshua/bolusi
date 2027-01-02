/**
 * AccountChoice — which of the store's QRIS codes, card machines or bank accounts, by its full name.
 * A few stand side by side; a long list is searched, and once one is picked only that one stays,
 * with "Ganti", so the amount under it comes into sight.
 */
import { t } from '@bolusi/i18n';
import {
  CoachedView,
  ListRow,
  Rows,
  SearchField,
  SegmentedControl,
  Text,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { matchingOptions, picksInStep, type PickOption } from '../../screen-kit/pick-options.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { tm } from '../i18n.js';

export function AccountChoice({
  options,
  value,
  onChange,
  label,
  testID,
}: {
  readonly options: readonly PickOption[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  /** The question the choice answers, over it. */
  readonly label: string;
  readonly testID: string;
}): React.JSX.Element {
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState('');
  const synonyms = useShopSynonyms();
  const long = picksInStep(options.length);
  const shown = useMemo(
    () => (long ? matchingOptions(options, text, synonyms) : options),
    [long, options, text, synonyms],
  );
  const choice = !long ? (
    <SegmentedControl
      options={options.map((option) => ({ value: option.id, label: option.title }))}
      value={value}
      onChange={onChange}
      testID={testID}
    />
  ) : !changing && options.some((option) => option.id === value) ? (
    <PickField
      options={options}
      value={value}
      onChange={onChange}
      onOpen={() => {
        setText('');
        setChanging(true);
      }}
      placeholder={label}
      testID={testID}
    />
  ) : (
    <CoachedView testID={testID}>
      <SearchField
        placeholder={tm('money.pay.which.search')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        value={text}
        onChangeText={setText}
        testID={`${testID}.search`}
      />
      {shown.length === 0 ? (
        <Text style={styles.empty} testID={`${testID}.noMatches`}>
          {t('core.status.noMatches')}
        </Text>
      ) : (
        <Rows style={styles.rows}>
          {shown.map((option) => (
            <ListRow
              key={option.id}
              primaryText={option.title}
              selected={value === option.id}
              onPress={() => {
                setChanging(false);
                onChange(option.id);
              }}
              testID={`${testID}.${option.id}`}
            />
          ))}
        </Rows>
      )}
    </CoachedView>
  );
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      {choice}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.bodyBold, color: color.text, marginBottom: space.sm },
  rows: { marginTop: space.sm },
  empty: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
});
