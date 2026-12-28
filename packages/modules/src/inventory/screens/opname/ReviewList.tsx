/**
 * ReviewList — the opname's review on the phone: each part's count beside what the store should
 * have, the difference, and what it is worth for whoever may see costs. Parts typed from a paper
 * sheet that moved while it was out are flagged, and a part's Rusak pieces have a line of their own. While the opname is open, a tap picks counted parts
 * to send back for a recount.
 */
import { formatNumber, formatSignedMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  AppShell,
  BulkBar,
  Button,
  Chip,
  color,
  List,
  type ListState,
  numeric,
  SegmentedControl,
  space,
  Text,
  touch,
  type,
  NameLine,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ListDownloadButton } from '../../../screen-kit/screens/list-tools.js';
import { TickMark, type RowTick } from '../../../screen-kit/screens/ticking.js';
import type { ScreenChrome } from '../../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import type { OpnameReviewLine, OpnameRow } from '../../opname/queries.js';
import {
  REVIEW_FILTERS,
  openingReviewFilter,
  recountable,
  reviewLineKey,
  reviewFilterCount,
  reviewLinesShown,
  signedDifference,
  stockFigure,
  type ReviewFilter,
} from '../../opname/view.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { listDownload } from '../../../screen-kit/sheet.js';
import { opnameReviewSheet } from '../../sheets.js';

export interface ReviewListProps {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  readonly onBack: () => void;
  readonly onRecount: (itemIds: readonly string[]) => void;
  readonly testID?: string | undefined;
}

