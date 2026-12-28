/**
 * PartForm — add an item to the business's list, or edit one. Pick its category and fill in the
 * category's fields; the name builds itself from them by the category's format, so a long list
 * entered by many people reads one way (owner decision, 2026-10-28). A name can still be typed for
 * an odd item, and an item can go without a category. The code, barcode and tags help find it.
 * Adding asks how many are on the shelf now and what it sells for, so a new item arrives whole, and
 * "Tambah lagi" keeps the category, fields and phones for the next item of a run.
 */
import { useDoneNote } from '../../screen-kit/index.js';
import {
  ChipRow,
  ChoiceChips,
  InlineAction,
  TextButton,
  TextInput,
  ToggleChip,
  color,
  radius,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tsales } from '../../sales/i18n.js';
import { MAX_TYPED_PRICE } from '../../sales/item-prices.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';
import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_FIELD_VALUE, type CategoryField } from '../categories.js';
import { MAX_COUNTED_QTY, TAG_FACET } from '../constants.js';
import { ti } from '../i18n.js';
import { MAX_BARCODE, MAX_PART_CODE, MAX_PART_NAME } from '../operations.js';
import { useItemForm } from '../item-form.js';
import { useInventoryCatalog } from '../model-options.js';
import type { ItemDetailRow, ItemFitRow } from '../queries.js';
import { productName } from '../product-options.js';
import { useInventoryRuntime } from '../runtime.js';
import { ModelsField } from './ModelsField.js';

