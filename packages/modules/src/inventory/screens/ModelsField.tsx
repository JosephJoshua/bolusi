/**
 * ModelsField — the phones a part fits, picked from the phone catalog the intake uses: type a few
 * letters, tap the model. A phone the catalog does not know can still be added as typed. Picked
 * models list above the search, each with a way to take it off.
 */
import {
  ListRow,
  SearchField,
  TextButton,
  bleedMargins,
  color,
  space,
  type,
  Text,
  Rows,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';
import { useState } from 'react';

import { ti } from '../i18n.js';
import { fitKey, fitLabel, useModelOptions, type ModelCatalog } from '../model-options.js';
import type { ItemFitRow } from '../queries.js';

export interface ModelsFieldProps {
  /** Already-localized; a category's phones field brings its own ("HP"). */
  readonly label?: string | undefined;
  readonly value: readonly ItemFitRow[];
  readonly onChange: (next: readonly ItemFitRow[]) => void;
  /** The phone catalog to pick from (`useInventoryCatalog` on the parts screens). */
  readonly catalog: ModelCatalog;
  readonly testID: string;
}

export function ModelsField({
  label = ti('inventory.form.fits'),
  value,
  onChange,
  catalog,
  testID,
}: ModelsFieldProps): React.JSX.Element {
  const [text, setText] = useState('');
  const typed = text.trim();
  const { suggestions, offerTyped, hasCatalog, full } = useModelOptions(catalog, text, value);
  // The rows' dividers run edge to edge and their text lines up with the label and the search.
  const bleed = useBleed();
  const search = ti(
    value.length === 0 ? 'inventory.form.fitsSearch' : 'inventory.form.fitsSearchMore',
  );

  const add = (fit: ItemFitRow): void => {
    onChange([...value, { brand: fit.brand, model: fit.model }]);
    setText('');
  };

  return (
    <View testID={testID}>
      <Text style={styles.label}>{label}</Text>
      <Rows style={[bleedMargins(bleed), value.length === 0 ? null : styles.picked]}>
        {value.map((fit, i) => (
          <ListRow
            key={fitKey(fit)}
            bleed={bleed}
            primaryText={fitLabel(fit)}
            trailing={
              <TextButton
                label={ti('inventory.form.removeFit')}
                accessibilityLabel={`${ti('inventory.form.removeFit')} ${fitLabel(fit)}`}
                onPress={() => onChange(value.filter((_, j) => j !== i))}
                edge="end"
                testID={`${testID}.remove.${String(i)}`}
              />
            }
            testID={`${testID}.picked.${String(i)}`}
          />
        ))}
      </Rows>
      {full ? null : (
        <View style={value.length === 0 ? null : styles.search}>
          <SearchField
            value={text}
            onChangeText={setText}
            placeholder={search}
            accessibilityLabel={search}
            clearLabel={ti('inventory.list.clearSearch')}
            testID={`${testID}.search`}
          />
        </View>
      )}
      <Rows style={bleedMargins(bleed)}>
        {suggestions.map((option) => (
          <ListRow
            key={option.key}
            bleed={bleed}
            primaryText={option.model}
            secondaryText={option.caption}
            onPress={() => add(option)}
            testID={`${testID}.option.${option.key}`}
          />
        ))}
        {offerTyped && !full ? (
          <ListRow
            bleed={bleed}
            primaryText={ti('inventory.form.addTyped', { model: typed })}
            secondaryText={hasCatalog ? ti('inventory.form.notInCatalog') : undefined}
            onPress={() => add({ brand: '', model: typed })}
            testID={`${testID}.typed`}
          />
        ) : null}
      </Rows>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  // The rows' own room above and below their words, so the first stays by the label.
  picked: { marginVertical: -space.md },
  search: { marginTop: space.md },
});
