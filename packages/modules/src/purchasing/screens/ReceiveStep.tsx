/**
 * ReceiveStep — what arrived on a placed order: each part opens at what is still to come, and the
 * buyer sets what actually came, with the buy price per piece from the supplier's nota when they
 * have it (it can be filled in later). Saving adds it all to this store's stock in one go.
 *
 * Once a photo of the nota is taken, the step becomes its check: the page on top (beside the lines
 * on a tablet), then every line read off it with the ordered part it is, how many came and a piece's
 * price. Lines to look at are marked and can be listed alone; a line's part is changed on a pick
 * step, and the page opens full screen to read a line up close.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  Button,
  ButtonRow,
  Chip,
  Columns,
  Icon,
  PhotoViewer,
  QuantityStepper,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  border,
  color,
  radius,
  size,
  space,
  type,
  Rows,
  useViewport,
} from '@bolusi/ui';
import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import type { OrderDetailRow } from '../queries.js';
import {
  notaActionLabel,
  notaRowReason,
  notaTotals,
  useReceiveForm,
  type NotaPage,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';

const NONE = '-';
const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export interface ReceiveStepProps {
  readonly chrome: ScreenChrome;
  readonly order: OrderDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function ReceiveStep({
  chrome,
  order,
  onDone,
  onCancel,
  testID = 'purchasing.receive',
}: ReceiveStepProps): React.JSX.Element {
  const form = useReceiveForm(order, onDone);
  const { runner, counts, nota } = form;
  const lines = receiveLines(order.lines, counts);
  const [picking, setPicking] = useState<NotaRow | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const reviewing = nota !== null && nota.pages.length > 0;

  if (picking !== null && nota !== null) {
    const taken = new Map(
      nota.rows.flatMap((row) => (row.itemId === null ? [] : [[row.itemId, row.number]])),
    );
    return (
      <PickStep
        chrome={chrome}
        title={tp('purchasing.receive.nota.pickTitle', { number: picking.number })}
        options={[
          { id: NONE, title: tp('purchasing.receive.nota.noPart') },
          ...order.lines.map((line) => ({
            id: line.itemId,
            title: line.name,
            detail: taken.has(line.itemId)
              ? tp('purchasing.receive.nota.onRow', { number: taken.get(line.itemId)! })
              : null,
          })),
        ]}
        value={picking.itemId ?? NONE}
        onPick={(id) => {
          nota.assign(picking.key, id === NONE ? null : id);
          setPicking(null);
        }}
        onCancel={() => setPicking(null)}
        searchHint={tp('purchasing.receive.nota.findPart')}
        testID={`${testID}.nota.pick`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.receive.title')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.receive.save')}
      onPrimary={form.save}
      primaryDisabled={form.total === 0}
      primaryHint={tp('purchasing.receive.nothing')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      wide={reviewing}
      overlay={
        viewing === null || nota === null ? null : (
          <NotaViewer nota={nota} index={viewing} onClose={() => setViewing(null)} />
        )
      }
      testID={testID}
    >
      {reviewing ? (
        <Columns
          testID={`${testID}.nota`}
          start={<NotaPages nota={nota} onOpen={setViewing} testID={`${testID}.nota`} />}
          end={
            <NotaLines
              form={form}
              nota={nota}
              onPick={setPicking}
              onOpenPage={setViewing}
              testID={`${testID}.nota`}
            />
          }
        />
      ) : (
        <>
          {nota === null ? null : (
            <View style={styles.take}>
              <Button
                label={tp('purchasing.receive.nota.take')}
                onPress={nota.take}
                variant="secondary"
                size="compact"
                testID={`${testID}.nota.take`}
              />
            </View>
          )}
          <Rows>
            {lines.shown.map((line) => (
              <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
                <Text style={styles.name}>{line.name}</Text>
                <QuantityStepper
                  label={tp('purchasing.receive.arrived')}
                  value={counts[line.itemId] ?? 0}
                  onChange={(qty) => form.setCount(line.itemId, qty)}
                  min={0}
                  max={MAX_LINE_QTY}
                  decreaseLabel={tp('purchasing.form.decrease')}
                  increaseLabel={tp('purchasing.form.increase')}
                  caption={receiveHint(line, counts[line.itemId] ?? 0)}
                  testID={`${testID}.line.${line.itemId}.qty`}
                />
                {(counts[line.itemId] ?? 0) > 0 ? (
                  <PriceInput
                    form={form}
                    itemId={line.itemId}
                    testID={`${testID}.line.${line.itemId}.price`}
                  />
                ) : null}
              </View>
            ))}
          </Rows>
          {lines.complete === null ? null : (
            <Text style={styles.complete} testID={`${testID}.complete`}>
              {lines.complete}
            </Text>
          )}
          <NoteInput form={form} testID={`${testID}.note`} />
        </>
      )}
    </FlowScreen>
  );
}

/** The page shown above the lines, with the pages to switch between and another to add. */
function NotaPages({
  nota,
  onOpen,
  testID,
}: {
  readonly nota: NotaScan;
  readonly onOpen: (index: number) => void;
  readonly testID: string;
}) {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(true);
  const page = nota.pages[Math.min(at, nota.pages.length - 1)]!;
  return (
    <View style={styles.pages} testID={`${testID}.pages`}>
      <View style={styles.pageBar}>
        <View style={styles.pageTabs}>
          {nota.pages.map((one, index) => (
            <PageTab
              key={one.mediaId}
              page={one}
              on={index === at}
              onPress={() => {
                setAt(index);
                setOpen(true);
              }}
              testID={`${testID}.page.${one.number}`}
            />
          ))}
        </View>
        <TextButton
          label={tp(open ? 'purchasing.receive.nota.hidePage' : 'purchasing.receive.nota.showPage')}
          onPress={() => setOpen(!open)}
          testID={`${testID}.toggle`}
        />
      </View>
      {open ? (
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={tp('purchasing.receive.nota.pageOf', {
            number: page.number,
            pages: nota.pages.length,
          })}
          onPress={() => onOpen(at)}
          style={styles.pageFrame}
          testID={`${testID}.page`}
        >
          <PagePhoto page={page} />
        </Pressable>
      ) : null}
      <TextButton
        label={notaActionLabel('add')}
        icon="camera"
        edge="start"
        onPress={nota.take}
        testID={`${testID}.add`}
      />
    </View>
  );
}