export interface PartFormProps {
  readonly chrome: ScreenChrome;
  /** The item being edited; absent to add one. */
  readonly part?: ItemDetailRow | undefined;
  /** Add options to this item's product ("Tambah pilihan"). */
  readonly optionOf?: ItemDetailRow | undefined;
  /** For a new item: the category the list was showing, so it starts there. */
  readonly categoryId?: string | null | undefined;
  /** For a new item: the name searched for and not found. */
  readonly name?: string | undefined;
  /** Added while it is being received: the delivery counts it in, so its stock is not asked too. */
  readonly arriving?: boolean | undefined;
  readonly onDone: (itemId: string, name: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** For a new item: bring many at once from an Olsera export instead; for whoever may. */
  readonly onImportOlsera?: (() => void) | undefined;
  /** The save button's label where another step follows (Jual's price: "Lanjut"). */
  readonly saveLabel?: string | undefined;
  readonly testID?: string | undefined;
}

export function PartForm({
  chrome,
  part,
  optionOf,
  categoryId,
  name,
  arriving,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  onImportOlsera,
  saveLabel,
  testID = 'inventory.form',
}: PartFormProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const form = useItemForm({
    part,
    optionOf,
    categoryId,
    name,
    arriving,
    pricedNext: saveLabel !== undefined,
  });
  const { optionField } = form;
  const catalog = useInventoryCatalog();
  const { draft, set, runner, category, categories, fields, autoName, builtName, nameMissing } =
    form;
  const { note: savedNotice, say: setSavedNotice } = useDoneNote();

  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: ti('inventory.discard.title'),
      message: ti('inventory.discard.message'),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  const scan = async (): Promise<void> => {
    const code = await runtime.scanCode?.();
    if (code !== null && code !== undefined) set({ barcode: code });
  };

  const save = (another = false): void => {
    setSavedNotice(null);
    void form.save(another).then((saved) => {
      if (saved === undefined) return;
      if (another) setSavedNotice(ti('inventory.form.savedAnother', { name: saved.name }));
      else onDone(saved.itemId, saved.name);
    });
  };

  return (
    <FlowScreen
      chrome={chrome}
      title={ti(
        form.optionOf !== null
          ? 'inventory.form.optionTitle'
          : form.adding
            ? 'inventory.form.addTitle'
            : 'inventory.form.editTitle',
      )}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      question={form.asksName ? ti('inventory.form.nameAsk') : undefined}
      primaryLabel={
        form.asksName ? ti('inventory.form.saveAnyway') : (saveLabel ?? ti('inventory.action.save'))
      }
      onPrimary={() => save()}
      // Added from an order's search, the one item goes back to the order: no "Tambah lagi".
      secondary={
        form.adding && form.optionOf === null && name === undefined
          ? {
              label: ti('inventory.form.addAnother'),
              onPress: () => save(true),
              disabled: runner.busy,
              testID: `${testID}.another`,
            }
          : undefined
      }
      notice={savedNotice}
      onClearNotice={() => setSavedNotice(null)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <View style={styles.fields}>
        {onImportOlsera === undefined || !form.adding || form.optionOf !== null ? null : (
          <View style={styles.olsera}>
            <TextButton
              label={ti('inventory.olsera.open')}
              icon="attachment"
              edge="start"
              onPress={() => discard.requestLeave(onImportOlsera)}
              testID={`${testID}.olsera`}
            />
          </View>
        )}
        {form.optionOf === null ? null : (
          <Text style={styles.product} testID={`${testID}.product`}>
            {productName(form.optionOf)}
          </Text>
        )}
        {categories.length === 0 || form.categoryLocked ? null : (
          <View>
            <Text style={styles.label}>{ti('inventory.form.category')}</Text>
            <ChipRow testID={`${testID}.category`}>
              {categories.map((c) => (
                <ToggleChip
                  key={c.id}
                  label={c.name}
                  selected={c.id === draft.categoryId}
                  onToggle={() => form.pickCategory(c.id === draft.categoryId ? null : c.id)}
                  testID={`${testID}.category.${c.id}`}
                />
              ))}
            </ChipRow>
          </View>
        )}
        {(form.optionOf === null ? fields : fields.filter((f) => f.id === optionField?.id)).map(
          (field) =>
            field.id === optionField?.id ? (
              <View key={field.id}>
                <ChoiceChips
                  label={field.label}
                  options={form.optionChoices}
                  value={draft.values[field.id] ?? []}
                  onChange={(values) => set({ values: { ...draft.values, [field.id]: values } })}
                  multiple
                  addLabel={ti('inventory.form.otherValue')}
                  addFieldLabel={ti('inventory.form.newValue')}
                  maxLength={MAX_FIELD_VALUE}
                  testID={`${testID}.field.${field.id}`}
                />
                {form.optionOf === null ? (
                  <Text style={styles.hint}>
                    {ti('inventory.form.optionsHint', {
                      label: field.label.toLocaleLowerCase('id'),
                    })}
                  </Text>
                ) : null}
              </View>
            ) : (
              <FieldInput
                key={field.id}
                field={field}
                values={draft.values[field.id] ?? []}
                used={form.usedValues(field.id)}
                fits={draft.fits}
                onValues={(values) => set({ values: { ...draft.values, [field.id]: values } })}
                onFits={(fits) => set({ fits })}
                testID={`${testID}.field.${field.id}`}
              />
            ),
        )}
        {category === null ? (
          <ModelsField
            value={draft.fits}
            onChange={(fits) => set({ fits })}
            catalog={catalog}
            testID={`${testID}.fits`}
          />
        ) : null}
        {optionField === null ? null : form.options.length === 0 ? (
          <View style={styles.nameBox} testID={`${testID}.options`}>
            <Text style={form.tried ? styles.errorText : styles.namePending}>
              {ti('inventory.form.optionsEmpty', { label: optionField.label })}
            </Text>
          </View>
        ) : form.canCount ? (
          <View testID={`${testID}.options`}>
            <Text style={styles.label}>{ti('inventory.form.stock')}</Text>
            <View style={styles.optionRows}>
              {form.options.map((option) => (
                <QuantityStepper
                  key={option.value}
                  label={option.value}
                  value={option.stock}
                  onChange={(n) => form.setOptionStock(option.value, n)}
                  max={MAX_COUNTED_QTY}
                  decreaseLabel={ti('inventory.stepper.decrease')}
                  increaseLabel={ti('inventory.stepper.increase')}
                  testID={`${testID}.option.${option.value}`}
                />
              ))}
            </View>
          </View>
        ) : null}
        {form.optionOf !== null ? null : autoName ? (
          <View testID={`${testID}.autoName`}>
            <InlineAction
              action={
                <TextButton
                  label={ti('inventory.form.editName')}
                  icon="edit"
                  edge="end"
                  onPress={form.editName}
                  testID={`${testID}.editName`}
                />
              }
            >
              <Text style={styles.labelBeside}>{ti('inventory.form.autoName')}</Text>
            </InlineAction>
            <View style={styles.nameBox}>
              <Text
                style={nameMissing ? styles.namePending : styles.name}
                testID={`${testID}.autoName.text`}
              >
                {nameMissing ? ti('inventory.form.autoNameEmpty') : builtName}
              </Text>
            </View>
            {form.tried && nameMissing ? (
              <Text style={styles.error}>{ti('inventory.form.nameRequired')}</Text>
            ) : null}
          </View>
        ) : (
          <View>
            <TextInput
              label={ti(
                optionField === null ? 'inventory.form.name' : 'inventory.form.productName',
              )}
              placeholder={ti('inventory.form.namePlaceholder')}
              labelAction={
                !form.canAutoName ? undefined : (
                  <TextButton
                    label={ti('inventory.form.useAutoName')}
                    edge="end"
                    onPress={() => set({ nameAuto: true })}
                    testID={`${testID}.useAutoName`}
                  />
                )
              }
              value={draft.name}
              onChangeText={(text) => set({ name: text })}
              maxLength={MAX_PART_NAME}
              autoCorrect={false}
              errorMessage={
                form.tried && nameMissing ? ti('inventory.form.nameRequired') : undefined
              }
              testID={`${testID}.name`}
            />
          </View>
        )}
        {form.nameNote === null ? null : (
          <Text style={styles.warning} testID={`${testID}.nameUsed`}>
            {form.nameNote}
          </Text>
        )}
        {form.options.length === 0 || nameMissing ? null : (
          <View testID={`${testID}.newItems`}>
            <Text style={styles.label}>{ti('inventory.form.optionsNames')}</Text>
            <View style={styles.nameBox}>
              {form.options.map((option) => (
                <Text key={option.value} style={styles.name}>
                  {option.name}
                </Text>
              ))}
            </View>
          </View>
        )}
        <TextInput
          label={ti('inventory.form.code')}
          value={draft.code}
          onChangeText={(code) => set({ code })}
          maxLength={MAX_PART_CODE}
          autoCorrect={false}
          autoCapitalize="characters"
          testID={`${testID}.code`}
        />
        <View>
          <TextInput
            label={ti('inventory.form.barcode')}
            labelAction={
              runtime.scanCode === undefined ? undefined : (
                <TextButton
                  label={ti('inventory.form.scan')}
                  icon="scan"
                  edge="end"
                  onPress={() => void scan()}
                  testID={`${testID}.scan`}
                />
              )
            }
            value={draft.barcode}
            onChangeText={(barcode) => set({ barcode })}
            maxLength={MAX_BARCODE}
            autoCorrect={false}
            autoCapitalize="none"
            testID={`${testID}.barcode`}
          />
          {form.barcodeNote === null ? null : (
            <Text style={styles.hint} testID={`${testID}.barcodeUsed`}>
              {form.barcodeNote}
            </Text>
          )}
        </View>
        <ChoiceChips
          label={ti('inventory.form.tags')}
          options={form.usedValues(TAG_FACET)}
          value={draft.tags}
          onChange={(tags) => set({ tags })}
          multiple
          addLabel={ti('inventory.form.addTag')}
          addFieldLabel={ti('inventory.form.newTag')}
          maxLength={MAX_FIELD_VALUE}
          testID={`${testID}.tags`}
        />
        {form.canCount && optionField === null ? (
          <QuantityStepper
            label={ti('inventory.form.stock')}
            value={form.stock}
            onChange={form.setStock}
            max={MAX_COUNTED_QTY}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            testID={`${testID}.stock`}
          />
        ) : null}
        {form.price === null ? null : (
          <View>
            <TextInput
              label={ti('inventory.form.price')}
              prefix={tsales('sales.amount.currency')}
              value={groupedRupiah(form.price.digits)}
              onChangeText={(text) => {
                if (acceptsRupiahText(text, MAX_TYPED_PRICE)) form.price?.set(text);
              }}
              errorMessage={form.price.problem ?? undefined}
              keyboardType="number-pad"
              selectTextOnFocus
              testID={`${testID}.price`}
            />
          </View>
        )}
      </View>
    </FlowScreen>
  );
}

/** One of the category's fields: choices for a pick, a box for text, the phone picker for phones. */
function FieldInput({
  field,
  values,
  used,
  fits,
  onValues,
  onFits,
  testID,
}: {
  readonly field: CategoryField;
  readonly values: readonly string[];
  readonly used: readonly string[];
  readonly fits: readonly ItemFitRow[];
  readonly onValues: (values: readonly string[]) => void;
  readonly onFits: (fits: readonly ItemFitRow[]) => void;
  readonly testID: string;
}): React.JSX.Element {
  const catalog = useInventoryCatalog();
  switch (field.kind) {
    case 'phones':
      return (
        <ModelsField
          label={field.label}
          value={fits}
          onChange={onFits}
          catalog={catalog}
          testID={testID}
        />
      );
    case 'text':
      return (
        <TextInput
          label={field.label}
          value={values[0] ?? ''}
          onChangeText={(text) => onValues(text.trim() === '' ? [] : [text])}
          maxLength={MAX_FIELD_VALUE}
          autoCorrect={false}
          testID={testID}
        />
      );
    case 'one':
    case 'many':
      return (
        <ChoiceChips
          label={field.label}
          options={[...field.options, ...used]}
          value={values}
          onChange={onValues}
          multiple={field.kind === 'many'}
          addLabel={ti('inventory.form.otherValue')}
          addFieldLabel={ti('inventory.form.newValue')}
          maxLength={MAX_FIELD_VALUE}
          testID={testID}
        />
      );
  }
}

const styles = StyleSheet.create({
  olsera: { alignSelf: 'flex-start' },
  fields: { gap: space.lg },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  labelBeside: { ...type.caption, color: color.textMuted },
  nameBox: {
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  namePending: { ...type.bodySm, color: color.textMuted },
  error: { ...type.caption, color: color.danger, marginTop: space.xs },
  warning: { ...type.bodySm, color: color.warning },
  product: { ...type.heading, color: color.text },
  errorText: { ...type.bodySm, color: color.danger },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  optionRows: { gap: space.md },
});
