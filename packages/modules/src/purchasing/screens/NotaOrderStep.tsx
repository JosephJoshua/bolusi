/**
 * "Isi dari foto nota" on the phone: the nota's pages are photographed, the server's AI reads them,
 * and each line shows the part it was matched to. A line is changed or left out with a tap; the
 * parts fill the order together. The rules live in `useNotaOrderFill`.
 */
import { t } from '@bolusi/i18n';
import type { ThumbnailRef } from '@bolusi/schemas';
import {
  color,
  Icon,
  ListRow,
  Rows,
  SearchField,
  size,
  space,
  Text,
  TextButton,
  type,
  ValueText,
} from '@bolusi/ui';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useSettledValue, type ThumbnailLoader } from '../../screen-kit/index.js';
import { PaperStrip } from '../../screen-kit/screens/paper-strip.js';
import { NotaViewer } from './nota-viewer.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tp } from '../i18n.js';
import {
  notaOrderApplyLabel,
  notaOrderLineMissing,
  notaOrderLineName,
  notaOrderLineSaid,
  notaOrderLineWhy,
  notaOrderSkippedNote,
  notaOrderStatus,
  useNotaOrderFill,
  type NotaOrderDraft,
  type NotaOrderResult,
} from '../nota-order-fill.js';
import { useNotaPartSearch } from '../nota-sources.js';
import { usePurchasingRuntime } from '../runtime.js';
import type { NotaOrderItem, NotaOrderLine } from '../nota-order.js';
import { useRemovePage } from './remove-page.js';
import { RepeatNotice, useRepeatAsk } from './repeat-page.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function NotaOrderStep({
  chrome,
  order,
  onDone,
  onCancel,
  testID = 'purchasing.notaOrder',
}: {
  readonly chrome: ScreenChrome;
  /** The order being written, with the pages it has already. */
  readonly order: NotaOrderDraft;
  /** The checked lines and the pages, for the order being written. */
  readonly onDone: (nota: NotaOrderResult) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const fill = useNotaOrderFill(order);
  const runtime = usePurchasingRuntime();
  const load = runtime.loadPhoto ?? NO_PHOTO;
  const [viewing, setViewing] = useState<number | null>(null);
  const [picking, setPicking] = useState<NotaOrderLine | null>(null);
  const removal = useRemovePage(fill.remove, testID);
  const filling = useRepeatAsk(fill.repeat, 'order', () => onDone(fill.result()), testID);
  // The step is for a photo: the camera opens at once, and the screen waits behind it.
  const opened = useRef((order.notaPhotos?.length ?? 0) > 0);
  const { take } = fill;
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    take();
  }, [take]);
  if (picking !== null) {
    return (
      <PickPartForLine
        chrome={chrome}
        line={picking}
        page={fill.pages[picking.page]?.ref ?? null}
        load={load}
        onPick={(item) => {
          fill.choose(picking.key, item);
          setPicking(null);
        }}
        onBack={() => setPicking(null)}
        testID={`${testID}.pick`}
      />
    );
  }
  const status = notaOrderStatus(fill);
  const { none } = fill;
  const said = notaOrderSkippedNote(fill);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.notaOrder.title')}
      dirty={fill.changed}
      onBack={onCancel}
      // Until a page is taken, taking it is the step.
      primaryLabel={none ? tp('purchasing.notaOrder.take') : notaOrderApplyLabel(fill)}
      onPrimary={none ? fill.take : filling.go}
      primaryDisabled={none ? !fill.canTake : (fill.ready === 0 && !fill.byHand) || fill.busy}
      // Lines that stay out, said over the button so none is dropped unseen.
      {...(none || said === null ? {} : fill.byHand ? { question: said } : { asks: said })}
      busy={fill.runner.busy}
      errorCode={fill.runner.errorCode}
      onClearError={fill.runner.clearError}
      overlay={
        viewing === null ? (
          (filling.sheet ?? removal.sheet)
        ) : (
          <NotaViewer
            pages={fill.pages}
            index={viewing}
            onClose={() => setViewing(null)}
            testID={`${testID}.viewer`}
          />
        )
      }
      testID={testID}
    >
      {none ? (
        <Text style={styles.intro} testID={`${testID}.start`}>
          {tp('purchasing.notaOrder.start')}
        </Text>
      ) : (
        <View testID={`${testID}.pages`}>
          <View style={styles.pages}>
            {fill.pages.map((page, i) => (
              <View
                key={page.mediaId}
                style={styles.page}
                testID={`${testID}.page.${String(i + 1)}`}
              >
                {page.stage === 'reading' && page.unsent !== true ? (
                  <ActivityIndicator size="small" color={color.primary} />
                ) : (
                  <Icon name="photos" size={18} color={color.textMuted} />
                )}
                <Text style={styles.pageText}>
                  {tp('purchasing.notaOrder.page', { number: i + 1 })}
                </Text>
                <TextButton
                  label={tp('purchasing.form.remove')}
                  accessibilityLabel={tp('purchasing.notaOrder.removePage', { number: i + 1 })}
                  onPress={() => removal.ask({ ...page, number: i + 1 })}
                  edge="end"
                  testID={`${testID}.page.${String(i + 1)}.remove`}
                />
              </View>
            ))}
          </View>
          {fill.canTake ? (
            <View style={styles.actions}>
              <TextButton
                label={tp('purchasing.receive.nota.add')}
                icon="camera"
                edge="start"
                onPress={fill.take}
                testID={`${testID}.add`}
              />
            </View>
          ) : null}
          {fill.repeat === null ? null : (
            <RepeatNotice repeat={fill.repeat} onRemove={removal.ask} testID={`${testID}.repeat`} />
          )}
          {status.text === null ? null : (
            <View style={styles.status}>
              <Text
                style={status.problem ? styles.problem : styles.muted}
                testID={`${testID}.status`}
              >
                {status.text}
              </Text>
              {status.again === null ? null : (
                <TextButton
                  label={tp('purchasing.receive.nota.again')}
                  onPress={status.again}
                  edge="end"
                  testID={`${testID}.again`}
                />
              )}
            </View>
          )}
        </View>
      )}
      {fill.lines.length === 0 ? null : (
        <Section title={tp('purchasing.notaOrder.lines')} testID={`${testID}.lines`}>
          {fill.supplier === null ? null : (
            <Text style={styles.supplier} testID={`${testID}.supplier`}>
              {tp('purchasing.notaOrder.supplier', { name: fill.supplier.name })}
            </Text>
          )}
          <Rows>
            {fill.lines.map((line) => (
              <NotaLineRow
                key={line.key}
                line={line}
                page={fill.pages[line.page]?.ref ?? null}
                load={load}
                onOpenPage={() => setViewing(line.page)}
                onChange={() => setPicking(line)}
                testID={`${testID}.line.${line.key}`}
              />
            ))}
          </Rows>
        </Section>
      )}
    </FlowScreen>
  );
}

