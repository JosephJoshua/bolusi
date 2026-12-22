/**
 * PriceList — the business's repair prices with what this store charges, phone first: typing ranks
 * every row by how well its phones match ("redmi not 10" finds the Redmi Note 10), and one row of
 * chips narrows it to a repair type. The counter answers "berapa ganti LCD A12?" from here without
 * starting an intake. The owner adds and changes rows from the same list.
 */
import { formatMoney, t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  color,
  List,
  type ListState,
  numeric,
  SegmentedControl,
  space,
  Text,
  TextButton,
  touch,
  type,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useSettledValue } from '../../screen-kit/index.js';
import { ListSearchBar, NO_ACTIONS } from '../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import {
  priceAbilities,
  priceModelsText,
  priceGradeLabel,
  priceTitle,
  priceTypeLabel,
  usePriceGrades,
  usePriceTypes,
  type PriceType,
} from '../price-list.js';
import { MAX_PRICE_PAGE, type PriceRow } from '../prices.queries.js';
import { usePriceGaps } from '../price-gaps.js';
import { checksMargins, usePriceMargin } from '../price-margins.js';
import { useRepairQuery, useRepairRuntime } from '../runtime.js';
import { priceDownload } from '../sheets.js';

const PAGE = 50;
/** The type row's choice for every type; no repair type id is empty. */
const ALL = '';

export interface PriceListProps {
  readonly chrome: ScreenChrome;
  /** The Servisan place's title and the switch to its other section. */
  readonly place: PlaceHeader;
  /** What the last save did ("Harga Ganti LCD · Ori disimpan."); null for nothing to say. */
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  readonly onOpenPrice: (row: PriceRow) => void;
  readonly onAddPrice: () => void;
  /** Opens "Belum ada harga", for whoever changes the list. */
  readonly onGaps?: (() => void) | undefined;
  /** Opens "Isi dari foto", where this person on this device may fill the list from a photo. */
  readonly onRead?: (() => void) | undefined;
  /** Prices read from a photo and not saved yet, said on the way back to them. */
  readonly readWaiting?: number | undefined;
  /** Opens the owner's minimum margin; shown only to whoever sets it. */
  readonly onMargin?: (() => void) | undefined;
  /** Changes every price the list shows now at once (whoever may change the list). */
  readonly onAdjust?: ((filter: { text: string; repairType: string | null }) => void) | undefined;
  /** The search and repair type to open on: the ones left behind for a step that came back. */
  readonly initialFilter?:
    { readonly text: string; readonly repairType: string | null } | undefined;
  readonly testID?: string | undefined;
}

interface LoadedPrices {
  readonly rows: readonly PriceRow[];
  readonly hasMore: boolean;
}