function PageTab({
  page,
  on,
  onPress,
  testID,
}: {
  readonly page: NotaPage;
  readonly on: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const problem = page.stage !== 'read' && page.stage !== 'reading';
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.tab, on ? styles.tabOn : null]}
      testID={testID}
    >
      {page.stage === 'reading' ? <ActivityIndicator size="small" color={color.primary} /> : null}
      {problem ? <Icon name="warning" size={size.iconInline} color={color.warning} /> : null}
      <Text style={[styles.tabText, on ? styles.tabTextOn : null]}>
        {tp('purchasing.receive.nota.page', { number: page.number })}
      </Text>
    </Pressable>
  );
}

function PagePhoto({ page, full = false }: { readonly page: NotaPage; readonly full?: boolean }) {
  const runtime = usePurchasingRuntime();
  // Beside the lines on a tablet the page takes most of the height; above them on a phone, a third.
  const viewport = useViewport();
  const tall = {
    height: Math.round(viewport.height * (viewport.widthClass === 'expanded' ? 0.62 : 0.3)),
  };
  const state = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page.ref);
  if (state.kind === 'ready') {
    return (
      <Image
        source={{ uri: state.uri }}
        contentFit="contain"
        style={full ? styles.full : [styles.pageImage, tall]}
      />
    );
  }
  return (
    <View style={[full ? styles.full : [styles.pageImage, tall], styles.pageEmpty]}>
      {state.kind === 'loading' ? (
        <ActivityIndicator color={color.primary} />
      ) : (
        <Text style={styles.muted}>
          {tp(
            state.kind === 'mismatch'
              ? 'purchasing.receive.nota.photoMismatch'
              : 'purchasing.receive.nota.photoUnavailable',
          )}
        </Text>
      )}
    </View>
  );
}

