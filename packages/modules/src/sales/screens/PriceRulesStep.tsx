/**
 * "Potongan harga Reseller" on the phone: how far under Umum one price category buys each item
 * category's goods, with what it comes to on one of them. One percent can fill every field at once.
 * The form lives in price-rules.tsx, shared with the PC.
 */
import {
  Button,
  color,
  Icon,
  numeric,
  radius,
  Rows,
  size,
  space,
  Text,
  TextInput,
  type,
  useViewport,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { categoryName } from '../category-settings.js';
import { tsales } from '../i18n.js';
import { usePriceRulesForm, type PriceRuleLine } from '../price-rules.js';
import type { PriceCategoryRow } from '../queries.js';

export function PriceRulesStep({
  chrome,
  category,
  rows,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly category: PriceCategoryRow;
  readonly rows: readonly PriceRuleLine[];
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const form = usePriceRulesForm(category, rows);
  const testID = 'sales.rules';
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.rules.discard'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const name = categoryName(category);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.rules.title', { name })}
      help={tsales('sales.rules.help', { name })}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tsales('sales.rules.save')}
      onPrimary={() => form.save(onDone)}
      primaryDisabled={!form.ready}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.fields.length > 1 ? (
        <View style={styles.all}>
          <Text style={styles.name}>{tsales('sales.rules.all')}</Text>
          <View style={styles.allRow}>
            <PercentField
              label={tsales('sales.rules.all')}
              value={form.all}
              onChange={form.setAll}
              testID={`${testID}.all`}
            />
            <Button
              label={tsales('sales.rules.apply')}
              variant="secondary"
              size="compact"
              disabled={form.applyAll === null}
              onPress={() => form.applyAll?.()}
              testID={`${testID}.apply`}
            />
          </View>
        </View>
      ) : null}
      <Rows>
        {form.fields.map((field) => (
          <View key={field.itemCategoryId} style={styles.row}>
            <View style={styles.text}>
              <Text style={styles.name}>
                {field.name}
                <Text style={styles.items}>{` · ${field.items}`}</Text>
              </Text>
              {field.example === null ? null : (
                <>
                  <Text style={styles.note}>{field.example.name}</Text>
                  <Text style={styles.prices}>{field.example.prices}</Text>
                </>
              )}
              {field.belowCost === null ? null : (
                <View style={styles.warning}>
                  <Icon name="warning" size={size.iconChip} color={color.warning} />
                  <Text
                    style={styles.warningText}
                    testID={`${testID}.belowCost.${field.itemCategoryId}`}
                  >
                    {field.belowCost}
                  </Text>
                </View>
              )}
            </View>
            <PercentField
              label={tsales('sales.rules.field', { name: field.name })}
              value={field.text}
              placeholder="0"
              onChange={(text) => form.setText(field.itemCategoryId, text)}
              testID={`${testID}.percent.${field.itemCategoryId}`}
            />
          </View>
        ))}
      </Rows>
    </FlowScreen>
  );
}

/** A percent at its row's end, on one edge with the others; empty is no discount. */
function PercentField({
  label,
  value,
  placeholder,
  onChange,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly onChange: (text: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const { textScale } = useViewport();
  return (
    <View style={{ width: FIELD_WIDTH * Math.max(1, textScale) }}>
      <TextInput
        label={label}
        labelHidden
        placeholder={placeholder}
        suffix="%"
        value={value}
        onChangeText={onChange}
        keyboardType="number-pad"
        selectTextOnFocus
        testID={testID}
      />
    </View>
  );
}

/** Room for two digits and the %, at the normal text size. */
const FIELD_WIDTH = 88;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  // A tool over the list, not one of its rows.
  all: {
    gap: space.sm,
    padding: space.md,
    marginBottom: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  allRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { flex: 1, minWidth: 0 },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  note: { ...type.caption, color: color.textMuted },
  items: { fontWeight: '400', color: color.textMuted },
  prices: { ...type.caption, color: color.text, ...numeric },
  warning: { flexDirection: 'row', gap: space.xs, marginTop: space.xs },
  warningText: { ...type.caption, fontWeight: '600', color: color.warning, flex: 1 },
});
