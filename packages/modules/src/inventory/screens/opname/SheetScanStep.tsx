/**
 * SheetScanStep — "Isi dari foto" on the phone: a photo of the filled count sheet being typed in,
 * read by the server, every row read listed with its part and counts (`sheet-scan-form.tsx`). A row
 * in doubt shows its strip of the photo enlarged, why it is marked, and boxes to type what the paper
 * says, or "Sudah benar"; left so, it is not saved and is counted again. One save sends the rest.
 */
import {
  Chip,
  ChipRow,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  border,
  color,
  numeric,
  radius,
  Rows,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { DiscardGuard, ThumbnailLoader } from '../../../screen-kit/index.js';
import { AskedPart } from '../../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../../screen-kit/screens/discard.js';
import { PaperStrip } from '../../../screen-kit/screens/paper-strip.js';
import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import type { OpnameRow, OpnameSheetPrintRow } from '../../opname/queries.js';
import {
  sheetScanIssueText,
  sheetScanStatus,
  sheetScanStep,
  useSheetScanForm,
  type SheetScanForm,
  type SheetScanRowView,
  type SheetScanSummary,
} from '../../opname/sheet-scan-form.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { discardCopy } from './OpnameSteps.js';

/** A sheet's Jumlah and Rusak boxes are its right third: the strip shows those. */
const STRIP_ZOOM = 3;

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function SheetScanStep({
  chrome,
  opname,
  typing,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.opname.scan',
}: {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  /** The printed sheet being typed in. */
  readonly typing: OpnameSheetPrintRow;
  readonly onDone: (saved: SheetScanSummary) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const query = useInventoryQuery(async (rt) => {
    const [sheet, categories] = await Promise.all([
      rt.query('opnameSheet', { opnameId: opname.id }),
      rt.query('listCategories', { includeArchived: true }),
    ]);
    return { lines: sheet.rows[0]?.lines ?? [], categories: categories.rows };
  }, `opname.scan:${opname.id}`);
  const loaded = query.status === 'ready' ? query.data : null;
  // The sheet as it stood when the step opened: counts saved meanwhile do not renumber it.
  const [sheet, setSheet] = useState<typeof loaded>(null);
  useEffect(() => {
    if (sheet === null && loaded !== null) setSheet(loaded);
  }, [sheet, loaded]);
  const form = useSheetScanForm(
    opname,
    sheet?.lines ?? [],
    sheet?.categories ?? [],
    typing,
    onDone,
  );
  // The camera opens with the step: taking the first page is why it was opened.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    form.take();
  }, [form]);
  const { summary } = form;
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.scan.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opname.scan.save', { count: summary.saved })}
      onPrimary={form.save}
      primaryDisabled={form.reading || summary.saved === 0}
      primaryHint={
        summary.left === 0 ? undefined : ti('inventory.opname.scan.left', { count: summary.left })
      }
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <ScanBody form={form} testID={testID} />
    </FlowScreen>
  );
}