function NotaViewer({
  nota,
  index,
  onClose,
}: {
  readonly nota: NotaScan;
  readonly index: number;
  readonly onClose: () => void;
}) {
  return (
    <PhotoViewer
      photos={nota.pages.map((page) => ({
        key: page.mediaId,
        label: tp('purchasing.receive.nota.pageOf', {
          number: page.number,
          pages: nota.pages.length,
        }),
      }))}
      initialIndex={index}
      renderImage={(at) => {
        const page = nota.pages[at];
        return page === undefined ? null : <PagePhoto page={page} full />;
      }}
      onClose={onClose}
      labels={{
        close: t('core.action.close'),
        share: '',
        position: (at, total) => tp('purchasing.receive.nota.pageOf', { number: at, pages: total }),
        shareFailed: '',
      }}
      testID="purchasing.receive.nota.viewer"
    />
  );
}

/** Where the reading stands, the totals, and every line read with its part, count and price. */
function NotaLines({
  form,
  nota,
  onPick,
  onOpenPage,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly onPick: (row: NotaRow) => void;
  readonly onOpenPage: (index: number) => void;
  readonly testID: string;
}) {
  const [filter, setFilter] = useState<'all' | 'check'>('all');
  const rows = useMemo(
    () => (filter === 'check' ? nota.rows.filter((row) => row.check) : nota.rows),
    [filter, nota.rows],
  );
  const totals = notaTotals(nota.summary);
  return (
    <View style={styles.lines}>
      <View style={styles.status}>
        {nota.status.action === null && nota.status.problem === false && nota.rows.length === 0 ? (
          <ActivityIndicator color={color.primary} />
        ) : null}
        <Text
          style={[styles.statusText, nota.status.problem ? styles.problem : null]}
          testID={`${testID}.status`}
        >
          {nota.status.text}
        </Text>
      </View>
      {nota.status.action === 'again' ? (
        <TextButton
          label={notaActionLabel('again')}
          edge="start"
          onPress={nota.again}
          testID={`${testID}.again`}
        />
      ) : null}
      {totals === null ? null : (
        <Text
          style={[styles.muted, totals.off ? styles.problem : null]}
          testID={`${testID}.totals`}
        >
          {totals.text}
        </Text>
      )}
      {nota.rows.length === 0 ? null : (
        <SegmentedControl
          options={[
            {
              value: 'all',
              label: tp('purchasing.receive.nota.filterAll', { count: nota.rows.length }),
            },
            {
              value: 'check',
              label: tp('purchasing.receive.nota.filterCheck', {
                count: nota.summary?.toCheck ?? 0,
              }),
            },
          ]}
          value={filter}
          onChange={setFilter}
          size="compact"
          testID={`${testID}.filter`}
        />
      )}
      <Rows>
        {rows.map((row) => (
          <NotaLine
            key={row.key}
            row={row}
            form={form}
            nota={nota}
            onPick={() => onPick(row)}
            onOpenPage={() => onOpenPage(row.page)}
            testID={`${testID}.row.${row.number}`}
          />
        ))}
      </Rows>
      {filter === 'check' && rows.length === 0 && nota.rows.length > 0 ? (
        <Text style={styles.muted}>{tp('purchasing.receive.nota.noneToCheck')}</Text>
      ) : null}
      {nota.missing.length === 0 || filter === 'check' ? null : (
        <View style={styles.missing} testID={`${testID}.missing`}>
          <Text style={styles.sectionTitle}>
            {tp('purchasing.receive.nota.missingTitle', { count: nota.missing.length })}
          </Text>
          <Text style={styles.muted}>{tp('purchasing.receive.nota.missingHint')}</Text>
          <Rows>
            {nota.missing.map((line) => (
              <View
                key={line.itemId}
                style={styles.line}
                testID={`${testID}.missing.${line.itemId}`}
              >
                <Text style={styles.name}>{line.name}</Text>
                <CountAndPrice
                  form={form}
                  itemId={line.itemId}
                  testID={`${testID}.missing.${line.itemId}`}
                />
              </View>
            ))}
          </Rows>
        </View>
      )}
      <NoteInput form={form} testID={`${testID}.note`} />
    </View>
  );
}

