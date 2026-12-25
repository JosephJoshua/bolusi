/**
 * Picking one of the business's own records on a form (a supplier, a store): a short list is
 * answered in place, one tap per row; a longer one shows only the pick in a field, which opens a step
 * that finds the record by name, typo-tolerant, like every search in the app. A list that grows
 * past a handful never pushes the rest of the form off the screen.
 */
import { keepNumbersWhole, t } from '@bolusi/i18n';
import {
  Icon,
  ListRow,
  Rows,
  SearchField,
  Text,
  TextButton,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
  CoachedPressable,
} from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { matchingOptions, picksInStep, type PickOption } from '../pick-options.js';
import { useSettledValue } from '../settled.js';
import { FlowScreen, type ScreenChrome } from './views.js';
import { useShopSynonyms } from '../shop-words.js';

export type { PickOption } from '../pick-options.js';

export interface PickFieldProps {
  readonly options: readonly PickOption[];
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  /** Opens the pick step, for a list longer than `INLINE_CHOICES`. */
  readonly onOpen: () => void;
  /** What the row says before anything is picked ("Pilih supplier"). */
  readonly placeholder: string;
  /** Always the one field that opens the step, where the form's next field must stay in view. */
  readonly oneRow?: boolean | undefined;
  readonly testID: string;
}

/** The choice on the form: every row of a short list, or the one picked with "Ganti". */
export function PickField({
  options,
  value,
  onChange,
  onOpen,
  placeholder,
  oneRow = false,
  testID,
}: PickFieldProps): React.JSX.Element {
  if (!oneRow && !picksInStep(options.length)) {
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
  // One field-shaped row in both states, so the choice sits where the form's other fields do and
  // the whole row opens the step: the hint and a chevron before a pick, the pick and "Ganti" after.
  return (
    <View testID={`${testID}.picked`}>
      <CoachedPressable
        filled={picked !== undefined}
        accessibilityRole="button"
        accessibilityLabel={
          picked === undefined ? placeholder : `${t('core.action.change')}: ${picked.title}`
        }
        onPress={onOpen}
        style={({ pressed }) => [styles.box, pressed ? styles.boxPressed : null]}
        testID={`${testID}.open`}
      >
        <View style={styles.boxText}>
          {picked === undefined ? (
            <Text style={styles.hint}>{placeholder}</Text>
          ) : (
            <>
              <Text style={styles.value}>{picked.title}</Text>
              {picked.detail == null ? null : (
                <Text style={styles.detail}>{keepNumbersWhole(picked.detail)}</Text>
              )}
            </>
          )}
        </View>
        {picked === undefined ? (
          <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
        ) : (
          <Text style={styles.change}>{t('core.action.change')}</Text>
        )}
      </CoachedPressable>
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
  /** What the pick is for, above the search, such as the nota line a part is picked for. */
  readonly header?: React.ReactNode;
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
  header,
  testID,
}: PickStepProps): React.JSX.Element {
  const [text, setText] = useState('');
  const settled = useSettledValue(text);
  const synonyms = useShopSynonyms();
  const shown = useMemo(
    () => matchingOptions(options, text.trim() === '' ? '' : settled, synonyms),
    [options, text, settled, synonyms],
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty={false}
      over
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {header}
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
  box: {
    minHeight: touch.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  boxPressed: { backgroundColor: color.border },
  boxText: { flex: 1, gap: space.xs },
  hint: { ...type.body, color: color.textMuted },
  value: { ...type.body, color: color.text },
  detail: { ...type.bodySm, color: color.textMuted },
  change: { ...type.bodySm, fontWeight: '600', color: color.primary },
  add: { flexDirection: 'row', marginTop: space.xs },
  empty: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
});
