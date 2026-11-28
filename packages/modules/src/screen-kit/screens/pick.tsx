/**
 * Picking one of the business's own records on a form (a supplier, a store): a short list is
 * answered in place, one tap per row; a longer one shows only the pick, and "Ganti" opens a step
 * that finds the record by name, typo-tolerant, like every search in the app. A list that grows
 * past a handful never pushes the rest of the form off the screen.
 */
import { keepNumbersWhole, t } from '@bolusi/i18n';
import { ListRow, Rows, SearchField, Text, TextButton, color, space, type } from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { matchingOptions, picksInStep, type PickOption } from '../pick-options.js';
import { useSettledValue } from '../settled.js';
import { FlowScreen, type ScreenChrome } from './views.js';

export type { PickOption } from '../pick-options.js';

export interface PickFieldProps {
  readonly options: readonly PickOption[];
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  /** Opens the pick step, for a list longer than `INLINE_CHOICES`. */
  readonly onOpen: () => void;
  /** What the row says before anything is picked ("Pilih supplier"). */
  readonly placeholder: string;
  readonly testID: string;
}

/** The choice on the form: every row of a short list, or the one picked with "Ganti". */
export function PickField({
  options,
  value,
  onChange,
  onOpen,
  placeholder,
  testID,
}: PickFieldProps): React.JSX.Element {
  if (!picksInStep(options.length)) {
    return (
      <Rows style={styles.bleed}>
        {options.map((option) => (
          <ListRow
            key={option.id}
            primaryText={option.title}
            secondaryText={option.detail == null ? undefined : keepNumbersWhole(option.detail)}
            selected={value === option.id}
            onPress={() => onChange(option.id)}
            testID={`${testID}.${option.id}`}
          />
        ))}
      </Rows>
    );
  }
  const picked = options.find((option) => option.id === value);
  if (picked === undefined) {
    return (
      <View style={styles.start} testID={`${testID}.picked`}>
        <TextButton label={placeholder} onPress={onOpen} edge="start" testID={`${testID}.open`} />
      </View>
    );
  }
  return (
    <View style={styles.picked} testID={`${testID}.picked`}>
      <View style={styles.pickedText}>
        <Text style={styles.value}>{picked.title}</Text>
        {picked.detail == null ? null : (
          <Text style={styles.detail}>{keepNumbersWhole(picked.detail)}</Text>
        )}
      </View>
      <TextButton
        label={t('core.action.change')}
        accessibilityLabel={`${t('core.action.change')}: ${picked.title}`}
        onPress={onOpen}
        edge="end"
        testID={`${testID}.open`}
      />
    </View>
  );
}

export interface PickStepProps {
  readonly chrome: ScreenChrome;
  readonly title: string;
  readonly options: readonly PickOption[];
  readonly value: string | null;
  readonly onPick: (id: string) => void;
  readonly onCancel: () => void;
  /** The search box's hint ("Cari nama atau nomor HP"). */
  readonly searchHint: string;
  /** A way to add a record that is not on the list yet ("Tambah supplier"). */
  readonly add?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly testID: string;
}

/** The step that finds one record of a long list by name. */
export function PickStep({
  chrome,
  title,
  options,
  value,
  onPick,
  onCancel,
  searchHint,
  add,
  testID,
}: PickStepProps): React.JSX.Element {
  const [text, setText] = useState('');
  const settled = useSettledValue(text);
  const shown = useMemo(
    () => matchingOptions(options, text.trim() === '' ? '' : settled),
    [options, text, settled],
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <SearchField
        placeholder={searchHint}
        accessibilityLabel={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        value={text}
        onChangeText={setText}
        testID={`${testID}.search`}
      />
      {add === undefined ? null : (
        <View style={styles.add}>
          <TextButton
            label={add.label}
            icon="add"
            edge="start"
            onPress={add.onPress}
            testID={`${testID}.add`}
          />
        </View>
      )}
      {shown.length === 0 ? (
        <Text style={styles.empty} testID={`${testID}.noMatches`}>
          {t('core.status.noMatches')}
        </Text>
      ) : (
        <Rows style={[styles.bleed, styles.list]}>
          {shown.map((option) => (
            <ListRow
              key={option.id}
              primaryText={option.title}
              secondaryText={option.detail == null ? undefined : keepNumbersWhole(option.detail)}
              selected={value === option.id}
              onPress={() => onPick(option.id)}
              testID={`${testID}.${option.id}`}
            />
          ))}
        </Rows>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -space.lg },
  list: { marginTop: space.sm },
  picked: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pickedText: { flex: 1, gap: space.xs },
  value: { ...type.body, fontWeight: '600', color: color.text },
  start: { flexDirection: 'row' },
  detail: { ...type.bodySm, color: color.textMuted },
  add: { flexDirection: 'row', marginTop: space.xs },
  empty: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
});
