/**
 * ReceiveStep — what arrived on a placed order: each part opens at what is still to come, and the
 * buyer sets what actually came, with the buy price per piece from the supplier's nota when they
 * have it (it can be filled in later). Saving adds it all to this store's stock in one go.
 *
 * Once a photo of the nota is taken, the step becomes its check: every line read off it with the
 * ordered part it is, how many came and a piece's price, and under them the nota's total beside what
 * is received. Lines to look at are marked with why and can be listed alone. On a tablet the page
 * sits beside the lines with the line picked banded on it; on a phone each marked line shows its own
 * strip of the page, and the pages open full screen. A line's part is changed on a pick step.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  InlineAction,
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
  twoColumnsMin,
  useViewport,
} from '@bolusi/ui';
import { Image, type ImageLoadEventData } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import { stillToCome, type OrderDetailRow } from '../queries.js';
import {
  missingKey,
  notaActionLabel,
  notaConfirmLabel,
  notaPartText,
  notaRowReason,
  notaGap,
  notaTotals,
  receivedRp,
  useReceiveForm,
  type NotaPage,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';

const NONE = '-';
type NotaFilter = 'all' | 'check';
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
  const [pageAt, setPageAt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  // Kept here, so coming back from picking a part keeps the list as it was.
  const [filter, setFilter] = useState<NotaFilter>('all');
  const viewport = useViewport();
  const reviewing = nota !== null && nota.pages.length > 0;
  // Beside the lines when the screen holds two columns (as `Columns` decides); on a phone the
  // lines lead, each marked one showing its own strip of the page, and the pages open full screen.
  const beside = Math.min(viewport.width, size.wideMax) - space.lg * 2 >= twoColumnsMin;

  if (picking !== null && nota !== null) {
    return (
      <NotaPick
        chrome={chrome}
        order={order}
        nota={nota}
        row={picking}
        onDone={() => setPicking(null)}
        testID={`${testID}.nota.pick`}
      />
    );
  }

  const select = (row: NotaRow): void => {
    setSelected(row.key);
    setPageAt(row.page);
  };
  const marked = nota?.rows.find((row) => row.key === selected) ?? null;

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
      {reviewing && beside ? (
        <Columns
          testID={`${testID}.nota`}
          start={
            <NotaPages
              nota={nota}
              at={pageAt}
              onAt={setPageAt}
              mark={marked !== null && marked.page === pageAt ? marked : null}
              onOpen={setViewing}
              testID={`${testID}.nota`}
            />
          }
          end={
            <NotaLines
              form={form}
              nota={nota}
              beside
              filter={filter}
              onFilter={setFilter}
              selected={selected}
              onSelect={select}
              onPick={setPicking}
              onOpenPage={setViewing}
              testID={`${testID}.nota`}
            />
          }
        />
      ) : reviewing ? (
        <View testID={`${testID}.nota`}>
          <NotaPageBar nota={nota} onOpen={setViewing} testID={`${testID}.nota`} />
          <NotaLines
            form={form}
            nota={nota}
            beside={false}
            filter={filter}
            onFilter={setFilter}
            selected={selected}
            onSelect={select}
            onPick={setPicking}
            onOpenPage={setViewing}
            testID={`${testID}.nota`}
          />
        </View>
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

/**
 * The part a nota line is, picked from the order: the line as read leads, so it is in view while
 * choosing; the parts no line took yet come first, and "none" is last.
 */