export function PriceList({
  chrome,
  place,
  notice = null,
  onClearNotice,
  onOpenPrice,
  onAddPrice,
  onGaps,
  onRead,
  readWaiting = 0,
  onMargin,
  onAdjust,
  initialFilter,
  testID = 'repair.prices',
}: PriceListProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => priceAbilities(runtime.hasPermission), [runtime]);
  const types = usePriceTypes(can.edit ? 'business' : 'store');
  const grades = usePriceGrades();
  const gaps = usePriceGaps(types);
  const margin = usePriceMargin();
  const setsMargin = checksMargins(runtime.hasPermission);
  const [text, setText] = useState(initialFilter?.text ?? '');
  const [repairType, setRepairType] = useState<string | null>(initialFilter?.repairType ?? null);
  const [pages, setPages] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const typed = text.trim();
  const settledText = useSettledValue(typed);
  const searchText = typed === '' ? '' : settledText;

  const query = useRepairQuery<LoadedPrices>(
    async (rt) => {
      // Every page scrolled to, re-read on each refresh so the live list stays whole.
      let rows: PriceRow[] = [];
      let next: string | null = '0';
      for (let n = 0; n < pages && next !== null; n += 1) {
        const page: { readonly rows: readonly PriceRow[]; readonly nextCursor: string | null } =
          await rt.query('priceList', {
            storeOnly: !can.edit,
            text: searchText,
            repairType,
            offset: Number(next),
            limit: PAGE,
          });
        rows = [...rows, ...page.rows];
        next = page.nextCursor;
      }
      return { rows, hasMore: next !== null };
    },
    `prices:${searchText}:${repairType ?? ''}:${String(pages)}:${String(reloadNonce)}`,
  );

  const narrowed = searchText !== '' || repairType !== null;
  const listState = useMemo((): ListState<PriceRow> => {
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
            onRetry: () => setReloadNonce((current) => current + 1),
          },
        };
      case 'ready':
        if (query.data.rows.length === 0) {
          return {
            kind: 'empty',
            empty: narrowed
              ? { title: tn('repair.prices.noMatches') }
              : {
                  title: tn('repair.prices.empty'),
                  hint: tn(can.edit ? 'repair.prices.emptyOwnerHint' : 'repair.prices.emptyHint'),
                },
          };
        }
        return { kind: 'ready', items: query.data.rows };
    }
  }, [query, narrowed, can.edit, place.onOpenSyncStatus]);

  const loaded = query.status === 'ready' ? query.data : null;
  const opens = can.edit || can.store;
  const openRef = useRef(onOpenPrice);
  openRef.current = onOpenPrice;
  const open = useCallback((row: PriceRow) => openRef.current(row), []);
  const renderRow = useCallback(
    (row: PriceRow) => (
      <PriceListRow
        row={row}
        types={types}
        grades={grades?.all ?? null}
        graded={(grades?.forType(row.repairType).length ?? 0) > 0}
        showsStore={can.store}
        typeShown={repairType !== null}
        onOpen={opens ? open : undefined}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [types, grades, can.store, repairType, opens, open, testID],
  );

  const showsMargin = onMargin !== undefined && setsMargin && margin !== undefined;
  const showsAdjust =
    onAdjust !== undefined && (can.edit || can.store) && (loaded?.rows.length ?? 0) > 0;

  const pick = (id: string | null): void => {
    setPages(1);
    setRepairType(id);
  };

  return (
    <AppShell
      title={place.title}
      titleVariant="root"
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      bottomAction={
        can.edit ? (
          <Button label={tn('repair.prices.add')} onPress={onAddPrice} testID={`${testID}.add`} />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      {onGaps === undefined || gaps === null || gaps.length === 0 || narrowed ? null : (
        <View style={styles.gaps}>
          <Banner
            variant="info"
            message={tn('repair.prices.gaps.banner', { count: gaps.length })}
            actionLabel={tn('repair.prices.gaps.view')}
            onAction={onGaps}
            testID={`${testID}.gaps`}
          />
        </View>
      )}
      {onRead === undefined || readWaiting === 0 ? null : (
        <View style={styles.gaps}>
          <Banner
            variant="info"
            message={tn('repair.prices.read.waitingBanner', { count: readWaiting })}
            actionLabel={tn('repair.prices.gaps.view')}
            onAction={onRead}
            testID={`${testID}.readWaiting`}
          />
        </View>
      )}
      <ListSearchBar
        placeholder={tn('repair.prices.searchHint')}
        clearLabel={tn('repair.board.clearSearch')}
        value={text}
        onChangeText={(next) => {
          setPages(1);
          setText(next);
        }}
        actions={NO_ACTIONS}
        download={
          types === null || grades === null
            ? null
            : priceDownload(
                async () =>
                  (
                    await runtime.query('priceList', {
                      storeOnly: !can.edit,
                      text: searchText,
                      repairType,
                      limit: MAX_PRICE_PAGE,
                    })
                  ).rows,
                repairType,
                types,
                grades.all,
              )
        }
        narrowed={searchText !== ''}
        testID={testID}
      />
      {types === null || types.length === 0 ? null : (
        <View style={styles.chips}>
          <SegmentedControl
            options={[
              { value: ALL, label: tn('repair.prices.allTypes') },
              ...types.map((type) => ({ value: type.id, label: type.label })),
            ]}
            value={repairType ?? ALL}
            onChange={(value) => pick(value === ALL ? null : value)}
            // One compact row that scrolls sideways to the screen edges, as the board's queues do.
            layout="scroll"
            size="compact"
            bleed
            testID={`${testID}.type`}
          />
        </View>
      )}
      {!showsMargin && !showsAdjust && onRead === undefined ? null : (
        <View style={styles.adjust}>
          {!showsMargin ? null : (
            // The owner's minimum margin, beside the other change to every price.
            <TextButton
              label={
                margin === null
                  ? tn('repair.prices.margin.title')
                  : `${tn('repair.prices.margin.title')} ${tn('repair.prices.margin.value', { percent: margin })}`
              }
              onPress={onMargin}
              testID={`${testID}.margin`}
            />
          )}
          <View style={styles.adjustEnd}>
            {onRead === undefined ? null : (
              <TextButton
                label={tn('repair.prices.read.action')}
                icon="camera"
                onPress={onRead}
                testID={`${testID}.read`}
              />
            )}
            {!showsAdjust ? null : (
              <TextButton
                label={tn('repair.prices.adjust.action')}
                onPress={() => onAdjust({ text: searchText, repairType })}
                testID={`${testID}.adjust`}
              />
            )}
          </View>
        </View>
      )}
      <List
        key={`${searchText}:${repairType ?? ''}`}
        state={listState}
        keyExtractor={(row) => row.id}
        onEndReached={loaded?.hasMore === true ? () => setPages((n) => n + 1) : undefined}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

interface PriceListRowProps {
  readonly row: PriceRow;
  readonly types: readonly PriceType[] | null;
  readonly grades: readonly PriceType[] | null;
  /** The row's repair is done in grades: a row that names none says it is for any of them. */
  readonly graded: boolean;
  /** The person sets this store's prices: a row priced apart says so. */
  readonly showsStore: boolean;
  /** The list is narrowed to this row's repair type, so the row names only the grade. */
  readonly typeShown: boolean;
  /** Absent for whoever only reads the list: the row is then not a button. */
  readonly onOpen: ((row: PriceRow) => void) | undefined;
  readonly testID: string;
}

/** One row: the repair and grade, the phones it covers, and what this store charges. */
const PriceListRow = memo(function PriceListRow({
  row,
  types,
  grades,
  graded,
  showsStore,
  typeShown,
  onOpen,
  testID,
}: PriceListRowProps): React.JSX.Element {
  const gradeLabel =
    priceGradeLabel(grades, row.grade) ?? (graded ? tn('repair.prices.noGrade') : null);
  const title = priceTitle(priceTypeLabel(types, row.repairType), gradeLabel);
  // Narrowed to one repair, its name on every row is noise: the grade is what tells rows apart.
  const what = typeShown ? (gradeLabel ?? '') : title;
  const models = priceModelsText(row.models);
  const storePriced = showsStore && row.storeAmount !== null;
  // The phones the counter looks for get the row's whole width; the repair and its price share
  // the line under them, so a long list of phones never squeezes the price.
  const price = (
    <View style={styles.amount}>
      <Text style={styles.price} testID={`${testID}.amount`}>
        {formatMoney(row.amount)}
      </Text>
      {storePriced ? (
        <Text style={styles.priceNote} testID={`${testID}.storePrice`}>
          {tn('repair.prices.storePriced')}
        </Text>
      ) : null}
    </View>
  );
  // Nothing to say under the phones (one repair shown, no grade): the price joins their line.
  const body =
    what === '' ? (
      <View style={styles.priceLine}>
        <Text style={[styles.models, styles.grow]}>{models}</Text>
        {price}
      </View>
    ) : (
      <>
        <Text style={styles.models}>{models}</Text>
        <View style={styles.priceLine}>
          <Text style={styles.what}>{what}</Text>
          {price}
        </View>
      </>
    );
  const label = [models, title, formatMoney(row.amount)].join(', ');
  if (onOpen === undefined) {
    return (
      <View style={styles.row} accessible accessibilityLabel={label} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onOpen(row)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      {body}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  chips: { marginBottom: space.xs },
  gaps: { marginBottom: space.sm },
  adjust: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: space.xs,
    marginHorizontal: -space.sm,
  },
  adjustEnd: { flexGrow: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
  row: {
    minHeight: touch.rowMin,
    gap: space.xs,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
  },
  models: { ...type.bodyBold, color: color.text },
  priceLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  what: { ...type.bodySm, color: color.textMuted, flex: 1 },
  grow: { flex: 1 },
  amount: { alignItems: 'flex-end', flexShrink: 0 },
  price: { ...type.bodyBold, color: color.text, ...numeric },
  priceNote: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
