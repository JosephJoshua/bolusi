/**
 * Gaji on a phone: the store's people with this month's pay and their kasbon. Pressing someone opens
 * their pay (PayScreens.tsx).
 */
import { formatMoney, joinFactsWhole, t, translateErrorCode } from '@bolusi/i18n';
import {
  Amount,
  AppShell,
  Banner,
  Button,
  Chip,
  CoachedPressable,
  color,
  Icon,
  InlineAction,
  List,
  space,
  Text,
  TextButton,
  touch,
  type,
  type ListState,
  size,
  ValueText,
  useViewport,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ListDownloadButton } from '../../screen-kit/screens/list-tools.js';
import { type PlaceHeader, type ScreenChrome } from '../../screen-kit/screens/views.js';

import {
  otherMonth,
  storeRatesOf,
  usePayBoard,
  type PayAbilities,
  type PayBoard,
  type PayRow,
  type StoreRates,
} from '../forms.js';
import { tpay } from '../i18n.js';
import {
  monthDuesLine,
  monthText,
  payLine,
  payParts,
  storeCommissionLines,
  takeHome,
  thrLine,
  thrUnset,
  kasbonBoardLine,
} from '../statement-view.js';
import type { BpjsSettingRow } from '../queries.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { paySheet } from '../sheets.js';

// ── the people ─────────────────────────────────────────────────────────────────────────────────

export interface PayListProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly onOpenPerson: (userId: string) => void;
  readonly onGiveKasbon: () => void;
  /** The store's commission, and the main owner's way on to BPJS and PPh 21; null for others. */
  readonly onSetCommission: (current: StoreRates, bpjs: BpjsSettingRow | null) => void;
  /** The main owner's BPJS setting for the whole business. */
  readonly onSetBpjs: (current: BpjsSettingRow) => void;
  /** Someone's holiday for their THR, never chosen yet. */
  readonly onSetThr: (row: PayRow) => void;
  /** Said at the top once a task is done; pressing it clears it. */
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  readonly selectedId?: string | null | undefined;
  readonly testID?: string | undefined;
}

export function PayList({
  chrome,
  place,
  now,
  onOpenPerson,
  onGiveKasbon,
  onSetCommission,
  onSetBpjs,
  onSetThr,
  notice,
  onClearNotice,
  selectedId = null,
  testID = 'pay.list',
}: PayListProps): React.JSX.Element {
  const large = useViewport().textScale > 1.15;
  const { board, can } = usePayBoard(now);
  const [, setReload] = useState(0);

  const listState = useMemo((): ListState<PayRow> => {
    switch (board.status) {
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
            title: translateErrorCode(board.code),
            errorCode: board.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: () => setReload((n) => n + 1),
          },
        };
      case 'ready':
        return board.data.rows.length === 0
          ? {
              kind: 'empty',
              empty: { title: tpay('pay.board.empty'), hint: tpay('pay.board.emptyBody') },
            }
          : { kind: 'ready', items: board.data.rows };
    }
  }, [board, place.onOpenSyncStatus]);

  const ready = board.status === 'ready' ? board.data : null;
  const [ordinaryRate, installRate] = ready === null ? ['', null] : storeCommissionLines(ready);
  const unset = ready === null ? null : thrUnset(ready, can);
  const month = ready?.month ?? '';
  const openRef = useRef(onOpenPerson);
  openRef.current = onOpenPerson;
  const open = useCallback((id: string) => openRef.current(id), []);
  const renderRow = useCallback(
    (row: PayRow) => (
      <PayListRow
        row={row}
        can={can}
        selected={row.person.id === selectedId}
        onOpen={open}
        month={can.view ? otherMonth(month, row) : null}
        testID={`${testID}.row.${row.person.id}`}
      />
    ),
    [can, month, open, selectedId, testID],
  );

  return (
    <AppShell
      title={place.title}
      titleVariant="root"
      onBack={place.onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        can.givesKasbon ? (
          <Button
            label={tpay('pay.board.giveKasbon')}
            // The list's own action; beside an open person, that person's step leads instead.
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onGiveKasbon}
            testID={`${testID}.giveKasbon`}
          />
        ) : undefined
      }
      banner={
        notice === null || notice === undefined ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      testID={testID}
    >
      {place.sections}
      <List
        state={listState}
        keyExtractor={(row) => row.person.id}
        renderRow={renderRow}
        edgeToEdge
        // The month and its column label scroll with the rows, so a row half under them is never
        // read as the month's figures.
        header={
          ready !== null && can.view ? (
            <View style={styles.header}>
              <InlineAction
                action={
                  can.manage ? (
                    // A TextButton's padding is hit area: its text ends on the content's right edge.
                    <View style={styles.rateAction}>
                      <TextButton
                        label={t('core.action.edit')}
                        accessibilityLabel={tpay('pay.board.setCommission')}
                        onPress={() =>
                          onSetCommission(storeRatesOf(ready), can.bpjs ? ready.bpjs : null)
                        }
                        testID={`${testID}.setCommission`}
                      />
                    </View>
                  ) : null
                }
              >
                <Text style={styles.rateText}>{ordinaryRate}</Text>
              </InlineAction>
              {installRate === null ? null : <Text style={styles.rateText}>{installRate}</Text>}
              <BpjsLine
                board={ready}
                onSet={can.bpjs && ready.bpjs !== null ? () => onSetBpjs(ready.bpjs!) : undefined}
                testID={`${testID}.bpjs`}
              />
              {unset === null ? null : (
                <InlineAction
                  action={
                    <View style={styles.rateAction}>
                      <TextButton
                        label={tpay('pay.thr.setShort')}
                        onPress={() => onSetThr(unset.first)}
                        testID={`${testID}.setThr`}
                      />
                    </View>
                  }
                >
                  <Text style={styles.rateText} testID={`${testID}.thrUnset`}>
                    {unset.line}
                  </Text>
                </InlineAction>
              )}
              <View style={styles.headTop}>
                <Text style={styles.month}>
                  {tpay('pay.board.heading', { month: monthText(ready.month) })}
                </Text>
                <ListDownloadButton
                  download={listDownload(
                    paySheet(ready.month, can, {
                      bpjsOn: ready.bpjs?.on === true,
                      taxOn: ready.taxOn,
                    }),
                    () => Promise.resolve(ready.rows),
                  )}
                  narrowed={false}
                  testID={testID}
                />
                <Text style={[styles.column, large ? styles.columnUnder : null]}>
                  {tpay('pay.board.toPay')}
                </Text>
              </View>
            </View>
          ) : null
        }
        testID={`${testID}.rows`}
      />
    </AppShell>
  );
}

