/**
 * ReceiveStep — what arrived on a placed order: each part opens at what is still to come, and the
 * buyer sets what actually came, with the buy price per piece from the supplier's nota when they
 * have it (it can be filled in later). Saving adds it all to this store's stock in one go.
 *
 * Once a photo of the nota is read, the step becomes its check (until then the ordinary lines stay,
 * under the page): every line read off it with the
 * ordered part it is, how many came and a piece's price, and under them the nota's total beside what
 * is received. Lines to look at are marked with why and can be listed alone. On a tablet the page
 * sits beside the lines with the line picked banded on it; on a phone each marked line shows its own
 * strip of the page, and the pages open full screen. A line's part is changed on a pick step.
 *
 * Something the supplier sent that was never ordered is added too, from its nota line or by hand,
 * and says so wherever it stands.
 */
import { amountDigits, formatMoney, joinFactsWhole, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  ChipRow,
  InlineAction,
  Columns,
  Icon,
  PhotoViewer,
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
  useRevealInRow,
  useViewport,
} from '@bolusi/ui';
import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { INVENTORY_PERMISSION, MAX_UNIT_COST } from '../../inventory/constants.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { PartForm } from '../../inventory/screens/PartForm.js';
import { PickPartStep } from '../../inventory/screens/PickPartStep.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { PaperStrip, usePageAspect } from '../../screen-kit/screens/paper-strip.js';
import { PickStep } from '../../screen-kit/screens/pick.js';
import { OddCostNote } from '../../inventory/screens/OddCostNote.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import { isUnordered, stillToCome, type OrderDetailRow } from '../queries.js';
import {
  missingKey,
  notaActionLabel,
  notaAddLabel,
  notaConfirmLabel,
  notaFilterLabels,
  notaPartText,
  notaTogetherText,
  notaGap,
  notaTotals,
  notaUnchecked,
  receivedRp,
  useReceiveForm,
  type NotaPage,
  type Goods,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';
import { useRemovePage } from './remove-page.js';
import { RepeatNotice, useRepeatAsk } from './repeat-page.js';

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
  const { runner, nota } = form;
  const [picking, setPicking] = useState<NotaRow | null>(null);
  // A part never ordered being added: found on the parts list, or new to it.
  const [adding, setAdding] = useState<{
    /** The nota line it is; null by hand. */
    readonly key: string | null;
    readonly text: string;
    readonly isNew: boolean;
  } | null>(null);
  const addsParts = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.manageItems);
  const [viewing, setViewing] = useState<number | null>(null);
  const [pageAt, setPageAt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  // Kept here, so coming back from picking a part keeps the list as it was.
  const [filter, setFilter] = useState<NotaFilter>('all');
  const removal = useRemovePage((mediaId) => nota?.remove(mediaId), `${testID}.nota`);
  const saving = useRepeatAsk(nota?.repeat ?? null, 'receive', form.save, `${testID}.nota`);
  const viewport = useViewport();
  const reviewing = nota !== null && nota.pages.length > 0;
  // Beside the lines when the screen holds two columns (as `Columns` decides); on a phone the
  // lines lead, each marked one showing its own strip of the page, and the pages open full screen.
  const beside = Math.min(viewport.width, size.wideMax) - space.lg * 2 >= twoColumnsMin;

  if (picking !== null && nota !== null) {
    return (
      <NotaPick
        chrome={chrome}
        goods={form.goods}
        nota={nota}
        row={picking}
        onDone={() => setPicking(null)}
        testID={`${testID}.nota.pick`}
      />
    );
  }

  if (adding !== null) {
    const add = (item: Goods): void => {
      form.addGoods(item, adding.key);
      setAdding(null);
    };
    return adding.isNew ? (
      <PartForm
        chrome={chrome}
        name={adding.text}
        arriving
        onDone={(id, name) => add({ id, name })}
        onCancel={() => setAdding({ ...adding, isNew: false })}
        testID={`${testID}.newPart`}
      />
    ) : (
      <PickPartStep
        chrome={chrome}
        owner="own"
        title={tp('purchasing.receive.addOther')}
        start={adding.text}
        picked={new Set(form.goods.map((line) => line.itemId))}
        onPick={add}
        onAddNew={addsParts ? (text) => setAdding({ ...adding, text, isNew: true }) : undefined}
        onCancel={() => setAdding(null)}
        testID={`${testID}.add`}
      />
    );
  }

  const select = (row: NotaRow): void => {
    setSelected(row.key);
    setPageAt(row.page);
  };
  const onAdd = (row: NotaRow | null): void => {
    setAdding({ key: row?.key ?? null, text: row?.text ?? '', isNew: false });
  };
  const marked = nota?.rows.find((row) => row.key === selected) ?? null;

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.receive.title')}
      dirty={form.dirty}
      onBack={onCancel}
      primaryLabel={tp('purchasing.receive.save')}
      // A price far from the last one is asked about first, then a page received before.
      onPrimary={() => {
        if (form.odd.passes()) saving.go();
      }}
      primaryDisabled={form.total === 0 || form.waiting !== null}
      primaryHint={form.waiting ?? tp('purchasing.receive.nothing')}
      question={notaUnchecked(nota?.summary ?? null) ?? undefined}
      asks={form.odd.message}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      wide={reviewing}
      overlay={
        viewing === null || nota === null ? (
          (saving.sheet ?? removal.sheet)
        ) : (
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
              onRemove={removal.ask}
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
              onAdd={onAdd}
              onOpenPage={setViewing}
              onRemove={removal.ask}
              testID={`${testID}.nota`}
            />
          }
        />
      ) : reviewing ? (
        <View testID={`${testID}.nota`}>
          <NotaPageBar
            nota={nota}
            onOpen={setViewing}
            onRemove={removal.ask}
            testID={`${testID}.nota`}
          />
          <NotaLines
            form={form}
            nota={nota}
            beside={false}
            filter={filter}
            onFilter={setFilter}
            selected={selected}
            onSelect={select}
            onPick={setPicking}
            onAdd={onAdd}
            onOpenPage={setViewing}
            onRemove={removal.ask}
            testID={`${testID}.nota`}
          />
        </View>
      ) : (
        <>
          {/* Which delivery this is, as two from one supplier look alike. */}
          <Text style={styles.from}>{joinFactsWhole([order.supplierName, order.orderNumber])}</Text>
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
          <OrderedLines form={form} testID={testID} />
          <AddOther onPress={() => onAdd(null)} testID={testID} />
          <NoteInput form={form} testID={`${testID}.note`} />
        </>
      )}
    </FlowScreen>
  );
}

