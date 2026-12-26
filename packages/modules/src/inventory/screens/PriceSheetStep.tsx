/**
 * "Isi harga" and "Ubah harga" on the phone: many items' sell prices, one field each, for one price
 * category at a time. The rules are `usePriceSheet`'s, shared with the PC's sheet.
 */
import {
  Banner,
  border,
  color,
  SegmentedControl,
  size,
  Icon,
  space,
  Text,
  TextInput,
  type,
} from '@bolusi/ui';
import { amountDigits } from '@bolusi/i18n';
import { memo, useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_SELL_PRICE } from '../../sales/constants.js';
import { tsales } from '../../sales/i18n.js';
import { PRICE_EDIT_TITLE, type PriceList } from '../../sales/item-prices.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';
import { ti } from '../i18n.js';
import { usePriceSheet, type PricedItem } from '../price-sheet.js';

/** Items "Isi harga" takes at a time on the phone: a screen to finish, then the next ones. */
export const PHONE_SHEET_ITEMS = 30;

export interface PriceSheetStepProps {
  readonly chrome: ScreenChrome;
  readonly items: readonly PricedItem[];
  /** The items are the first of a longer list, to come back for. */
  readonly more: boolean;
  readonly list: PriceList;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function PriceSheetStep({
  chrome,
  items,
  more,
  list,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.priceSheet',
}: PriceSheetStepProps): React.JSX.Element {
  const sheet = usePriceSheet(items, list, onDone);
  const [picked, setPicked] = useState<string | null>(null);
  const { categories } = sheet;
  const shown = picked ?? categories[0]?.categoryId ?? null;
  const discard = useDiscardConfirm({
    dirty: sheet.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: ti('inventory.priceSheet.leaveMessage'),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const setRef = useRef(sheet.setPrice);
  setRef.current = sheet.setPrice;
  const set = useCallback((rowId: string, categoryId: string, text: string): void => {
    if (acceptsRupiahText(text, MAX_SELL_PRICE)) {
      setRef.current(rowId, categoryId, groupedRupiah(amountDigits(text)));
    }
  }, []);
  return (
    <FlowScreen
      chrome={
        sheet.left === null
          ? chrome
          : {
              ...chrome,
              banner: <Banner variant="danger" message={sheet.left} testID={`${testID}.left`} />,
            }
      }
      title={ti('inventory.priceSheet.title', { count: items.length })}
      help={tsales(PRICE_EDIT_TITLE[list].lead)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={
        sheet.changed === 0
          ? ti('inventory.priceSheet.save')
          : ti('inventory.priceSheet.saveCount', { count: sheet.changed })
      }
      onPrimary={() => void sheet.save()}
      primaryDisabled={sheet.changed === 0}
      question={
        sheet.doubtful === 0
          ? undefined
          : ti('inventory.priceSheet.doubtful', { count: sheet.doubtful })
      }
      busy={sheet.busy}
      // What the device refuses is said on its item.
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={sheet.query}
        onBack={onCancel}
        onRetry={sheet.retry}
        testID={`${testID}.query`}
      >
        {() => (
          <View>
            {more ? (
              <Text style={styles.more} testID={`${testID}.more`}>
                {ti('inventory.priceSheet.first', { count: items.length })}
              </Text>
            ) : null}
            {categories.length > 1 && shown !== null ? (
              <View style={styles.category}>
                <Text style={styles.categoryLabel}>{ti('inventory.priceSheet.category')}</Text>
                <SegmentedControl
                  options={categories.map((category) => ({
                    value: category.categoryId,
                    label: category.name,
                  }))}
                  value={shown}
                  onChange={setPicked}
                  size="compact"
                  layout={categories.length > 3 ? 'scroll' : 'fill'}
                  testID={`${testID}.category`}
                />
              </View>
            ) : null}
            {shown === null
              ? null
              : sheet.rows.map((row, index) => {
                  const read = sheet.read.get(row.id);
                  const problem = read?.problems[shown];
                  return (
                    <PriceField
                      key={row.id}
                      rowId={row.id}
                      categoryId={shown}
                      name={row.cells['name'] ?? ''}
                      cost={row.cells['cost'] ?? ''}
                      value={row.cells[shown] ?? ''}
                      emptyMeans={read?.emptyMeans[shown] ?? null}
                      error={
                        sheet.refused.get(row.id) ??
                        (problem?.tone === 'danger' ? problem.message : null)
                      }
                      warning={problem?.tone === 'warning' ? problem.message : null}
                      first={index === 0}
                      disabled={sheet.busy}
                      onChange={set}
                      testID={`${testID}.row.${String(index)}`}
                    />
                  );
                })}
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** One item: its name and cost, then its price; redrawn only when its own price changes. */
const PriceField = memo(function PriceField({
  rowId,
  categoryId,
  name,
  cost,
  value,
  emptyMeans,
  error,
  warning,
  first,
  disabled,
  onChange,
  testID,
}: {
  readonly rowId: string;
  readonly categoryId: string;
  readonly name: string;
  readonly cost: string;
  readonly value: string;
  readonly emptyMeans: number | null;
  readonly error: string | null;
  readonly warning: string | null;
  readonly first: boolean;
  readonly disabled: boolean;
  readonly onChange: (rowId: string, categoryId: string, text: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={first ? styles.row : [styles.row, styles.divided]} testID={testID}>
      <View style={styles.head}>
        <Text style={styles.name}>{name}</Text>
        {cost === '' ? null : (
          <Text style={styles.cost}>
            {ti('inventory.priceSheet.costIs', { amount: `Rp\u00a0${cost}` })}
          </Text>
        )}
      </View>
      <TextInput
        label={name}
        labelHidden
        prefix={tsales('sales.amount.currency')}
        value={value}
        onChangeText={(text) => onChange(rowId, categoryId, text)}
        placeholder={emptyMeans === null ? undefined : groupedRupiah(String(emptyMeans))}
        errorMessage={error ?? undefined}
        disabled={disabled}
        keyboardType="number-pad"
        selectTextOnFocus
        testID={`${testID}.price`}
      />
      {warning === null ? null : (
        <View style={styles.warning} testID={`${testID}.warning`}>
          <Icon name="warning" size={size.iconChip} color={color.warning} />
          <Text style={styles.warningText}>{warning}</Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  more: { ...type.bodySm, color: color.textMuted, marginBottom: space.md },
  category: { gap: space.xs, marginBottom: space.md },
  categoryLabel: { ...type.caption, color: color.textMuted },
  row: { paddingVertical: space.md, gap: space.sm },
  divided: { borderTopWidth: border.hairline, borderTopColor: color.border },
  head: { gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  cost: { ...type.bodySm, color: color.textMuted },
  warning: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  warningText: { ...type.bodySm, color: color.warning, flexShrink: 1 },
});