function ScanBody({
  form,
  testID,
}: {
  readonly form: SheetScanForm;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const load = runtime.loadPhoto ?? NO_PHOTO;
  const [filter, setFilter] = useState<'all' | 'check'>('all');
  const rows = filter === 'check' ? form.rows.filter((row) => row.listed) : form.rows;
  const status = sheetScanStatus(form.pages, form.summary);
  // Nothing can be saved before a row is checked, so the button leads to the first one.
  const firstToCheck =
    form.reading || form.summary.saved > 0 ? undefined : form.rows.find((row) => row.listed)?.key;
  return (
    <View style={styles.body}>
      {form.pages.length > 1 ? (
        <ChipRow testID={`${testID}.pages`}>
          {form.pages.map((page) => {
            const problem = page.stage !== 'read' && page.stage !== 'reading';
            return (
              <View key={page.mediaId} style={styles.page} testID={`${testID}.page.${page.number}`}>
                {page.stage === 'reading' ? (
                  <ActivityIndicator size="small" color={color.primary} />
                ) : null}
                <Text style={problem ? styles.pageProblem : styles.pageText}>
                  {ti('inventory.opname.scan.page', { number: page.number })}
                </Text>
              </View>
            );
          })}
        </ChipRow>
      ) : null}
      {/* The rows shown, and another page of the sheet: one bar. */}
      <View style={styles.bar}>
        {form.rows.length === 0 ? (
          <View style={styles.fill} />
        ) : (
          <View style={styles.fill}>
            <SegmentedControl<'all' | 'check'>
              options={[
                {
                  value: 'all',
                  label: ti('inventory.opname.scan.filterAll', { count: form.rows.length }),
                },
                {
                  value: 'check',
                  label: ti('inventory.opname.scan.filterCheck', { count: form.summary.left }),
                },
              ]}
              value={filter}
              onChange={(next) => {
                form.leave();
                setFilter(next);
              }}
              size="compact"
              layout="inline"
              testID={`${testID}.filter`}
            />
          </View>
        )}
        <TextButton
          label={ti('inventory.opname.scan.add')}
          icon="camera"
          edge="end"
          onPress={form.take}
          testID={`${testID}.add`}
        />
      </View>
      {form.summary.left === 0 || form.reading ? null : (
        <Text style={styles.muted} testID={`${testID}.left`}>
          {ti('inventory.opname.scan.left', { count: form.summary.left })}
        </Text>
      )}
      {status.text === null ? null : (
        <View style={styles.status}>
          <Text style={status.problem ? styles.problem : styles.muted} testID={`${testID}.status`}>
            {status.text}
          </Text>
          {status.again ? (
            <TextButton
              label={ti('inventory.opname.scan.again')}
              onPress={form.again}
              testID={`${testID}.again`}
            />
          ) : null}
        </View>
      )}
      {rows.length === 0 && form.rows.length > 0 ? (
        <Text style={styles.muted}>{ti('inventory.opname.scan.noneToCheck')}</Text>
      ) : (
        <Rows>
          {rows.map((row) => {
            const page = form.pages[row.page];
            return (
              <AskedPart key={row.key} asked={row.key === firstToCheck}>
                <ScanRow
                  row={row}
                  form={form}
                  strip={
                    page === undefined || row.top === null ? null : (
                      <PaperStrip
                        load={load}
                        page={page.ref}
                        top={row.top}
                        from="end"
                        zoom={STRIP_ZOOM}
                        testID={`${testID}.row.${row.number}.strip`}
                      />
                    )
                  }
                  testID={`${testID}.row.${row.number}`}
                />
              </AskedPart>
            );
          })}
        </Rows>
      )}
    </View>
  );
}

function ScanRow({
  row,
  form,
  strip,
  testID,
}: {
  readonly row: SheetScanRowView;
  readonly form: SheetScanForm;
  readonly strip: React.ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  const why = sheetScanIssueText(row);
  const step = sheetScanStep(row, form);
  const { check } = row;
  const counts = [
    row.countText === '' ? null : row.countText,
    row.damagedText === '' ? null : `${ti('inventory.opname.scan.colRusak')} ${row.damagedText}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <View style={[styles.row, check ? styles.rowCheck : null]} testID={testID}>
      <View style={styles.head}>
        <Text style={styles.number}>{row.row}</Text>
        <View style={styles.name}>
          <Text style={row.partName === null ? styles.nameNone : styles.nameText}>
            {row.partName ?? row.readName}
          </Text>
          {row.before === null ? null : (
            <Text style={styles.muted}>
              {ti('inventory.opname.scan.before', { count: row.before.count ?? '–' })}
            </Text>
          )}
        </View>
        {row.open ? null : (
          <Text style={styles.counts} testID={`${testID}.counts`}>
            {counts === '' ? '–' : counts}
          </Text>
        )}
      </View>
      {why === null ? null : (
        <View style={styles.why}>
          <Chip
            label={why}
            icon={check ? 'warning' : 'success'}
            tone={check ? 'warning' : 'neutral'}
          />
          {step === null ? null : (
            <TextButton
              label={step.label}
              icon={step.kind === 'skip' ? 'close' : 'success'}
              edge="start"
              onPress={step.run}
              testID={`${testID}.${step.kind}`}
            />
          )}
        </View>
      )}
      {row.open ? (
        <>
          {strip}
          <View style={styles.boxes}>
            <View style={styles.box}>
              <TextInput
                label={ti('inventory.opname.scan.colCount')}
                value={row.countText}
                onChangeText={(text) => form.edit(row.key, 'count', text)}
                onFocus={() => form.enter(row.key)}
                keyboardType="number-pad"
                selectTextOnFocus
                testID={`${testID}.count`}
              />
            </View>
            <View style={styles.box}>
              <TextInput
                label={ti('inventory.opname.scan.colRusak')}
                value={row.damagedText}
                onChangeText={(text) => form.edit(row.key, 'damaged', text)}
                onFocus={() => form.enter(row.key)}
                keyboardType="number-pad"
                selectTextOnFocus
                testID={`${testID}.rusak`}
              />
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  fill: { flexGrow: 1, flexShrink: 1 },
  page: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  pageText: { ...type.bodySm, fontWeight: '600', color: color.text },
  pageProblem: { ...type.bodySm, fontWeight: '600', color: color.warning },
  status: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  problem: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  row: {
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
  },
  rowCheck: {
    backgroundColor: color.warningBg,
    paddingLeft: space.sm - 3,
    borderLeftWidth: 3,
    borderLeftColor: color.warning,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  number: { ...type.bodySm, ...numeric, color: color.textMuted, width: 32 },
  name: { flex: 1, gap: 2 },
  nameText: { ...type.body, color: color.text },
  nameNone: { ...type.body, color: color.textMuted, fontStyle: 'italic' },
  counts: { ...type.bodyBold, ...numeric, color: color.text },
  why: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  boxes: { flexDirection: 'row', gap: space.md },
  box: { flex: 1 },
});
