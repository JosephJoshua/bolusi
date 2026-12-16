/**
 * ReorderSheet — changing a part's reordering in this store: its "Pesan saat sisa" (a number, never
 * again, or back to what Bolusi works out), where it is ordered from, how long a supply from there
 * takes, and the store's "Pesan tiap". A long list of places to order from is searched in the sheet.
 */
import { keepNumbersWhole, t } from '@bolusi/i18n';
import {
  Button,
  color,
  ListRow,
  Rows,
  SearchField,
  Sheet,
  space,
  SwitchRow,
  Text,
  TextInput,
  type,
} from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { matchingOptions } from '../../screen-kit/pick-options.js';
import { PickField } from '../../screen-kit/screens/pick.js';
import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { ti } from '../i18n.js';
import type { ReorderRow } from '../queries.js';
import { useReorderForm, type ReorderForm } from '../reorder-view.js';

export function ReorderSheet({
  itemId,
  name,
  row,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly row: ReorderRow;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useReorderForm(itemId, row, onDone);
  const [picking, setPicking] = useState(false);
  if (picking) {
    return (
      <SourcePick
        form={form}
        onPicked={() => setPicking(false)}
        onClose={() => setPicking(false)}
        testID={`${testID}.sourcePick`}
      />
    );
  }
  return (
    <Sheet
      title={ti('inventory.reorder.label')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.reorder.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
          {form.offersWorked ? (
            <Button
              label={ti('inventory.reorder.useWorked', { count: form.worked })}
              variant="secondary"
              onPress={form.useWorked}
              disabled={form.runner.busy}
              fill
              testID={`${testID}.worked`}
            />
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
      {form.never ? null : (
        <>
          <TextInput
            label={ti('inventory.reorder.field')}
            value={form.text}
            onChangeText={form.setText}
            keyboardType="number-pad"
            selectTextOnFocus
            errorMessage={form.error}
            testID={`${testID}.value`}
          />
          <Text style={styles.hint}>{ti('inventory.reorder.hint')}</Text>
        </>
      )}
      <SwitchRow
        label={ti('inventory.reorder.never')}
        caption={ti('inventory.reorder.neverCaption')}
        value={form.never}
        onValueChange={form.setNever}
        testID={`${testID}.never`}
      />
      {form.never ? null : (
        <View style={styles.group}>
          <Text style={styles.label}>{ti('inventory.reorder.sourceField')}</Text>
          <PickField
            options={form.sourceOptions}
            value={form.source}
            onChange={form.setSource}
            onOpen={() => setPicking(true)}
            placeholder={ti('inventory.reorder.sourceField')}
            testID={`${testID}.source`}
          />
        </View>
      )}
      {form.arrival === null ? null : (
        <View style={styles.group}>
          <TextInput
            label={form.arrival.label}
            value={form.arrival.text}
            onChangeText={form.arrival.setText}
            keyboardType="number-pad"
            selectTextOnFocus
            suffix={ti('inventory.reorder.daysUnit')}
            errorMessage={form.arrival.error}
            testID={`${testID}.arrival`}
          />
          <Text style={styles.hint}>{form.arrival.hint}</Text>
        </View>
      )}
      {form.orderEvery === null ? null : (
        <View style={styles.group}>
          <TextInput
            label={ti('inventory.reorder.everyField')}
            value={form.orderEvery.text}
            onChangeText={form.orderEvery.setText}
            keyboardType="number-pad"
            selectTextOnFocus
            suffix={ti('inventory.reorder.daysUnit')}
            errorMessage={form.orderEvery.error}
            testID={`${testID}.every`}
          />
          <Text style={styles.hint}>{ti('inventory.reorder.everyHint')}</Text>
        </View>
      )}
    </Sheet>
  );
}

/** "Pesan dari" for a long list: found by name, typo-tolerant, then back to the form. */
function SourcePick({
  form,
  onPicked,
  onClose,
  testID,
}: {
  readonly form: ReorderForm;
  readonly onPicked: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const synonyms = useShopSynonyms();
  const shown = useMemo(
    () => matchingOptions(form.sourceOptions, text, synonyms),
    [form.sourceOptions, text, synonyms],
  );
  return (
    <Sheet
      title={ti('inventory.reorder.sourceField')}
      closeLabel={t('core.action.back')}
      onClose={onClose}
      testID={testID}
    >
      <SearchField
        placeholder={ti('inventory.reorder.sourceSearch')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        value={text}
        onChangeText={setText}
        testID={`${testID}.search`}
      />
      {shown.length === 0 ? (
        <Text style={styles.empty}>{t('core.status.noMatches')}</Text>
      ) : (
        <Rows style={styles.list}>
          {shown.map((option) => (
            <ListRow
              key={option.id}
              primaryText={option.title}
              secondaryText={option.detail == null ? undefined : keepNumbersWhole(option.detail)}
              selected={form.source === option.id}
              onPress={() => {
                form.setSource(option.id);
                onPicked();
              }}
              testID={`${testID}.${option.id}`}
            />
          ))}
        </Rows>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs, marginBottom: space.md },
  group: { marginTop: space.lg },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  list: { marginTop: space.sm, marginHorizontal: -space.lg },
  empty: { ...type.body, color: color.textMuted, marginTop: space.md },
});
