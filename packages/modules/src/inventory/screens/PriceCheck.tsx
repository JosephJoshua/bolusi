/**
 * "Cek harga" in Barang on the phone: type a name or a phone, see each product's price in the
 * category picked (Umum unless another is), the other categories under it, and the stock: a
 * product's colours each with their own. Read only; nothing here changes stock or prices.
 */
import { t, translateErrorCode, formatMoney } from '@bolusi/i18n';
import {
  AppShell,
  color,
  List,
  type ListState,
  numeric,
  SegmentedControl,
  space,
  Text,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import { memo, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useSettledValue } from '../../screen-kit/index.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import { usePriceCheck, type CheckedProduct } from '../price-check.js';
import { ConsignedMark } from './ConsignedMark.js';

export interface PriceCheckProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly testID?: string | undefined;
}

export function PriceCheck({
  chrome,
  place,
  testID = 'inventory.priceCheck',
}: PriceCheckProps): React.JSX.Element {
  const [text, setText] = useState('');
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const [paging, setPaging] = useState({ key: '', pages: 1 });
  const pages = paging.key === searchText ? paging.pages : 1;
  const [marked, setMarked] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const check = usePriceCheck(searchText, pages, marked, retry);
  const shown = marked ?? check.categories[0]?.id ?? null;

  const state = useMemo((): ListState<CheckedProduct> => {
    const query = check.query;
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            backLabel: t('sync.status.screenTitle'),
            onBack: place.onOpenSyncStatus,
          },
        };
      case 'error':
        return {
          kind: 'error',
          error: {
            title: translateErrorCode(query.code),
            errorCode: query.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: () => setRetry((n) => n + 1),
          },
        };
      case 'ready':
        if (query.data.length === 0) {
          return {
            kind: 'empty',
            empty:
              searchText === ''
                ? { title: ti('inventory.list.emptyTitle') }
                : { title: ti('inventory.list.noMatches') },
          };
        }
        return { kind: 'ready', items: query.data };
    }
  }, [check.query, searchText, place.onOpenSyncStatus]);

  return (
    <AppShell title={place.title} syncChip={chrome.syncChip} avatar={chrome.avatar} testID={testID}>
      {place.sections}
      <View style={styles.tools}>
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={ti('inventory.priceCheck.search')}
          clearLabel={ti('inventory.list.clearSearch')}
          actions={[]}
          // A lookup at the counter; the items and their prices download from Barang.
          download={null}
          narrowed={false}
          testID={testID}
        />
        {check.categories.length > 1 && shown !== null ? (
          <View style={styles.marked}>
            <Text style={styles.markedLabel}>{ti('inventory.priceCheck.priceFor')}</Text>
            <SegmentedControl
              options={check.categories.map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              value={shown}
              onChange={setMarked}
              size="compact"
              layout={check.categories.length > 3 ? 'scroll' : 'fill'}
              testID={`${testID}.marked`}
            />
          </View>
        ) : null}
      </View>
      <List
        key={searchText}
        state={state}
        keyExtractor={(product) => product.key}
        onEndReached={
          check.hasMore ? () => setPaging({ key: searchText, pages: pages + 1 }) : undefined
        }
        renderRow={(product) => (
          <PriceRow product={product} marked={shown} testID={`${testID}.row.${product.key}`} />
        )}
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

/**
 * One product: its name with the picked category's price beside it, then what it fits, the other
 * categories' prices in a line under it, and the stock (each colour's, for a product with options).
 */
const PriceRow = memo(function PriceRow({
  product,
  marked,
  testID,
}: {
  readonly product: CheckedProduct;
  readonly marked: string | null;
  readonly testID: string;
}): React.JSX.Element {
  const details = [product.code, product.fits].filter((s) => s !== null && s !== '').join(' · ');
  const main = product.prices?.find((price) => price.categoryId === marked) ?? null;
  const others = (product.prices ?? []).filter((price) => price.categoryId !== marked);
  const money = (price: number | null): string =>
    price === null ? ti('inventory.priceCheck.noPrice') : formatMoney(price);
  const stockTone = (onHand: number) =>
    onHand < 0 ? styles.below : onHand === 0 ? styles.out : styles.count;
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.top}>
        <View style={styles.names}>
          <ValueText lines={3} style={styles.name}>
            {product.name}
          </ValueText>
          {product.consigned ? <ConsignedMark testID={`${testID}.consigned`} /> : null}
        </View>
        {main === null ? null : (
          <View style={styles.main} testID={`${testID}.price.marked`}>
            <Text style={[styles.amount, main.price === null ? styles.amountNone : null]}>
              {money(main.price)}
            </Text>
            <Text style={styles.mainName}>{main.name}</Text>
          </View>
        )}
      </View>
      {/* Only the name sits beside the price: the lines under it take the row's whole width. */}
      {details === '' ? null : (
        <ValueText lines={2} style={styles.details}>
          {details}
        </ValueText>
      )}
      {others.length === 0 ? null : (
        <Text style={styles.others} testID={`${testID}.others`}>
          {/* Each tier stays with its amount: the line breaks only between tiers. */}
          {others.map((price) => `${price.name}\u00a0${money(price.price)}`).join('\u00a0· ')}
        </Text>
      )}
      <Text
        style={styles.stock}
        testID={`${testID}.${product.options === null ? 'stock' : 'options'}`}
      >
        {product.onHand === null ? (
          <Text style={styles.stockLabel}>{ti('inventory.category.service')}</Text>
        ) : (
          <Text style={styles.stockLabel}>{ti('inventory.list.stock')} </Text>
        )}
        {product.onHand === null ? null : product.options === null ? (
          <Text style={stockTone(product.onHand)}>{stockText(product.onHand)}</Text>
        ) : (
          product.options.map((option, index) => (
            <Text key={option.id}>
              {index === 0 ? '' : ' · '}
              <Text style={option.onHand <= 0 ? styles.out : null}>{option.label} </Text>
              <Text style={stockTone(option.onHand)}>{stockText(option.onHand)}</Text>
              {option.ownPrice === null ? '' : ` (${formatMoney(option.ownPrice)})`}
            </Text>
          ))
        )}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm, gap: space.sm },
  marked: { gap: space.xs },
  markedLabel: { ...type.caption, color: color.textMuted },
  row: {
    minHeight: touch.rowMin,
    gap: space.xs,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  names: { flex: 1, gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  details: { ...type.bodySm, color: color.textMuted },
  main: { alignItems: 'flex-end', flexShrink: 0 },
  amount: { ...type.heading, color: color.text, ...numeric, textAlign: 'right' },
  amountNone: { ...type.bodySm, color: color.textMuted },
  // Which price it is, for when the choice above has scrolled away: muted, since it opens nothing.
  mainName: { ...type.caption, color: color.textMuted, textAlign: 'right' },
  others: { ...type.bodySm, color: color.textMuted, ...numeric },
  stock: { ...type.bodySm, color: color.text, ...numeric },
  stockLabel: { color: color.textMuted },
  count: { fontWeight: '700', color: color.text },
  out: { color: color.textMuted },
  below: { fontWeight: '700', color: color.danger },
});