/**
 * The month's BPJS and PPh 21 to pay over, and the main owner's way to change them; nothing while
 * there is none. Turned on from "Atur komisi toko".
 */
function BpjsLine({
  board,
  onSet,
  testID,
}: {
  readonly board: PayBoard;
  readonly onSet: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const line = monthDuesLine(board);
  if (line === null) return null;
  return (
    <InlineAction
      action={
        onSet === undefined ? null : (
          <View style={styles.rateAction}>
            <TextButton
              label={t('core.action.edit')}
              accessibilityLabel={tpay('pay.bpjs.setLink')}
              onPress={onSet}
              testID={`${testID}.set`}
            />
          </View>
        )
      }
    >
      <Text style={styles.rateText} testID={testID}>
        {line}
      </Text>
    </InlineAction>
  );
}

const PayListRow = memo(function PayListRow({
  row,
  can,
  selected,
  onOpen,
  month,
  testID,
}: {
  readonly row: PayRow;
  readonly can: PayAbilities;
  readonly selected: boolean;
  readonly onOpen: (userId: string) => void;
  /** Its month, named when it is not the one the list is open on. */
  readonly month: string | null;
  readonly testID: string;
}): React.JSX.Element {
  const pay = payLine(row);
  // Salary and commission as separate pieces, so a narrow row wraps between them, never inside one.
  const parts = [...(month === null ? [] : [monthText(month)]), ...payParts(row)];
  const kasbon =
    row.kasbon === null
      ? null
      : (kasbonBoardLine(row.kasbon.balance) ?? (can.view ? null : tpay('pay.board.noKasbon')));
  const asked = row.asked > 0 ? tpay('pay.board.asked', { amount: formatMoney(row.asked) }) : null;
  const refused = row.asked === 0 && row.refused ? tpay('pay.board.refusedChip') : null;
  const thr = can.view ? thrLine(row.thrDue) : null;
  const amount = can.view ? takeHome(row) : null;
  const paid = can.view && row.paidThisMonth ? tpay('pay.board.paid') : null;
  // Gone from the store, still listed while their last pay or kasbon is settled.
  const former = row.former ? tpay('pay.board.former') : null;
  return (
    <CoachedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[
        row.person.name,
        former,
        month === null ? null : monthText(month),
        paid,
        amount === null ? null : `${tpay('pay.board.toPay')} ${formatMoney(amount)}`,
        pay,
        kasbon,
        thr,
        asked,
        refused,
      ]
        .filter((part) => part !== null)
        .join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.person.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.rowTop}>
        {/* Someone who left is marked beside their name; the chip wraps under a long one. */}
        <View style={styles.nameLine}>
          <ValueText lines={2} style={styles.name}>
            {row.person.name}
          </ValueText>
          {former === null ? null : (
            <Chip label={former} icon="former" testID={`${testID}.former`} />
          )}
        </View>
        {amount === null ? null : <Amount value={amount} testID={`${testID}.toPay`} />}
      </View>
      {/* One line of facts, dot between, each kept whole: a narrow row wraps between them. */}
      {parts.length === 0 && kasbon === null ? null : (
        <Text style={styles.meta} testID={`${testID}.facts`}>
          {joinFactsWhole([...parts, ...(kasbon === null ? [] : [kasbon])])}
        </Text>
      )}
      {paid === null ? null : (
        <View style={styles.chipRow}>
          <Chip label={paid} icon="check" tone="success" />
        </View>
      )}
      {thr === null ? null : (
        <View style={styles.askedRow} testID={`${testID}.thr`}>
          <Icon name="clock" size={size.iconChip} color={color.warning} />
          <Text style={styles.asked}>{thr}</Text>
        </View>
      )}
      {asked === null ? null : (
        <View style={styles.askedRow} testID={`${testID}.asked`}>
          <Icon name="clock" size={size.iconChip} color={color.warning} />
          <Text style={styles.asked}>{asked}</Text>
        </View>
      )}
      {refused === null ? null : (
        <View style={styles.chipRow}>
          <Chip label={refused} icon="rejected" tone="danger" testID={`${testID}.refused`} />
        </View>
      )}
    </CoachedPressable>
  );
});

const styles = StyleSheet.create({
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  asked: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  askedRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  column: { ...type.caption, color: color.textMuted, marginLeft: 'auto' },
  columnUnder: { width: '100%', textAlign: 'right' },
  headTop: {
    marginTop: space.md,
    flexDirection: 'row',
    // At a large font the column's name goes under the month, whatever the month's length.
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
  },
  header: { marginBottom: space.md, gap: space.xs },
  meta: { ...type.bodySm, color: color.textMuted },
  month: { ...type.heading, color: color.text, flexShrink: 1 },
  name: { ...type.name, color: color.text, flexShrink: 1 },
  nameLine: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  rateAction: { marginRight: -space.sm },
  rateText: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
});
