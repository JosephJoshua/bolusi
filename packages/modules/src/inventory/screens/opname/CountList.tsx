/**
 * CountList — the count sheet on the phone: every part to count under its category, in the
 * paper's order, with what has been counted so far. Blind: it never shows what the store should
 * have. A part opens to count it; a scanned code opens its part straight away, and search finds one
 * by name or code. While a paper sheet is being typed in, the banner says which, with the way back
 * to counting directly.
 */
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Chip,
  color,
  List,
  type ListState,
  numeric,
  SearchField,
  SegmentedControl,
  space,
  Text,
  touch,
  type,
  CoachedPressable,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ScreenChrome } from '../../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti } from '../../i18n.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from '../../opname/queries.js';
import {
  countedByText,
  SHEET_FILTERS,
  countBlocked,
  lineByCode,
  linesPrinted,
  sheetEntries,
  sheetFilterCount,
  sheetLinesShown,
  sheetNumbers,
  sheetPrintedText,
  undecidedText,
  shownCount,
  type SheetEntry,
  type SheetFilter,
} from '../../opname/view.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { useShopSynonyms } from '../../../screen-kit/shop-words.js';

export interface CountListProps {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  /** The paper sheet being typed in; null while counting directly. */
  readonly typing: OpnameSheetPrintRow | null;
  readonly filter: SheetFilter;
  readonly onFilter: (filter: SheetFilter) => void;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onBack: () => void;
  /** Count one part; `lines` are the parts as listed, so the next one follows the list. */
  readonly onCount: (
    line: OpnameSheetLine,
    lines: readonly OpnameSheetLine[],
    scanned: boolean,
    /** Each part's row number on the paper sheet being typed in; null while counting directly. */
    numbers: ReadonlyMap<string, number> | null,
  ) => void;
  /** Back to counting directly from typing a paper sheet. */
  readonly onLive: () => void;
  /** Fill the sheet being typed in from a photo of it; absent while counting directly. */
  readonly onScan?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

export function CountList({
  chrome,
  opname: initial,
  typing,
  filter,
  onFilter,
  text,
  onText,
  onBack,
  onCount,
  onLive,
  onScan,
  testID = 'inventory.opname.count',
}: CountListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [reloadNonce, setReloadNonce] = useState(0);
  // A scanned code no part on the sheet has.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const query = useInventoryQuery(
    async (rt) => {
      const [sheet, categories] = await Promise.all([
        rt.query('opnameSheet', { opnameId: initial.id }),
        rt.query('listCategories', { includeArchived: true }),
      ]);
      return { sheet: sheet.rows[0] ?? null, categories: categories.rows };
    },
    `opname.count:${initial.id}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  // Typing a paper sheet in: only the parts it could list, each by its number on it.
  const printedAt = typing?.printedAt ?? null;
  const lines = useMemo(() => {
    const all = loaded?.sheet?.lines ?? [];
    return printedAt === null ? all : linesPrinted(all, printedAt);
  }, [loaded, printedAt]);
  const numbers = useMemo(
    () => (printedAt === null ? null : sheetNumbers(lines, printedAt)),
    [lines, printedAt],
  );
  const opname = loaded?.sheet?.opname ?? initial;
  const editable = opname.stage === 'counting' && runtime.hasPermission(INVENTORY_PERMISSION.count);
  const searching = text.trim() !== '';
  const synonyms = useShopSynonyms();
  const shown = useMemo(
    () => sheetLinesShown(lines, filter, text, synonyms),
    [lines, filter, text, synonyms],
  );
  const entries = useMemo(
    () => sheetEntries(shown, loaded?.categories ?? [], searching),
    [shown, loaded, searching],
  );

  const listState = useMemo((): ListState<SheetEntry> => {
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
    if (entries.length === 0) {
      return {
        kind: 'empty',
        empty: {
          title:
            lines.length === 0
              ? ti('inventory.opname.sheet.nothing')
              : ti('inventory.opname.sheet.empty'),
        },
      };
    }
    return { kind: 'ready', items: entries };
  }, [query, entries, lines.length]);

  const countRef = useRef(onCount);
  countRef.current = onCount;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const count = useCallback(
    (line: OpnameSheetLine) => countRef.current(line, shownRef.current, false, numbers),
    [numbers],
  );
  const userId = runtime.userId;
  const renderRow = useCallback(
    (entry: SheetEntry) =>
      entry.kind === 'group' ? (
        <Text style={styles.group} accessibilityRole="header">
          {entry.title}
        </Text>
      ) : (
        <CountRow
          line={entry.line}
          number={numbers?.get(entry.line.itemId) ?? null}
          editable={editable && !countBlocked(entry.line, userId)}
          blocked={countBlocked(entry.line, userId)}
          onCount={count}
          testID={`${testID}.line.${entry.line.itemId}`}
        />
      ),
    [editable, userId, count, numbers, testID],
  );

  /** A code names one part on the sheet: count it. None: say so, and search for it. */
  const scan = async (): Promise<void> => {
    const code = await runtime.scanCode?.();
    if (code === null || code === undefined || code.trim() === '') return;
    const line = lineByCode(lines, code);
    if (line !== null && !countBlocked(line, userId)) {
      setUnknownCode(null);
      onCount(line, shown, true, numbers);
      return;
    }
    setUnknownCode(code.trim());
    onText(code.trim());
  };

  return (
    <AppShell
      title={ti('inventory.opname.detail.sheet')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        unknownCode !== null ? (
          <Banner
            variant="warning"
            message={ti('inventory.opname.count.unknownCode', { code: unknownCode })}
            onPress={() => setUnknownCode(null)}
            testID={`${testID}.unknownCode`}
          />
        ) : typing !== null && editable ? (
          <Banner
            variant="info"
            message={ti('inventory.opname.count.typing', {
              date: sheetPrintedText(typing.printedAt, Date.now()),
            })}
            actionLabel={ti('inventory.opname.paper.live')}
            onAction={onLive}
            testID={`${testID}.typing`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <View style={styles.search}>
        <SearchField
          placeholder={ti('inventory.opname.sheet.search')}
          accessibilityLabel={ti('inventory.opname.sheet.search')}
          clearLabel={ti('inventory.pick.clear')}
          value={text}
          onChangeText={(next) => {
            setUnknownCode(null);
            onText(next);
          }}
          scan={
            runtime.scanCode === undefined || !editable
              ? undefined
              : {
                  label: ti('inventory.list.scan'),
                  onPress: () => void scan(),
                  testID: `${testID}.scan`,
                }
          }
          photo={
            onScan === undefined || !editable
              ? undefined
              : {
                  label: ti('inventory.opname.scan.action'),
                  onPress: onScan,
                  testID: `${testID}.fromPhoto`,
                }
          }
          testID={`${testID}.search`}
        />
      </View>
      <View style={styles.filters}>
        <SegmentedControl<SheetFilter>
          options={SHEET_FILTERS.map((value) => ({
            value,
            label: `${ti(`inventory.opname.sheet.filter.${value}`)} (${String(sheetFilterCount(lines, value))})`,
          }))}
          value={filter}
          onChange={onFilter}
          layout="scroll"
          size="compact"
          bleed
          testID={`${testID}.filter`}
        />
      </View>
      {editable &&
      opname.recountCount > 0 &&
      opname.closeNote !== null &&
      opname.closeNote !== '' ? (
        <Text style={styles.note} testID={`${testID}.note`}>
          {ti('inventory.opname.sheet.recountNote', { note: opname.closeNote })}
        </Text>
      ) : null}
      <List
        key={filter}
        state={listState}
        keyExtractor={(entry) => (entry.kind === 'group' ? `g:${entry.key}` : entry.line.itemId)}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

interface CountRowProps {
  readonly line: OpnameSheetLine;
  /** Its row number on the paper sheet being typed in; null while counting directly. */
  readonly number: number | null;
  readonly editable: boolean;
  /** Their count was sent back: someone else counts it. */
  readonly blocked: boolean;
  readonly onCount: (line: OpnameSheetLine) => void;
  readonly testID: string;
}

const CountRow = memo(function CountRow({
  line,
  number,
  editable,
  blocked,
  onCount,
  testID,
}: CountRowProps): React.JSX.Element {
  const who =
    line.countedByName === null || line.recount ? null : countedByText(line.countedByName);
  const counted = shownCount(line, 'stock');
  const damaged = shownCount(line, 'rusak');
  const rusak =
    damaged === null ? null : ti('inventory.opname.sheet.countedRusak', { count: damaged });
  const details = [line.code, who, rusak].filter((part): part is string => part !== null);
  const body = (
    <>
      {number === null ? null : (
        <Text style={styles.number} testID={`${testID}.no`}>
          {String(number)}
        </Text>
      )}
      <View style={styles.rowText}>
        <Text style={styles.name}>{line.name}</Text>
        {details.length === 0 ? null : <Text style={styles.meta}>{details.join(' · ')}</Text>}
        {line.undecided === 0 ? null : (
          <Text style={styles.undecided} testID={`${testID}.undecided`}>
            {undecidedText(line.undecided)}
          </Text>
        )}
        {line.recount || blocked ? (
          <View style={styles.chips}>
            {line.recount ? (
              <Chip label={ti('inventory.opname.sheet.recount')} icon="retry" tone="warning" />
            ) : null}
            {blocked ? (
              <Text style={styles.meta}>{ti('inventory.opname.sheet.notYou')}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {/* Nothing until counted: a dash would read as a minus. */}
      {counted === null ? null : (
        <Text style={styles.count} testID={`${testID}.count`}>
          {String(counted)}
        </Text>
      )}
    </>
  );
  if (!editable) {
    return (
      <View style={styles.row} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <CoachedPressable
      filled={counted !== null}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${line.name}, ${counted === null ? ti('inventory.opname.sheet.filter.uncounted') : String(counted)}`}
      onPress={() => onCount(line)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      {body}
    </CoachedPressable>
  );
});

const styles = StyleSheet.create({
  search: { marginBottom: space.sm },
  filters: { marginBottom: space.xs },
  group: {
    ...type.caption,
    fontWeight: '600',
    color: color.textMuted,
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  row: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    // The count sits level with the name, as amounts do.
    alignItems: 'flex-start',
    gap: space.md,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  number: {
    ...type.body,
    color: color.textMuted,
    ...numeric,
    minWidth: space['2xl'],
    textAlign: 'right',
  },
  note: { ...type.bodySm, color: color.text, marginTop: space.sm },
  rowText: { flex: 1, gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted },
  undecided: { ...type.bodySm, color: color.warning },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  count: {
    ...type.heading,
    color: color.text,
    ...numeric,
    minWidth: space['2xl'],
    textAlign: 'right',
  },
});