function NotaPick({
  chrome,
  order,
  nota,
  row,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly order: OrderDetailRow;
  readonly nota: NotaScan;
  readonly row: NotaRow;
  readonly onDone: () => void;
  readonly testID: string;
}) {
  const taken = new Map(
    nota.rows.flatMap((one) => (one.itemId === null ? [] : [[one.itemId, one.number]])),
  );
  const page = nota.pages[row.page];
  return (
    <PickStep
      chrome={chrome}
      title={tp('purchasing.receive.nota.pickTitle')}
      header={
        <View style={styles.pickHead} testID={`${testID}.line`}>
          <Text style={styles.muted}>
            {tp('purchasing.receive.nota.pickFor', { number: row.number })}
          </Text>
          <Text style={row.unclear ? styles.notaTextUnclear : styles.name}>{row.text}</Text>
          <Text style={styles.muted}>{lineSummary(row.qty, row.unitRp)}</Text>
          {page === undefined || row.top === null ? null : (
            <LineStrip page={page} top={row.top} testID={`${testID}.strip`} />
          )}
        </View>
      }
      options={[
        ...[...order.lines]
          .sort((a, b) => Number(taken.has(a.itemId)) - Number(taken.has(b.itemId)))
          .map((line) => ({
            id: line.itemId,
            title: line.name,
            detail: [
              tp('purchasing.receive.ordered', { qty: stillToCome(line) }),
              taken.has(line.itemId)
                ? tp('purchasing.receive.nota.onRow', { number: taken.get(line.itemId)! })
                : null,
            ]
              .filter((one) => one !== null)
              .join(' · '),
          })),
        { id: NONE, title: tp('purchasing.receive.nota.noPart') },
      ]}
      value={row.itemId ?? NONE}
      onPick={(id) => {
        nota.assign(row.key, id === NONE ? null : id);
        onDone();
      }}
      onCancel={onDone}
      searchHint={tp('purchasing.receive.nota.findPart')}
      testID={testID}
    />
  );
}

/** "N pcs × Rp …", or what of it was read. */
function lineSummary(qty: number | null, unitRp: number | null): string {
  return [
    qty === null ? null : tp('purchasing.receive.nota.pieces', { count: qty }),
    unitRp === null ? null : formatMoney(unitRp),
  ]
    .filter((one) => one !== null)
    .join(' × ');
}