/** One nota line: the part it is ordered as, the nota's own words, how many, and a way to change it. */
function NotaLineRow({
  line,
  page,
  load,
  onOpenPage,
  onChange,
  testID,
}: {
  readonly line: NotaOrderLine;
  /** The photo it was read from. */
  readonly page: ThumbnailRef | null;
  readonly load: ThumbnailLoader;
  readonly onOpenPage: () => void;
  readonly onChange: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const why = notaOrderLineMissing(line) ?? notaOrderLineWhy(line);
  return (
    <View style={styles.line} testID={testID}>
      <View style={styles.saidRow}>
        <View style={styles.names}>
          <ValueText lines={3} style={styles.lineName} testID={`${testID}.name`}>
            {notaOrderLineName(line)}
          </ValueText>
          {line.item === null ? null : (
            <ValueText lines={3} style={styles.details}>
              {notaOrderLineSaid(line)}
            </ValueText>
          )}
          {why === null ? null : (
            <View style={styles.whyRow}>
              <Icon name="warning" size={size.iconInline} color={color.warning} />
              <Text style={styles.why} testID={`${testID}.why`}>
                {why}
              </Text>
            </View>
          )}
        </View>
        <TextButton
          label={tp(
            line.item === null ? 'purchasing.notaOrder.pick' : 'purchasing.notaOrder.change',
          )}
          accessibilityLabel={tp('purchasing.notaOrder.pickFor', { text: line.text })}
          onPress={onChange}
          edge="end"
          testID={`${testID}.change`}
        />
      </View>
      {why === null || page === null || line.top === null ? null : (
        <PaperStrip
          load={load}
          page={page}
          top={line.top}
          onPress={onOpenPage}
          label={tp('purchasing.receive.nota.onPage', { number: line.page + 1 })}
          testID={`${testID}.strip`}
        />
      )}
    </View>
  );
}

/** The part a nota line is: the parts list searched from the nota's words, or none. */
function PickPartForLine({
  chrome,
  line,
  page,
  load,
  onPick,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly line: NotaOrderLine;
  readonly page: ThumbnailRef | null;
  readonly load: ThumbnailLoader;
  readonly onPick: (item: NotaOrderItem | null) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const search = useNotaPartSearch();
  const [text, setText] = useState(line.text);
  const settled = useSettledValue(text.trim());
  const [found, setFound] = useState<readonly NotaOrderItem[]>(line.choices);
  useEffect(() => {
    let live = true;
    void search(settled).then(
      (rows) => {
        if (live) setFound(rows);
      },
      () => {
        if (live) setFound([]);
      },
    );
    return () => {
      live = false;
    };
  }, [search, settled]);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.notaOrder.pick')}
      dirty={false}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Text style={styles.details}>
        {tp('purchasing.receive.nota.lineOnNota', { text: line.text })}
      </Text>
      {page === null || line.top === null ? null : (
        <View style={styles.search}>
          <PaperStrip load={load} page={page} top={line.top} testID={`${testID}.strip`} />
        </View>
      )}
      <View style={styles.search}>
        <SearchField
          placeholder={tp('purchasing.form.addPart')}
          accessibilityLabel={t('core.action.search')}
          clearLabel={t('core.action.clearSearch')}
          value={text}
          onChangeText={setText}
          testID={`${testID}.search`}
        />
      </View>
      <Rows style={styles.bleed}>
        {found.map((item) => (
          <ListRow
            key={item.id}
            primaryText={item.name}
            item
            selected={line.item?.id === item.id}
            onPress={() => onPick(item)}
            testID={`${testID}.item.${item.id}`}
          />
        ))}
        {found.length === 0 ? <Text style={styles.muted}>{t('core.status.noMatches')}</Text> : null}
        {line.item === null ? null : (
          <ListRow
            primaryText={tp('purchasing.notaOrder.leaveOut')}
            selected={false}
            onPress={() => onPick(null)}
            testID={`${testID}.leaveOut`}
          />
        )}
      </Rows>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // Choice rows reach through the gutter, so their text sits on the column's edge.
  bleed: { marginHorizontal: -space.lg },
  intro: { ...type.body, color: color.textMuted },
  pages: { gap: space.xs },
  page: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  pageText: { ...type.body, color: color.text, flex: 1 },
  actions: { flexDirection: 'row', marginTop: space.sm },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginTop: space.md,
  },
  problem: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  muted: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  supplier: { ...type.bodySm, color: color.textMuted, marginBottom: space.xs },
  line: { paddingVertical: space.md, gap: space.sm },
  saidRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  names: { flex: 1, gap: space.xs },
  lineName: { ...type.bodySm, fontWeight: '600', color: color.text },
  details: { ...type.bodySm, color: color.textMuted },
  whyRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  why: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  search: { marginVertical: space.md },
});
