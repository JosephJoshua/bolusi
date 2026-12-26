/**
 * "Harga jual" on a Barang item on the phone: what each price category pays in this store, and the
 * step that changes one of the two price lists (`usePriceForm`, shared with the PC). The main owner
 * changes the business's list; a store owner sets what this store charges apart from it.
 */
import { formatMoney } from '@bolusi/i18n';
import { border, color, numeric, space, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';

import { costWarning } from '../cost-warning.js';
import { tsales } from '../i18n.js';
import {
  fieldNote,
  MAX_TYPED_PRICE,
  PRICE_EDIT_LABEL,
  PRICE_EDIT_TITLE,
  ofOption,
  priceEdits,
  priceNote,
  productPricesNote,
  useItemPrices,
  usePriceForm,
  type PriceLine,
  type PriceEdit,
} from '../item-prices.js';
import { useSalesRuntime } from '../runtime.js';

export interface ItemPricesProps {
  readonly itemId: string;
  /** Opens the step that changes one of the item's price lists, or an option's own price. */
  readonly onEdit: (edit: PriceEdit) => void;
  /** The item's average cost for people who may see it, else null: prices under it are flagged. */
  readonly cost: number | null;
  /** The prices are a product's, shared by its options: says so under the title. */
  readonly forProduct?: boolean | undefined;
  readonly onBack: () => void;
  readonly testID: string;
}

export function ItemPrices({
  itemId,
  onEdit,
  cost,
  forProduct = false,
  onBack,
  testID,
}: ItemPricesProps): React.JSX.Element {
  const runtime = useSalesRuntime();
  const [retry, setRetry] = useState(0);
  const prices = useItemPrices(itemId, retry);
  const id = `${testID}.prices`;
  return (
    <Section title={tsales('sales.prices.title')} testID={id}>
      <QueryView
        query={prices}
        onBack={onBack}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${id}.query`}
      >
        {(lines) => {
          const editors = priceEdits(runtime, forProduct, lines);
          return (
            <View>
              {forProduct ? (
                <Text style={styles.note} testID={`${id}.forProduct`}>
                  {productPricesNote(lines)}
                </Text>
              ) : null}
              {lines.map((line, index) => (
                <PriceRow
                  key={line.categoryId}
                  line={line}
                  cost={cost}
                  first={index === 0}
                  testID={id}
                />
              ))}
              {editors.length === 0 ? null : (
                // Three never fit one phone row: stacked, so they do not wrap 2+1.
                <View style={editors.length > 2 ? styles.actionsStacked : styles.actions}>
                  {editors.map((list) => (
                    <TextButton
                      key={list}
                      label={tsales(PRICE_EDIT_LABEL[list])}
                      edge="start"
                      onPress={() => onEdit(list)}
                      testID={`${id}.edit.${list}`}
                    />
                  ))}
                </View>
              )}
            </View>
          );
        }}
      </QueryView>
    </Section>
  );
}

function PriceRow({
  line,
  cost,
  first,
  testID,
}: {
  readonly line: PriceLine;
  readonly cost: number | null;
  readonly first: boolean;
  readonly testID: string;
}): React.JSX.Element {
  const note = priceNote(line);
  const warning = costWarning(line.price, cost);
  return (
    <View
      style={first ? styles.row : [styles.row, styles.divided]}
      testID={`${testID}.${line.categoryId}`}
    >
      <View style={styles.rowText}>
        <Text style={styles.name}>{line.name}</Text>
        {note === null ? null : <Text style={styles.note}>{note}</Text>}
        {warning === null ? null : (
          <Text style={styles.warning} testID={`${testID}.${line.categoryId}.belowCost`}>
            {warning}
          </Text>
        )}
      </View>
      <Text
        style={line.price === null ? styles.notSet : styles.price}
        testID={`${testID}.${line.categoryId}.price`}
      >
        {line.price === null ? tsales('sales.prices.notSet') : formatMoney(line.price)}
      </Text>
    </View>
  );
}

export interface PriceStepProps {
  readonly chrome: ScreenChrome;
  readonly itemId: string;
  /** The item's name, over the fields: the product's, for an option's own price. */
  readonly itemName: string;
  /** For an option's own price: the option's value (Hitam), said under the name. */
  readonly optionName?: string | undefined;
  /** The prices are a product's, shared by its options. */
  readonly forProduct?: boolean | undefined;
  readonly list: PriceEdit;
  /** The item's average cost for people who may see it, else null. */
  readonly cost: number | null;
  /** Saved (with the notice), or nothing changed (null). */
  readonly onDone: (notice: string | null) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** One of the item's price lists, a field per category. */
export function PriceStep({
  chrome,
  itemId,
  itemName,
  optionName,
  forProduct = false,
  list,
  cost,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: PriceStepProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const prices = useItemPrices(itemId, retry);
  const title = tsales(PRICE_EDIT_TITLE[list].title);
  const testID = 'sales.priceStep';
  if (prices.status !== 'ready') {
    return (
      <FlowScreen
        chrome={chrome}
        title={title}
        dirty={false}
        onBack={onCancel}
        busy={false}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        <QueryView
          query={prices}
          onBack={onCancel}
          onRetry={() => setRetry((n) => n + 1)}
          testID={`${testID}.query`}
        >
          {() => null}
        </QueryView>
      </FlowScreen>
    );
  }
  return (
    <PriceForm
      chrome={chrome}
      itemId={itemId}
      itemName={itemName}
      optionName={optionName}
      forProduct={forProduct}
      list={list}
      cost={cost}
      title={title}
      lines={prices.data}
      onDone={onDone}
      onCancel={onCancel}
      onRegisterDiscardGuard={onRegisterDiscardGuard}
    />
  );
}

function PriceForm({
  chrome,
  itemId,
  itemName,
  optionName,
  forProduct = false,
  list,
  cost,
  title,
  lines,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: Omit<PriceStepProps, 'itemId'> & {
  readonly itemId: string;
  readonly title: string;
  readonly lines: readonly PriceLine[];
}): React.JSX.Element {
  const form = usePriceForm(itemId, list, lines, cost);
  const testID = 'sales.priceStep';
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.prices.discard'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      help={tsales(PRICE_EDIT_TITLE[list].lead)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tsales('sales.prices.save')}
      onPrimary={() => form.save(onDone)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text
        style={forProduct || ofOption(list) ? styles.itemOfProduct : styles.item}
        testID={`${testID}.item`}
      >
        {itemName}
      </Text>
      {forProduct || ofOption(list) ? (
        <Text style={styles.productNote} testID={`${testID}.forProduct`}>
          {ofOption(list)
            ? tsales(
                list === 'option' ? 'sales.prices.optionOnly' : 'sales.prices.storeOptionOnly',
                { option: optionName ?? itemName },
              )
            : tsales('sales.prices.forProduct')}
        </Text>
      ) : null}
      <View style={styles.fields}>
        {form.rows.map((row) => (
          <View key={row.categoryId} style={styles.field}>
            <TextInput
              label={row.name}
              prefix={tsales('sales.amount.currency')}
              value={groupedRupiah(row.digits)}
              onChangeText={(text) => {
                if (acceptsRupiahText(text, MAX_TYPED_PRICE)) form.set(row.categoryId, text);
              }}
              errorMessage={row.problem ?? undefined}
              keyboardType="number-pad"
              selectTextOnFocus
              testID={`${testID}.${row.categoryId}`}
            />
            {row.belowCost === null ? null : (
              <Text style={styles.warning} testID={`${testID}.${row.categoryId}.belowCost`}>
                {row.belowCost}
              </Text>
            )}
            {fieldNote(row) === null ? null : (
              <Text style={styles.note} testID={`${testID}.${row.categoryId}.note`}>
                {fieldNote(row)}
              </Text>
            )}
          </View>
        ))}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xl, marginTop: space.sm },
  actionsStacked: { alignItems: 'flex-start', marginTop: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.sm,
  },
  divided: { borderTopWidth: border.hairline, borderTopColor: color.border },
  rowText: { flex: 1, gap: space.xs },
  name: { ...type.body, fontWeight: '600', color: color.text },
  note: { ...type.caption, color: color.textMuted },
  warning: { ...type.caption, color: color.warning },
  price: { ...type.body, fontWeight: '600', color: color.text, ...numeric, flexShrink: 0 },
  notSet: { ...type.body, color: color.textMuted, flexShrink: 0 },
  item: { ...type.heading, color: color.text, marginBottom: space.lg },
  itemOfProduct: { ...type.heading, color: color.text },
  productNote: {
    ...type.bodySm,
    color: color.textMuted,
    marginTop: space.xs,
    marginBottom: space.lg,
  },
  fields: { gap: space.lg },
  field: { gap: space.xs },
});