export function ReviewList({
  chrome,
  opname: initial,
  onBack,
  onRecount,
  testID = 'inventory.opname.review',
}: ReviewListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [reloadNonce, setReloadNonce] = useState(0);
  // Null until someone picks: then the review opens on what differs, or on every part.
  const [picking, setFilter] = useState<ReviewFilter | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const query = useInventoryQuery(
    async (rt) => (await rt.query('opnameReview', { opnameId: initial.id })).rows[0] ?? null,
    `opname.review:${initial.id}:${String(reloadNonce)}`,
  );
  const review = query.status === 'ready' ? query.data : null;
  const lines = useMemo(() => review?.lines ?? [], [review]);
  const opname = review?.opname ?? initial;
  const canRecount =
    (opname.stage === 'counting' || opname.stage === 'submitted') &&
    runtime.hasPermission(INVENTORY_PERMISSION.manageOpname);
  const sendable = useMemo(
    () => (canRecount ? recountable(lines, opname.stage) : []),
    [lines, canRecount, opname.stage],
  );
  const pickable = useMemo(() => new Set(sendable.map((line) => line.itemId)), [sendable]);
  const boxes = useMemo(() => new Set(sendable.map(reviewLineKey)), [sendable]);
  const filter = picking ?? openingReviewFilter(lines);
  const shown = useMemo(() => reviewLinesShown(lines, filter), [lines, filter]);
  const chosen = [...picked].filter((itemId) => pickable.has(itemId));
  const costs = review?.lossValue !== null && review?.lossValue !== undefined;

  const listState = useMemo((): ListState<OpnameReviewLine> => {
    if (query.status === 'loading') return { kind: 'loading' };
    if (query.status === 'unauthorized' || query.status === 'error') {
      return {
        kind: 'error',
        error: {
          title: ti('inventory.opname.loadFailed'),
          errorCode: query.status === 'error' ? query.code : 'PERMISSION_DENIED',
          detailsLabel: t('core.status.supportDetails'),
          retryLabel: t('core.action.retry'),
          onRetry: () => setReloadNonce((n) => n + 1),
        },
      };
    }
    return shown.length === 0
      ? { kind: 'empty', empty: { title: ti('inventory.opname.review.empty') } }
      : { kind: 'ready', items: shown };
  }, [query, shown]);

  const toggle = useCallback(
    (itemId: string) =>
      setPicked((before) => {
        const next = new Set(before);
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
        return next;
      }),
    [],
  );
  const anyPicked = chosen.length > 0;
  // A part is sent back whole; its box sits on each of its lines that may be, always in sight, so
  // the list needs no hint. Other lines keep the boxes' indent.
  const ticking = pickable.size > 0;
  const tickOf = useCallback(
    (line: OpnameReviewLine): RowTick =>
      !boxes.has(reviewLineKey(line))
        ? ticking
          ? 'none'
          : null
        : picked.has(line.itemId)
          ? 'on'
          : 'off',
    [boxes, picked, ticking],
  );
  const renderRow = useCallback(
    (line: OpnameReviewLine) => (
      <ReviewRow
        line={line}
        costs={costs}
        tick={tickOf(line)}
        onToggle={toggle}
        testID={`${testID}.line.${reviewLineKey(line)}`}
      />
    ),
    [costs, tickOf, toggle, testID],
  );

  return (
    <AppShell
      title={ti('inventory.opname.tab.review')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        anyPicked ? (
          <BulkBar
            countLabel={ti('inventory.opname.review.selected', { count: chosen.length })}
            clearLabel={t('core.bulk.clear')}
            onClear={() => setPicked(new Set())}
            testID={`${testID}.bulk`}
          >
            <Button
              label={ti('inventory.opname.review.recount')}
              onPress={() => {
                onRecount(chosen);
                setPicked(new Set());
              }}
              testID={`${testID}.recount`}
            />
          </BulkBar>
        ) : undefined
      }
      testID={testID}
    >
      <View style={styles.filters}>
        <View style={styles.filterStrip}>
          <SegmentedControl<ReviewFilter>
            options={REVIEW_FILTERS.map((value) => ({
              value,
              label: `${ti(`inventory.opname.review.filter.${value}`)} (${String(reviewFilterCount(lines, value))})`,
            }))}
            value={filter}
            onChange={setFilter}
            layout="scroll"
            size="compact"
            bleed
            testID={`${testID}.filter`}
          />
        </View>
        <ListDownloadButton
          download={
            review === null
              ? null
              : listDownload(opnameReviewSheet(opname, filter), () => Promise.resolve(shown))
          }
          narrowed={filter !== 'all'}
          testID={testID}
        />
      </View>
      <List
        key={filter}
        state={listState}
        keyExtractor={reviewLineKey}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

interface ReviewRowProps {
  readonly line: OpnameReviewLine;
  readonly costs: boolean;
  readonly tick: RowTick;
  readonly onToggle: (itemId: string) => void;
  readonly testID: string;
}

const ReviewRow = memo(function ReviewRow({
  line,
  costs,
  tick,
  onToggle,
  testID,
}: ReviewRowProps): React.JSX.Element {
  const value =
    costs && line.difference !== null && line.difference !== 0 && line.unitCost !== null
      ? formatSignedMoney(line.difference * line.unitCost)
      : null;
  const figures = [
    // A Rusak line says so where a stock line gives its stock.
    line.place === 'rusak'
      ? ti('inventory.opname.sheet.countedRusak', { count: stockFigure(line.expected) })
      : ti('inventory.opname.review.expectedShort', { count: stockFigure(line.expected) }),
    line.counted === null
      ? ti('inventory.opname.review.uncounted')
      : ti('inventory.opname.review.countedShort', { count: formatNumber(line.counted) }),
  ].join(' · ');
  // Each part wraps whole: a code never splits at its hyphen, nor a name between its words.
  const details = [
    line.code === null ? null : keepCodeWhole(line.code),
    line.countedByName === null ? null : line.countedByName.replace(/ /g, ' '),
  ].filter((part): part is string => part !== null);
  const body = (
    <>
      <TickMark tick={tick} testID={`${testID}.tick`} />
      <View style={styles.rowText}>
        <NameLine
          name={line.name}
          suffix={
            /* Its Rusak pieces: a line of their own, named so it never reads as the part twice. */
            line.place === 'rusak' ? (
              <Text style={styles.place}>{` · ${ti('inventory.opname.sheet.rusak')}`}</Text>
            ) : null
          }
          endAt="under"
          end={
            <View style={styles.end}>
              {line.difference === null ? null : (
                <>
                  <Text
                    style={[
                      styles.difference,
                      line.difference < 0
                        ? styles.loss
                        : line.difference === 0
                          ? styles.even
                          : null,
                    ]}
                    testID={`${testID}.difference`}
                  >
                    {signedDifference(line.difference)}
                  </Text>
                  <Text style={styles.caption}>{ti('inventory.opname.review.col.difference')}</Text>
                </>
              )}
              {value === null ? null : <Text style={styles.value}>{value}</Text>}
            </View>
          }
        >
          <Text style={styles.figures}>{figures}</Text>
          {details.length === 0 ? null : <Text style={styles.meta}>{details.join(' · ')}</Text>}
        </NameLine>
        {line.recountPending || line.sameCounter || line.movedWhileCounted !== 0 ? (
          <View style={styles.chips}>
            {line.recountPending ? (
              <Chip
                label={ti('inventory.opname.review.recountPending')}
                icon="retry"
                tone="warning"
              />
            ) : null}
            {line.sameCounter ? (
              <Chip
                label={ti('inventory.opname.review.sameCounter')}
                icon="customer"
                tone="warning"
                testID={`${testID}.sameCounter`}
              />
            ) : null}
            {line.movedWhileCounted === 0 ? null : (
              <Chip
                label={ti('inventory.opname.review.changed')}
                icon="warning"
                tone="warning"
                testID={`${testID}.changed`}
              />
            )}
          </View>
        ) : null}
        {line.movedWhileCounted === 0 ? null : (
          <Text style={styles.meta}>
            {ti('inventory.opname.review.changedHint', {
              count: signedDifference(line.movedWhileCounted),
            })}
          </Text>
        )}
      </View>
    </>
  );
  if (tick === null || tick === 'none') {
    return (
      <View style={styles.row} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: tick === 'on' }}
      accessibilityLabel={ti('inventory.opname.review.select', { name: line.name })}
      onPress={() => onToggle(line.itemId)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed
            ? color.surfaceAlt
            : tick === 'on'
              ? color.infoBg
              : color.surface,
        },
      ]}
    >
      {body}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginBottom: space.xs },
  filterStrip: { flex: 1, minWidth: 0 },
  row: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  rowText: { flex: 1, gap: space.xs },
  meta: { ...type.bodySm, color: color.textMuted },
  figures: { ...type.bodySm, color: color.text, ...numeric },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  end: { alignItems: 'flex-end', gap: space.xs },
  difference: { ...type.heading, color: color.text, ...numeric },
  loss: { color: color.danger },
  even: { color: color.textMuted },
  value: { ...type.bodySm, color: color.textMuted, ...numeric },
  caption: { ...type.caption, color: color.textMuted },
  place: { color: color.warning },
});
