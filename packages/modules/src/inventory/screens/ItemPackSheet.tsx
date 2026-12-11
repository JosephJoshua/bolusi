/**
 * ItemPackSheet — a part's "Satuan beli": the pack the supplier sells it in ("Dus" of 12), so a
 * supplier's nota can be written in packs. Stock and sales stay in pieces.
 */
import { t } from '@bolusi/i18n';
import { Button, color, Sheet, space, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import type { ItemPack } from '../item-pack.js';
import { useItemPackForm } from '../item-pack-form.js';

export function ItemPackSheet({
  itemId,
  name,
  pack,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly pack: ItemPack | null;
  /** After a save (`removed` false) or a removal (`removed` true). */
  readonly onDone: (removed: boolean) => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useItemPackForm(itemId, pack, onDone);
  return (
    <Sheet
      title={ti('inventory.pack.label')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.pack.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
          {form.canRemove ? (
            <View style={styles.remove}>
              <TextButton
                label={ti('inventory.pack.remove')}
                tone="danger"
                onPress={form.remove}
                disabled={form.runner.busy}
                testID={`${testID}.remove`}
              />
            </View>
          ) : null}
        </View>
      }
      testID={testID}
    >
      {form.runner.errorCode !== null ? (
        <ActionErrorBanner
          errorCode={form.runner.errorCode}
          onDismiss={form.runner.clearError}
          testID={`${testID}.error`}
        />
      ) : null}
      <View style={styles.fields}>
        <TextInput
          label={ti('inventory.pack.name')}
          value={form.name}
          onChangeText={form.setName}
          errorMessage={form.nameError}
          testID={`${testID}.name`}
        />
        <TextInput
          label={ti('inventory.pack.size')}
          value={form.size}
          onChangeText={form.setSize}
          keyboardType="number-pad"
          selectTextOnFocus
          errorMessage={form.sizeError}
          testID={`${testID}.size`}
        />
      </View>
      <Text style={styles.hint} testID={`${testID}.preview`}>
        {form.preview}
      </Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  remove: { alignItems: 'center' },
  fields: { gap: space.md },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
