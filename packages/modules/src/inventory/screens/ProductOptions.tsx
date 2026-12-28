/**
 * "Pilihan" on an item's page on the phone: every option of its product (each colour of a softcase)
 * with this store's stock, the open one marked, the others a tap away; owners add more.
 */
import {
  bleedMargins,
  color,
  ListRow,
  numeric,
  Rows,
  Text,
  TextButton,
  type,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet } from 'react-native';

import { QueryView, Section } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import { optionLabel, useProductOptions } from '../product-options.js';
import type { ItemDetailRow } from '../queries.js';

export function ProductOptions({
  part,
  onOpen,
  onAdd,
  onBack,
  testID,
}: {
  readonly part: ItemDetailRow;
  readonly onOpen: (itemId: string) => void;
  readonly onAdd: (part: ItemDetailRow) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const options = useProductOptions(part);
  const bleed = useBleed();
  if (options === null) return null;
  const id = `${testID}.options`;
  return (
    <Section
      title={ti('inventory.detail.options')}
      action={
        options.canAdd ? (
          <TextButton
            label={ti('inventory.detail.addOption')}
            icon="add"
            onPress={() => onAdd(part)}
            testID={`${id}.add`}
          />
        ) : undefined
      }
      testID={id}
    >
      <QueryView query={options.query} onBack={onBack} onRetry={() => undefined} testID={id}>
        {(rows) => (
          <Rows style={bleedMargins(bleed)} testID={`${id}.rows`}>
            {rows.map((option) => {
              const self = option.id === part.id;
              return (
                <ListRow
                  bleed={bleed}
                  key={option.id}
                  primaryText={
                    self
                      ? `${optionLabel(option, options.field)} · ${ti('inventory.detail.thisOption')}`
                      : optionLabel(option, options.field)
                  }
                  trailing={
                    <Text
                      style={[styles.stock, option.onHand < 0 ? styles.below : null]}
                      testID={`${id}.${option.id}.stock`}
                    >
                      {stockText(option.onHand)}
                    </Text>
                  }
                  onPress={self ? undefined : () => onOpen(option.id)}
                  showChevron={false}
                  testID={`${id}.${option.id}`}
                />
              );
            })}
          </Rows>
        )}
      </QueryView>
    </Section>
  );
}

const styles = StyleSheet.create({
  stock: { ...type.bodyBold, color: color.text, ...numeric },
  below: { color: color.danger },
});