/** The parts still to come, as ordered: how many came of each, and a piece's price. */
function OrderedLines({ form, testID }: { readonly form: ReceiveForm; readonly testID: string }) {
  const { counts } = form;
  const lines = receiveLines(form.goods, counts);
  return (
    <>
      <Rows>
        {lines.shown.map((line) => (
          <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
            {isUnordered(line) ? (
              <AddedName form={form} line={line} testID={`${testID}.line.${line.itemId}`} />
            ) : (
              <Text style={styles.name}>{line.name}</Text>
            )}
            <QuantityStepper
              label={tp('purchasing.receive.arrived')}
              value={counts[line.itemId] ?? 0}
              onChange={(qty) => form.setCount(line.itemId, qty)}
              min={0}
              max={MAX_LINE_QTY}
              decreaseLabel={tp('purchasing.form.decrease')}
              increaseLabel={tp('purchasing.form.increase')}
              caption={receiveHint(line, counts[line.itemId] ?? 0)}
              captionTone={isUnordered(line) ? 'warning' : undefined}
              testID={`${testID}.line.${line.itemId}.qty`}
            />
            {form.pricesShown && (counts[line.itemId] ?? 0) > 0 ? (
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
    </>
  );
}

/** An added part's name, with the way to take it out again beside it. */
function AddedName({
  form,
  line,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly line: { readonly itemId: string; readonly name: string };
  readonly testID: string;
}) {
  return (
    <InlineAction
      action={
        <TextButton
          label={tp('purchasing.form.remove')}
          accessibilityLabel={`${tp('purchasing.form.remove')} ${line.name}`}
          tone="danger"
          edge="end"
          onPress={() => form.removeGoods(line.itemId)}
          testID={`${testID}.remove`}
        />
      }
    >
      <Text style={styles.name}>{line.name}</Text>
    </InlineAction>
  );
}

/** Adds something the supplier sent that was never ordered. */
function AddOther({ onPress, testID }: { readonly onPress: () => void; readonly testID: string }) {
  return (
    <View style={styles.addOther}>
      <TextButton
        label={tp('purchasing.receive.addOther')}
        icon="add"
        edge="start"
        onPress={onPress}
        testID={`${testID}.addOther`}
      />
    </View>
  );
}

/**
 * The part a nota line is, picked from the order: the line as read leads, so it is in view while
 * choosing; the parts no line took yet come first, and "none" is last.
 */
function NotaPick({
  chrome,
  goods,
  nota,
  row,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly goods: ReceiveForm['goods'];
  readonly nota: NotaScan;
  readonly row: NotaRow;
  readonly onDone: () => void;
  readonly testID: string;
}) {
  const runtime = usePurchasingRuntime();
  const taken = new Map(
    nota.rows.flatMap((one) =>
      one.itemId !== null && one.leads ? [[one.itemId, one.number]] : [],
    ),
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
          {row.packs ? null : <Text style={styles.muted}>{lineSummary(row.qty, row.unitRp)}</Text>}
          {page === undefined || row.top === null ? null : (
            <PaperStrip
              load={runtime.loadPhoto ?? NO_PHOTO}
              page={page.ref}
              top={row.top}
              testID={`${testID}.strip`}
            />
          )}
        </View>
      }
      options={[
        ...[...goods]
          .sort((a, b) => Number(taken.has(a.itemId)) - Number(taken.has(b.itemId)))
          .map((line) => ({
            id: line.itemId,
            title: line.name,
            detail: [
              isUnordered(line)
                ? tp('purchasing.order.unordered')
                : tp('purchasing.receive.ordered', { qty: stillToCome(line) }),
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
  onRemove,
  testID,
}: {
  readonly nota: NotaScan;
  readonly onOpen: (index: number) => void;
  readonly onRemove: (page: NotaPage) => void;
  readonly testID: string;
}) {
  return (
    // The pages in one row that scrolls sideways, and the way to add one always in view beside it.
    <View style={styles.pageBar} testID={`${testID}.pages`}>
      <View style={styles.pageRow}>
        <ChipRow bleed={false} testID={`${testID}.pageRow`}>
          {nota.pages.map((page, index) => (
            <InPageRow
              key={page.mediaId}
              shown={page.stage === 'reading'}
              style={[styles.tab, styles.tabOn, styles.tabWithRemove]}
            >
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={tp('purchasing.receive.nota.pageOf', {
                  number: page.number,
                  pages: nota.pages.length,
                })}
                onPress={() => onOpen(index)}
                style={({ pressed }) => [styles.tabLabel, pressed ? styles.partPressed : null]}
                testID={`${testID}.page.${page.number}`}
              >
                {page.stage === 'read' || page.stage === 'reading' ? null : (
                  <Icon name="warning" size={size.iconInline} color={color.warning} />
                )}
                <Text style={styles.tabTextOn}>
                  {tp('purchasing.receive.nota.page', { number: page.number })}
                </Text>
              </Pressable>
              <RemovePage page={page} onRemove={onRemove} testID={testID} />
            </InPageRow>
          ))}
        </ChipRow>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={notaActionLabel('add')}
        onPress={nota.take}
        style={({ pressed }) => [styles.tab, styles.tabAdd, pressed ? styles.partPressed : null]}
        testID={`${testID}.add`}
      >
        <Icon name="camera" size={size.iconInline} color={color.primary} />
        <Text style={styles.addText}>{tp('purchasing.receive.nota.addShort')}</Text>
      </Pressable>
    </View>
  );
}

/** A page in the sideways row, scrolled into sight while it is the one to look at. */
function InPageRow({
  shown,
  style,
  children,
}: {
  readonly shown: boolean;
  readonly style: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const reveal = useRevealInRow();
  const box = useRef<{ x: number; width: number } | null>(null);
  useEffect(() => {
    if (shown && box.current !== null) reveal?.(box.current.x, box.current.width, true);
  }, [shown, reveal]);
  return (
    <View
      style={style}
      onLayout={(event) => {
        const { x, width } = event.nativeEvent.layout;
        box.current = { x, width };
        if (shown) reveal?.(x, width);
      }}
    >
      {children}
    </View>
  );
}

/** Takes a page taken by mistake out of the form, with what was read off it. */
function RemovePage({
  page,
  onRemove,
  testID,
}: {
  readonly page: NotaPage;
  readonly onRemove: (page: NotaPage) => void;
  readonly testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tp('purchasing.notaOrder.removePage', { number: page.number })}
      onPress={() => onRemove(page)}
      hitSlop={space.xs}
      style={({ pressed }) => [styles.tabRemove, pressed ? styles.partPressed : null]}
      testID={`${testID}.page.${page.number}.remove`}
    >
      <Icon name="close" size={size.iconInline} color={color.textMuted} />
    </Pressable>
  );
}

/** Beside the lines: the page, the line picked banded on it, the pages and another to add. */
function NotaPages({
  nota,
  at,
  onAt,
  mark,
  onOpen,
  onRemove,
  testID,
}: {
  readonly nota: NotaScan;
  readonly at: number;
  readonly onAt: (index: number) => void;
  readonly mark: NotaRow | null;
  readonly onOpen: (index: number) => void;
  readonly onRemove: (page: NotaPage) => void;
  readonly testID: string;
}) {
  const index = Math.min(at, nota.pages.length - 1);
  const page = nota.pages[index]!;
  return (
    <View style={styles.pages} testID={`${testID}.pages`}>
      <View style={styles.pageTabsBar}>
        <View style={styles.pageRow}>
          <ChipRow bleed={false} testID={`${testID}.pageRow`}>
            {nota.pages.map((one, i) => (
              <InPageRow key={one.mediaId} shown={i === index} style={styles.tabLabel}>
                <PageTab
                  page={one}
                  on={i === index}
                  onPress={() => onAt(i)}
                  testID={`${testID}.page.${one.number}`}
                />
                {i === index ? <RemovePage page={one} onRemove={onRemove} testID={testID} /> : null}
              </InPageRow>
            ))}
          </ChipRow>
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

/** A marked line's band, as a share of the page's height. */
const BAND = 0.034;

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

/** Where the reading stands, then the ordinary lines until a page is read, and after that every line read with its part, count and price, and the totals. */
function NotaLines({
  form,
  nota,
  beside,
  filter,
  onFilter,
  selected,
  onSelect,
  onPick,
  onAdd,
  onOpenPage,
  onRemove,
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
  /** Finds the part of Barang a nota line is, or one by hand (null). */
  readonly onAdd: (row: NotaRow | null) => void;
  readonly onOpenPage: (index: number) => void;
  readonly onRemove: (page: Pick<NotaPage, 'mediaId' | 'number' | 'stage'>) => void;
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
  const labels = notaFilterLabels(nota);
  return (
    // Beside the page, `Columns` takes back a section's gap; the lines begin level with the page.
    <View style={[styles.lines, beside ? styles.linesBeside : null]}>
      {nota.repeat === null ? null : (
        <RepeatNotice repeat={nota.repeat} onRemove={onRemove} testID={`${testID}.repeat`} />
      )}
      {nota.status.text === null ? null : (
        <View style={styles.status}>
          {!nota.status.problem ? <ActivityIndicator color={color.primary} /> : null}
          <Text
            style={[styles.statusText, nota.status.problem ? styles.problem : null]}
            testID={`${testID}.status`}
          >
            {nota.status.text}
          </Text>
        </View>
      )}
      {nota.status.action === 'again' || nota.status.action === 'stopWaiting' ? (
        <TextButton
          label={notaActionLabel(nota.status.action)}
          edge="start"
          onPress={nota[nota.status.action]}
          testID={`${testID}.${nota.status.action}`}
        />
      ) : null}
      {nota.summary === null ? <OrderedLines form={form} testID={`${testID}.ordered`} /> : null}
      {nota.rows.length === 0 ? null : (
        <SegmentedControl
          options={[
            { value: 'all', label: labels.all },
            { value: 'check', label: labels.check },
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
            onAdd={() => onAdd(row)}
            onOpenPage={() => onOpenPage(row.page)}
            settled={settled.has(row.key)}
            onSettle={(act) => settle(row.key, act)}
            onCount={() =>
              row.check ? setSettled((now) => new Set([...now, row.key])) : undefined
            }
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
      {nota.summary === null || form.byHand.length === 0 ? null : (
        <View style={styles.missing} testID={`${testID}.added`}>
          <Text style={styles.sectionTitle}>
            {tp('purchasing.receive.addedTitle', { count: form.byHand.length })}
          </Text>
          <Rows>
            {form.byHand.map((line) => (
              <View key={line.itemId} style={styles.line}>
                <AddedName form={form} line={line} testID={`${testID}.added.${line.itemId}`} />
                <CountAndPrice
                  form={form}
                  itemId={line.itemId}
                  caption={tp('purchasing.order.unordered')}
                  captionTone="warning"
                  testID={`${testID}.added.${line.itemId}`}
                />
              </View>
            ))}
          </Rows>
        </View>
      )}
      <AddOther onPress={() => onAdd(null)} testID={testID} />
      {nota.summary === null ? null : (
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
      )}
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
  onAdd,
  onOpenPage,
  settled,
  onSettle,
  onCount,
  testID,
}: {
  readonly row: NotaRow;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly beside: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onPick: () => void;
  readonly onAdd: () => void;
  readonly onOpenPage: () => void;
  readonly settled: boolean;
  readonly onSettle: (act: () => void) => void;
  /** Its count is being typed. */
  readonly onCount: () => void;
  readonly testID: string;
}) {
  const runtime = usePurchasingRuntime();
  const [opened, setOpened] = useState(false);
  const open = opened || row.check;
  // Only the line that leads its part holds the part's count and price; any other shows its own.
  const partId = row.leads ? row.itemId : null;
  const count = partId === null ? row.qty : (form.counts[partId] ?? 0);
  const price = partId === null ? row.unitRp : Number(form.prices[partId] ?? '') || null;
  // A count of packs is no count of pieces.
  const summary = partId === null && row.packs ? '' : lineSummary(count, price);
  // Saying the line is right: always the quiet text action, so it reads the same on every row.
  const confirm = (
    <TextButton
      label={notaConfirmLabel(row)}
      edge="start"
      onPress={() => {
        setOpened(false);
        onSettle(() => nota.confirm(row.key));
      }}
      testID={`${testID}.confirm`}
    />
  );
  const undo = nota.undo(row);
  const page = nota.pages[row.page];
  const part = notaPartText(row);
  const together = notaTogetherText(row);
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
        {together === null ? null : <Text style={styles.muted}>{together}</Text>}
        {row.unordered && !(open && row.leads) ? (
          <Text style={styles.unordered}>{tp('purchasing.order.unordered')}</Text>
        ) : null}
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
            <View style={styles.reason}>
              {row.why.map((why) => (
                <Chip key={why} label={why} icon="warning" tone="warning" />
              ))}
            </View>
          ) : settled ? (
            <SettledNote onUndo={undo} testID={`${testID}.settled`} />
          ) : null}
          {(row.check || settled) && !beside && page !== undefined ? (
            row.top === null ? (
              <TextButton
                label={tp('purchasing.receive.nota.onPage', { number: row.page + 1 })}
                icon="photos"
                edge="start"
                onPress={onOpenPage}
                testID={`${testID}.page`}
              />
            ) : (
              <PaperStrip
                load={runtime.loadPhoto ?? NO_PHOTO}
                page={page.ref}
                top={row.top}
                onPress={onOpenPage}
                label={tp('purchasing.receive.nota.onPage', { number: page.number })}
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
          {partId === null ? (
            // Not counted here: the line's own count and price.
            summary === '' ? null : (
              <Text style={styles.muted}>{summary}</Text>
            )
          ) : (
            <CountAndPrice
              form={form}
              itemId={partId}
              caption={
                row.ordered !== null
                  ? tp('purchasing.receive.ordered', { qty: row.ordered })
                  : row.unordered
                    ? tp('purchasing.order.unordered')
                    : undefined
              }
              captionTone={row.unordered ? 'warning' : undefined}
              onCount={() => {
                // A count typed over what the nota says settles the line at the first digit: it
                // stays open, in its place, until the person closes it.
                if (row.check) setOpened(true);
                onCount();
              }}
              testID={testID}
            />
          )}
          {row.check ? (
            // The part it most likely is, one never ordered to add, or that it is right as it is.
            <View style={styles.actions}>
              {row.suggest === null ? null : (
                // A box, not a button: a part's name is long and wraps.
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const itemId = row.suggest!.itemId;
                    onSettle(() => nota.assign(row.key, itemId));
                  }}
                  style={({ pressed }) => [styles.suggest, pressed ? styles.partPressed : null]}
                  testID={`${testID}.suggest`}
                >
                  <Icon name="check" size={size.iconInline} color={color.primary} />
                  <Text style={styles.suggestName}>
                    {tp('purchasing.receive.nota.suggest', { name: row.suggest.name })}
                  </Text>
                </Pressable>
              )}
              {row.itemId === null ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const { offer } = row;
                    if (offer === null) return onAdd();
                    onSettle(() => form.addGoods(offer, row.key));
                  }}
                  style={({ pressed }) => [styles.suggest, pressed ? styles.partPressed : null]}
                  testID={`${testID}.add`}
                >
                  <Icon name="add" size={size.iconInline} color={color.primary} />
                  <Text style={styles.suggestName}>{notaAddLabel(row)}</Text>
                </Pressable>
              ) : null}
              {confirm}
            </View>
          ) : null}
        </View>
      ) : settled ? (
        <View style={styles.rowBody}>
          <SettledNote onUndo={undo} testID={`${testID}.settled`} />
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
  captionTone,
  onCount,
  testID,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  /** Under the count, such as how many are still to come. */
  readonly caption?: string | undefined;
  readonly captionTone?: 'warning' | undefined;
  readonly onCount?: (() => void) | undefined;
  readonly testID: string;
}) {
  return (
    <View style={styles.countPrice}>
      <View style={styles.count}>
        <QuantityStepper
          key={itemId}
          label={tp('purchasing.receive.arrived')}
          value={form.counts[itemId] ?? 0}
          onChange={(qty) => {
            onCount?.();
            form.setCount(itemId, qty);
          }}
          min={0}
          max={MAX_LINE_QTY}
          decreaseLabel={tp('purchasing.form.decrease')}
          increaseLabel={tp('purchasing.form.increase')}
          caption={caption}
          captionTone={captionTone}
          testID={`${testID}.qty`}
        />
      </View>
      {form.pricesShown && (form.counts[itemId] ?? 0) > 0 ? (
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
    <View>
      <TextInput
        label={tp('purchasing.receive.price')}
        value={rupiahFieldText(form.prices[itemId] ?? '', MAX_UNIT_COST)}
        onChangeText={(next) => {
          if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
          form.setPrice(itemId, amountDigits(next));
        }}
        keyboardType="number-pad"
        selectTextOnFocus
        testID={testID}
      />
      <OddCostNote text={form.odd.noteOf(itemId)} testID={`${testID}.odd`} />
    </View>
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
  addOther: { alignItems: 'flex-start', marginTop: space.sm },
  from: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  take: { alignSelf: 'stretch', marginBottom: space.md },
  noteField: { marginTop: space.xl },
  complete: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  line: { paddingVertical: space.md, gap: space.sm },
  name: { ...type.bodyBold, color: color.text },
  unordered: { ...type.bodySm, color: color.warning, fontWeight: '600' },
  muted: { ...type.bodySm, color: color.textMuted },
  problem: { color: color.warning },
  pages: { gap: space.sm },
  pageBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  // As wide as its pages, up to the room the way to add one leaves.
  pageRow: { flexShrink: 1, minWidth: 0 },
  pageTabsBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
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
  tabLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 36 },
  tabWithRemove: { paddingRight: 0 },
  // Its label ends on the content's edge.
  tabAdd: { paddingRight: 0, marginLeft: 'auto' },
  tabRemove: { width: 40, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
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
    maxWidth: '100%',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.primary,
  },
  suggestName: { ...type.bodySm, color: color.primary, fontWeight: '600', flexShrink: 1 },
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
  reason: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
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