/** On a phone: the nota's pages to open full screen, and another to add. */
function NotaPageBar({
  nota,
  onOpen,
  testID,
}: {
  readonly nota: NotaScan;
  readonly onOpen: (index: number) => void;
  readonly testID: string;
}) {
  return (
    // The pages and the way to add one, in one row that wraps only when it must.
    <View style={styles.pageBar} testID={`${testID}.pages`}>
      {nota.pages.map((page, index) => (
        <Pressable
          key={page.mediaId}
          accessibilityRole="imagebutton"
          accessibilityLabel={tp('purchasing.receive.nota.pageOf', {
            number: page.number,
            pages: nota.pages.length,
          })}
          onPress={() => onOpen(index)}
          style={({ pressed }) => [styles.tab, styles.tabOn, pressed ? styles.partPressed : null]}
          testID={`${testID}.page.${page.number}`}
        >
          {page.stage === 'read' || page.stage === 'reading' ? null : (
            <Icon name="warning" size={size.iconInline} color={color.warning} />
          )}
          <Text style={styles.tabTextOn}>
            {tp('purchasing.receive.nota.page', { number: page.number })}
          </Text>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={notaActionLabel('add')}
        onPress={nota.take}
        style={({ pressed }) => [styles.tab, pressed ? styles.partPressed : null]}
        testID={`${testID}.add`}
      >
        <Icon name="camera" size={size.iconInline} color={color.primary} />
        <Text style={styles.addText}>{tp('purchasing.receive.nota.addShort')}</Text>
      </Pressable>
    </View>
  );
}

/** Beside the lines: the page, the line picked banded on it, the pages and another to add. */
function NotaPages({
  nota,
  at,
  onAt,
  mark,
  onOpen,
  testID,
}: {
  readonly nota: NotaScan;
  readonly at: number;
  readonly onAt: (index: number) => void;
  readonly mark: NotaRow | null;
  readonly onOpen: (index: number) => void;
  readonly testID: string;
}) {
  const index = Math.min(at, nota.pages.length - 1);
  const page = nota.pages[index]!;
  return (
    <View style={styles.pages} testID={`${testID}.pages`}>
      <View style={styles.pageTabsBar}>
        <View style={styles.pageTabs}>
          {nota.pages.map((one, i) => (
            <PageTab
              key={one.mediaId}
              page={one}
              on={i === index}
              onPress={() => onAt(i)}
              testID={`${testID}.page.${one.number}`}
            />
          ))}
        </View>
        <TextButton
          label={notaActionLabel('add')}
          icon="camera"
          edge="end"
          onPress={nota.take}
          testID={`${testID}.add`}
        />
      </View>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={tp('purchasing.receive.nota.pageOf', {
          number: page.number,
          pages: nota.pages.length,
        })}
        onPress={() => onOpen(index)}
        style={styles.pageFrame}
        testID={`${testID}.page`}
      >
        <PagePhoto page={page} top={mark?.top ?? null} />
      </Pressable>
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

/** A page's photo, its own shape until it loads; a page is taller than wide. */
const PAGE_ASPECT = 0.76;
/** A marked line's band, as a share of the page's height. */
const BAND = 0.034;

/** The page's own shape once its photo loads, so a line's place on it can be drawn. */
function usePageAspect(): [number, (event: ImageLoadEventData) => void] {
  const [aspect, setAspect] = useState(PAGE_ASPECT);
  return [
    aspect,
    (event) => {
      if (event.source.width > 0 && event.source.height > 0) {
        setAspect(event.source.width / event.source.height);
      }
    },
  ];
}

/**
 * The page beside the lines, fitted into most of the screen's height, with the line picked
 * banded; or the whole page full screen.
 */
function PagePhoto({
  page,
  top = null,
  full = false,
}: {
  readonly page: NotaPage;
  readonly top?: number | null;
  readonly full?: boolean;
}) {
  const runtime = usePurchasingRuntime();
  const viewport = useViewport();
  const state = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page.ref);
  const [aspect, onLoad] = usePageAspect();
  const scroller = useRef<ScrollView>(null);
  // The column's width as `Columns` lays it out, for where the line lands down the page.
  const columnWidth = (Math.min(viewport.width, size.wideMax) - space.lg * 2 - space.xl) / 2;
  const frameHeight = Math.round(viewport.height * 0.62);
  useEffect(() => {
    if (top === null || full) return;
    scroller.current?.scrollTo({
      y: Math.max(0, (top * columnWidth) / aspect - frameHeight / 2),
      animated: true,
    });
  }, [top, aspect, columnWidth, frameHeight, full]);
  const frame = full ? styles.full : [styles.pageImage, { height: frameHeight }];
  if (state.kind !== 'ready') {
    return (
      <View style={[frame, styles.pageEmpty]}>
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
  if (full) {
    return <Image source={{ uri: state.uri }} contentFit="contain" style={styles.full} />;
  }
  // The page at the column's whole width, scrolled so the line picked sits in the middle; the
  // page in a box of its own shape, so the band's place down it is the line's.
  return (
    <ScrollView ref={scroller} style={frame} testID="purchasing.receive.nota.pageScroll">
      <View style={[styles.pageShape, { aspectRatio: aspect }]}>
        <Image source={{ uri: state.uri }} contentFit="fill" style={styles.full} onLoad={onLoad} />
        {top === null ? null : (
          <View
            pointerEvents="none"
            style={[styles.band, { top: `${(top - BAND / 2) * 100}%`, height: `${BAND * 100}%` }]}
            testID="purchasing.receive.nota.mark"
          />
        )}
      </View>
    </ScrollView>
  );
}

/** How much a strip of the page is enlarged, so a line of small print reads on a phone. */
const STRIP_ZOOM = 2;
const STRIP_HEIGHT = 48;

/** A strip of the page around one line, enlarged from its left edge where the text starts. */
function LineStrip({
  page,
  top,
  onPress,
  testID,
}: {
  readonly page: NotaPage;
  readonly top: number;
  readonly onPress?: () => void;
  readonly testID: string;
}) {
  const runtime = usePurchasingRuntime();
  const state = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page.ref);
  const [aspect, onLoad] = usePageAspect();
  if (state.kind !== 'ready') return null;
  const strip = (
    <View style={styles.strip} testID={testID}>
      {/* The page at twice the strip's width, its line moved up to the strip's middle. */}
      <View
        style={[
          styles.stripPage,
          { aspectRatio: aspect, transform: [{ translateY: `${-top * 100}%` }] },
        ]}
      >
        <Image source={{ uri: state.uri }} contentFit="fill" style={styles.full} onLoad={onLoad} />
      </View>
    </View>
  );
  if (onPress === undefined) return strip;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={tp('purchasing.receive.nota.onPage', { number: page.number })}
      onPress={onPress}
      style={({ pressed }) => (pressed ? styles.partPressed : null)}
    >
      {strip}
    </Pressable>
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

/** Where the reading stands, every line read with its part, count and price, and the totals. */
function NotaLines({
  form,
  nota,
  beside,
  filter,
  onFilter,
  selected,
  onSelect,
  onPick,
  onOpenPage,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  /** The page is in view beside the lines: a line is shown on it, not in a strip of its own. */
  readonly beside: boolean;
  readonly filter: NotaFilter;
  readonly onFilter: (filter: NotaFilter) => void;
  readonly selected: string | null;
  readonly onSelect: (row: NotaRow) => void;
  readonly onPick: (row: NotaRow) => void;
  readonly onOpenPage: (index: number) => void;
  readonly testID: string;
}) {
  // Lines settled while the ones to look at are listed stay, marked done with a way back, until the
  // list is changed.
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const settle = (key: string, act: () => void): void => {
    act();
    setSettled((now) => new Set([...now, key]));
  };
  const rows = useMemo(
    () =>
      filter === 'check' ? nota.rows.filter((row) => row.check || settled.has(row.key)) : nota.rows,
    [filter, nota.rows, settled],
  );
  const missing =
    filter === 'check'
      ? nota.missing.filter((line) => line.check || settled.has(missingKey(line.itemId)))
      : nota.missing;
  const totals = notaTotals(nota.summary);
  const gap = notaGap(nota.summary);
  return (
    // Beside the page, `Columns` takes back a section's gap; the lines begin level with the page.
    <View style={[styles.lines, beside ? styles.linesBeside : null]}>
      {nota.status.text === null ? null : (
        <View style={styles.status}>
          {nota.status.action === null && !nota.status.problem ? (
            <ActivityIndicator color={color.primary} />
          ) : null}
          <Text
            style={[styles.statusText, nota.status.problem ? styles.problem : null]}
            testID={`${testID}.status`}
          >
            {nota.status.text}
          </Text>
        </View>
      )}
      {nota.status.action === 'again' ? (
        <TextButton
          label={notaActionLabel('again')}
          edge="start"
          onPress={nota.again}
          testID={`${testID}.again`}
        />
      ) : null}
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
          onChange={(next) => {
            onFilter(next);
            setSettled(new Set());
          }}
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
            beside={beside}
            selected={selected === row.key}
            onSelect={() => onSelect(row)}
            onPick={() => onPick(row)}
            onOpenPage={() => onOpenPage(row.page)}
            settled={settled.has(row.key)}
            onSettle={(act) => settle(row.key, act)}
            testID={`${testID}.row.${row.number}`}
          />
        ))}
      </Rows>
      {filter === 'check' && rows.length === 0 && missing.length === 0 && nota.rows.length > 0 ? (
        <Text style={styles.muted}>{tp('purchasing.receive.nota.noneToCheck')}</Text>
      ) : null}
      {missing.length === 0 ? null : (
        <View style={styles.missing} testID={`${testID}.missing`}>
          <Text style={styles.sectionTitle}>
            {tp('purchasing.receive.nota.missingTitle', { count: missing.length })}
          </Text>
          <Text style={styles.muted}>{tp('purchasing.receive.nota.missingHint')}</Text>
          <Rows>
            {missing.map((line) => (
              <View
                key={line.itemId}
                style={[styles.line, line.check ? styles.rowCheck : null]}
                testID={`${testID}.missing.${line.itemId}`}
              >
                <Text style={styles.name}>{line.name}</Text>
                <CountAndPrice
                  form={form}
                  itemId={line.itemId}
                  testID={`${testID}.missing.${line.itemId}`}
                />
                {line.check ? (
                  <View style={styles.actions}>
                    <Button
                      label={tp('purchasing.receive.nota.confirmMissing')}
                      variant="secondary"
                      size="compact"
                      onPress={() =>
                        settle(missingKey(line.itemId), () => nota.confirm(missingKey(line.itemId)))
                      }
                      testID={`${testID}.missing.${line.itemId}.confirm`}
                    />
                  </View>
                ) : settled.has(missingKey(line.itemId)) ? (
                  <SettledNote
                    onUndo={() => nota.unconfirm(missingKey(line.itemId))}
                    testID={`${testID}.missing.${line.itemId}.settled`}
                  />
                ) : null}
              </View>
            ))}
          </Rows>
        </View>
      )}
      <View style={styles.totals} testID={`${testID}.totals`}>
        {totals === null ? null : (
          <View style={styles.totalLine}>
            <Text style={styles.totalLabel}>{tp('purchasing.receive.nota.totalLabel')}</Text>
            <Text style={styles.totalValue}>{totals.total}</Text>
            {totals.match === true ? (
              <Chip
                label={tp('purchasing.receive.nota.totalMatch')}
                icon="success"
                tone="success"
              />
            ) : null}
          </View>
        )}
        {totals?.off == null ? null : (
          <View style={styles.reason}>
            <Chip label={totals.off} icon="warning" tone="warning" />
          </View>
        )}
        <View style={styles.totalLine}>
          <Text style={styles.totalLabel}>{tp('purchasing.receive.nota.receivedLabel')}</Text>
          <Text style={styles.received}>{formatMoney(receivedRp(form.counts, form.prices))}</Text>
        </View>
        {gap === null ? null : (
          <Text style={styles.muted} testID={`${testID}.gap`}>
            {gap}
          </Text>
        )}
      </View>
      <NoteInput form={form} testID={`${testID}.note`} />
    </View>
  );
}

/**
 * One line read off the nota: the ordered part it is leads, with the nota's words under it. A line
 * that matched cleanly is one quiet summary and opens to change it; a marked line is open from the
 * start, with why it is marked, the line on the page, and the way to say it is right.
 */
function NotaLine({
  row,
  form,
  nota,
  beside,
  selected,
  onSelect,
  onPick,
  onOpenPage,
  settled,
  onSettle,
  testID,
}: {
  readonly row: NotaRow;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly beside: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onPick: () => void;
  readonly onOpenPage: () => void;
  readonly settled: boolean;
  readonly onSettle: (act: () => void) => void;
  readonly testID: string;
}) {
  const [opened, setOpened] = useState(false);
  const open = opened || row.check || settled;
  const count = row.itemId === null ? row.qty : (form.counts[row.itemId] ?? 0);
  const price =
    row.itemId === null
      ? row.unitRp
      : form.prices[row.itemId] === undefined || form.prices[row.itemId] === ''
        ? null
        : Number(form.prices[row.itemId]);
  const summary = lineSummary(count, price);
  const page = nota.pages[row.page];
  const part = notaPartText(row);
  const head = (
    <>
      <Text style={styles.number}>{row.number}</Text>
      <View style={styles.rowText}>
        {/* No part yet: the nota's words lead, and the part field under them asks for one. */}
        {part.pick ? (
          <Text style={row.unclear ? styles.notaTitleUnclear : styles.name}>{row.text}</Text>
        ) : (
          <>
            <Text style={row.partName === null ? styles.noPart : styles.name}>{part.text}</Text>
            <Text style={row.unclear ? styles.notaTextUnclear : styles.muted}>
              {tp('purchasing.receive.nota.lineOnNota', { text: row.text })}
            </Text>
          </>
        )}
        {open || summary === '' ? null : <Text style={styles.muted}>{summary}</Text>}
      </View>
    </>
  );
  return (
    <View
      style={[
        styles.row,
        row.check ? styles.rowCheck : null,
        selected && beside ? styles.rowOn : null,
        selected && beside && !row.check ? styles.rowOnPlain : null,
      ]}
      testID={testID}
    >
      {row.check ? (
        // A marked line stays open; beside the page, a press shows it there.
        beside ? (
          <Pressable
            accessibilityRole="button"
            onPress={onSelect}
            style={[styles.rowHead, styles.rowHeadPress]}
            testID={`${testID}.head`}
          >
            {head}
          </Pressable>
        ) : (
          <View style={styles.rowHead} testID={`${testID}.head`}>
            {head}
          </View>
        )
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => {
            setOpened(!opened);
            onSelect();
          }}
          style={[styles.rowHead, styles.rowHeadPress]}
          testID={`${testID}.head`}
        >
          {head}
        </Pressable>
      )}
      {open ? (
        <View style={styles.rowBody}>
          {row.check ? (
            // Why it is marked, and, with no part to offer, the way to say it is right beside it.
            <InlineAction
              action={
                row.suggest === null ? (
                  <Button
                    label={notaConfirmLabel(row)}
                    variant="secondary"
                    size="compact"
                    onPress={() => onSettle(() => nota.confirm(row.key))}
                    testID={`${testID}.confirm`}
                  />
                ) : null
              }
            >
              <View style={styles.reason}>
                <Chip label={notaRowReason(row)} icon="warning" tone="warning" />
              </View>
            </InlineAction>
          ) : settled ? (
            <SettledNote
              onUndo={row.confirmed ? () => nota.unconfirm(row.key) : null}
              testID={`${testID}.settled`}
            />
          ) : null}
          {row.check && !beside && page !== undefined ? (
            row.top === null ? (
              <TextButton
                label={tp('purchasing.receive.nota.onPage', { number: row.page + 1 })}
                icon="photos"
                edge="start"
                onPress={onOpenPage}
                testID={`${testID}.page`}
              />
            ) : (
              <LineStrip
                page={page}
                top={row.top}
                onPress={onOpenPage}
                testID={`${testID}.strip`}
              />
            )
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${tp('purchasing.receive.nota.colPart')}: ${part.text}`}
            onPress={onPick}
            style={({ pressed }) => [styles.partBox, pressed ? styles.partPressed : null]}
            testID={`${testID}.part`}
          >
            <View style={styles.partText}>
              <Text style={styles.partLabel}>{tp('purchasing.receive.nota.colPart')}</Text>
              <Text
                style={
                  part.pick
                    ? styles.toPickSmall
                    : row.partName === null
                      ? styles.muted
                      : styles.partName
                }
              >
                {part.text}
              </Text>
            </View>
            <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
          </Pressable>
          {row.itemId === null ? (
            summary === '' ? null : (
              <Text style={styles.muted}>{summary}</Text>
            )
          ) : (
            <CountAndPrice
              form={form}
              itemId={row.itemId}
              caption={
                row.ordered === null
                  ? undefined
                  : tp('purchasing.receive.ordered', { qty: row.ordered })
              }
              testID={testID}
            />
          )}
          {row.check && row.suggest !== null ? (
            // The part it most likely is, or that it is right as it is.
            <View style={styles.actions}>
              {/* A box, not a button: a part's name is long and wraps. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tp('purchasing.receive.nota.suggest', {
                  name: row.suggest.name,
                })}
                onPress={() => {
                  const itemId = row.suggest!.itemId;
                  onSettle(() => nota.assign(row.key, itemId));
                }}
                style={({ pressed }) => [styles.suggest, pressed ? styles.partPressed : null]}
                testID={`${testID}.suggest`}
              >
                <Icon name="add" size={size.iconInline} color={color.primary} />
                <View style={styles.partText}>
                  <Text style={styles.partLabel}>{tp('purchasing.receive.nota.suggestLabel')}</Text>
                  <Text style={styles.suggestName}>{row.suggest.name}</Text>
                </View>
              </Pressable>
              <TextButton
                label={notaConfirmLabel(row)}
                edge="start"
                onPress={() => onSettle(() => nota.confirm(row.key))}
                testID={`${testID}.confirm`}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** A line settled while the lines to look at are listed: said done, with a way back. */
function SettledNote({
  onUndo,
  testID,
}: {
  readonly onUndo: (() => void) | null;
  readonly testID: string;
}) {
  return (
    <View style={styles.actions} testID={testID}>
      <Chip label={tp('purchasing.receive.nota.settled')} icon="success" tone="success" />
      {onUndo === null ? null : (
        <TextButton
          label={tp('purchasing.receive.nota.undo')}
          onPress={onUndo}
          testID={`${testID}.undo`}
        />
      )}
    </View>
  );
}

/** How many came and a piece's price, side by side when there is room. */
function CountAndPrice({
  form,
  itemId,
  caption,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  /** Under the count, such as how many are still to come. */
  readonly caption?: string | undefined;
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
          caption={caption}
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
  pageBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  pageTabsBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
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
  addText: { ...type.bodySm, fontWeight: '600', color: color.primary },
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
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderWidth: 2,
    borderRadius: radius.sm,
    borderColor: color.primary,
  },
  pageShape: { width: '100%' },
  stripPage: {
    position: 'absolute',
    left: 0,
    top: STRIP_HEIGHT / 2,
    width: `${STRIP_ZOOM * 100}%`,
  },
  strip: {
    height: STRIP_HEIGHT,
    overflow: 'hidden',
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  pickHead: { gap: 2, marginBottom: space.md },
  lines: { gap: space.sm, marginTop: space.sm },
  linesBeside: { marginTop: space.xl },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statusText: { ...type.body, color: color.text, flexShrink: 1 },
  row: { paddingVertical: space.md, gap: space.sm },
  rowCheck: {
    borderLeftWidth: 3,
    borderLeftColor: color.warning,
    paddingLeft: space.md,
    marginLeft: -space.md - 3,
  },
  // The line shown on the page: tinted, its controls kept off the tint's edges.
  rowOn: { backgroundColor: color.surfaceAlt, paddingRight: space.md },
  rowOnPlain: { paddingLeft: space.md, marginLeft: -space.md },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  rowHeadPress: { minHeight: 48 },
  rowText: { flex: 1, gap: 2 },
  noPart: { ...type.bodyBold, color: color.textMuted },
  toPick: { ...type.bodyBold, color: color.warning },
  toPickSmall: { ...type.body, color: color.warning, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  suggest: {
    flexBasis: '100%',
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.primary,
  },
  suggestName: { ...type.body, color: color.primary, fontWeight: '600' },
  notaTextUnclear: { ...type.bodySm, color: color.textMuted, fontStyle: 'italic' },
  notaTitleUnclear: { ...type.bodyBold, color: color.text, fontStyle: 'italic' },
  totals: {
    marginTop: space.lg,
    paddingTop: space.md,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
    gap: space.sm,
  },
  totalLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  totalLabel: { ...type.body, color: color.textMuted },
  totalValue: { ...type.bodyBold, color: color.text },
  received: { ...type.title, color: color.text },
  rowBody: { gap: space.sm, paddingLeft: 24 + space.sm },
  reason: { flexDirection: 'row' },
  number: { ...type.bodySm, color: color.textMuted, minWidth: 24, paddingTop: 2 },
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