/**
 * One line read off the nota. A line that matched cleanly is one quiet summary (its part, how many
 * and the price) and opens to change it; a marked line is open from the start, with why it is marked
 * and the two ways on: look at it on the page, or say it is right.
 */
function NotaLine({
  row,
  form,
  nota,
  onPick,
  onOpenPage,
  testID,
}: {
  readonly row: NotaRow;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly onPick: () => void;
  readonly onOpenPage: () => void;
  readonly testID: string;
}) {
  const [opened, setOpened] = useState(false);
  const open = opened || row.check;
  const count = row.itemId === null ? row.qty : (form.counts[row.itemId] ?? 0);
  const price =
    row.itemId === null
      ? row.unitRp
      : form.prices[row.itemId] === undefined || form.prices[row.itemId] === ''
        ? null
        : Number(form.prices[row.itemId]);
  const summary = [
    count === null ? null : tp('purchasing.receive.nota.pieces', { count }),
    price === null ? null : formatMoney(price),
  ]
    .filter((one) => one !== null)
    .join(' × ');
  return (
    <View style={[styles.row, row.check ? styles.rowCheck : null]} testID={testID}>
      {row.check ? (
        // A marked line stays open: its head is no control.
        <View style={styles.rowHead} testID={`${testID}.head`}>
          <Text style={styles.number}>{row.number}</Text>
          <View style={styles.rowText}>
            <Text style={styles.notaText}>{row.text}</Text>
            {open ? null : (
              <>
                <Text style={row.partName === null ? styles.muted : styles.partName}>
                  {row.partName ?? tp('purchasing.receive.nota.noPart')}
                </Text>
                {summary === '' ? null : <Text style={styles.muted}>{summary}</Text>}
              </>
            )}
          </View>
          {row.check ? null : (
            <View style={open ? styles.chevronOpen : null}>
              <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
            </View>
          )}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpened(!opened)}
          style={[styles.rowHead, styles.rowHeadPress]}
          testID={`${testID}.head`}
        >
          <Text style={styles.number}>{row.number}</Text>
          <View style={styles.rowText}>
            <Text style={styles.notaText}>{row.text}</Text>
            {open ? null : (
              <>
                <Text style={row.partName === null ? styles.muted : styles.partName}>
                  {row.partName ?? tp('purchasing.receive.nota.noPart')}
                </Text>
                {summary === '' ? null : <Text style={styles.muted}>{summary}</Text>}
              </>
            )}
          </View>
          {row.check ? null : (
            <View style={open ? styles.chevronOpen : null}>
              <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
            </View>
          )}
        </Pressable>
      )}
      {open ? (
        <View style={styles.rowBody}>
          {row.check ? (
            <View style={styles.reason}>
              <Chip label={notaRowReason(row)} icon="warning" tone="warning" />
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${tp('purchasing.receive.nota.colPart')}: ${row.partName ?? tp('purchasing.receive.nota.noPart')}`}
            onPress={onPick}
            style={({ pressed }) => [styles.partBox, pressed ? styles.partPressed : null]}
            testID={`${testID}.part`}
          >
            <View style={styles.partText}>
              <Text style={styles.partLabel}>{tp('purchasing.receive.nota.colPart')}</Text>
              <Text style={row.partName === null ? styles.muted : styles.partName}>
                {row.partName ?? tp('purchasing.receive.nota.noPart')}
              </Text>
            </View>
            <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
          </Pressable>
          {row.itemId === null ? (
            summary === '' ? null : (
              <Text style={styles.muted}>{summary}</Text>
            )
          ) : (
            <CountAndPrice form={form} itemId={row.itemId} testID={testID} />
          )}
          <ButtonRow>
            <Button
              label={
                nota.pages.length > 1
                  ? tp('purchasing.receive.nota.onPage', { number: row.page + 1 })
                  : tp('purchasing.receive.nota.showPage')
              }
              variant="secondary"
              size="compact"
              onPress={onOpenPage}
              testID={`${testID}.page`}
            />
            {row.check ? (
              <Button
                label={tp('purchasing.receive.nota.confirm')}
                variant="secondary"
                size="compact"
                onPress={() => nota.confirm(row.key)}
                testID={`${testID}.confirm`}
              />
            ) : null}
          </ButtonRow>
        </View>
      ) : null}
    </View>
  );
}

/** How many came and a piece's price, side by side when there is room. */
function CountAndPrice({
  form,
  itemId,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly testID: string;
}) {
  return (
    <View style={styles.countPrice}>
      <View style={styles.count}>
        <QuantityStepper
          label={tp('purchasing.receive.arrived')}
          value={form.counts[itemId] ?? 0}
          onChange={(qty) => form.setCount(itemId, qty)}
          min={0}
          max={MAX_LINE_QTY}
          decreaseLabel={tp('purchasing.form.decrease')}
          increaseLabel={tp('purchasing.form.increase')}
          testID={`${testID}.qty`}
        />
      </View>
      {(form.counts[itemId] ?? 0) > 0 ? (
        <View style={styles.price}>
          <PriceInput form={form} itemId={itemId} testID={`${testID}.price`} />
        </View>
      ) : null}
    </View>
  );
}

function PriceInput({
  form,
  itemId,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly testID: string;
}) {
  return (
    <TextInput
      label={tp('purchasing.receive.price')}
      value={rupiahFieldText(form.prices[itemId] ?? '', MAX_UNIT_COST)}
      onChangeText={(next) => {
        if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
        form.setPrice(itemId, next.replace(/\D/g, ''));
      }}
      keyboardType="number-pad"
      selectTextOnFocus
      testID={testID}
    />
  );
}

function NoteInput({ form, testID }: { readonly form: ReceiveForm; readonly testID: string }) {
  return (
    <View style={styles.noteField}>
      <TextInput
        label={tp('purchasing.receive.note')}
        value={form.note}
        onChangeText={form.setNote}
        multiline
        maxLength={MAX_PURCHASING_NOTE}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  take: { alignSelf: 'stretch', marginBottom: space.md },
  noteField: { marginTop: space.xl },
  complete: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  line: { paddingVertical: space.md, gap: space.sm },
  name: { ...type.bodyBold, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  problem: { color: color.warning },
  pages: { gap: space.sm },
  pageBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  pageTabs: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  tab: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
  },
  tabOn: {
    backgroundColor: color.surfaceAlt,
    borderWidth: border.hairline,
    borderColor: color.border,
  },
  tabText: { ...type.bodySm, color: color.textMuted },
  tabTextOn: { ...type.bodySm, fontWeight: '600', color: color.text },
  pageFrame: {
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    overflow: 'hidden',
    backgroundColor: color.surfaceAlt,
  },
  pageImage: { width: '100%' },
  pageEmpty: { alignItems: 'center', justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  lines: { gap: space.sm, marginTop: space.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statusText: { ...type.body, color: color.text, flexShrink: 1 },
  row: { paddingVertical: space.md, gap: space.sm },
  rowCheck: {
    borderLeftWidth: 3,
    borderLeftColor: color.warning,
    paddingLeft: space.md,
    marginLeft: -space.md - 3,
  },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  rowHeadPress: { minHeight: 48 },
  rowText: { flex: 1, gap: 2 },
  rowBody: { gap: space.sm, paddingLeft: 24 + space.sm },
  reason: { flexDirection: 'row' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  number: { ...type.bodySm, color: color.textMuted, minWidth: 24, paddingTop: 2 },
  notaText: { ...type.bodyBold, color: color.text },
  partBox: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  partPressed: { opacity: 0.7 },
  partText: { flex: 1, gap: 2 },
  partLabel: { ...type.caption, color: color.textMuted },
  partName: { ...type.body, color: color.text },
  countPrice: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, alignItems: 'flex-start' },
  count: { flexGrow: 1, flexBasis: 160 },
  price: { flexGrow: 1, flexBasis: 160 },
  missing: { marginTop: space.lg, gap: space.xs },
  sectionTitle: { ...type.bodyBold, color: color.text },
});
