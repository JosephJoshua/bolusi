/**
 * A Tanya AI answer on the phone (docs/ai.md, "Answering a question"): its words in paragraphs and
 * points, and under the line that names it, the chart, records or report they came from.
 */
import type {
  AnswerBlock,
  AnswerData,
  AnswerNote,
  AnswerRow,
  AnswerSection,
  AnswerSource,
  AnswerSpan,
  AnswerList,
} from '@bolusi/device/models/assistant/answer';
import { listTitle, otherSourcesLabel, shownList } from '@bolusi/device/models/assistant/answer';
import { t } from '@bolusi/i18n';
import { useHeldRecords, type HeldRecords } from '@bolusi/modules/screen-kit';
import { screenTitle, type ScreenOpener } from '@bolusi/modules/repair';
import type { ChartSpec } from '@bolusi/schemas';
import {
  Button,
  TextButton,
  Icon,
  Rows,
  Text,
  color,
  numeric,
  radius,
  size,
  space,
  touch,
  type,
  useEntrance,
  NameLine,
} from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { FigureCard } from './FigureCard.js';

/** What a source card needs from the screen around it. */
export interface SourceProps {
  /** Finds and opens the records of a list; without it rows are only read. */
  readonly records: HeldRecords | undefined;
  /** Under a figure: keeping it on Beranda. */
  readonly figureFooter: (key: string, spec: ChartSpec) => React.ReactNode;
  /** Opens a screen of the app the answer is about; no button is drawn for one they may not open. */
  readonly screenOpener: ScreenOpener | undefined;
}

export function AnswerBlocks({
  blocks,
  writing = false,
  ...source
}: SourceProps & {
  readonly blocks: readonly AnswerBlock[];
  /** Still being written: a mark stands at the end of the words. */
  readonly writing?: boolean;
}): React.JSX.Element {
  return (
    <>
      {blocks.map((block, index) => {
        const caret = writing && index === blocks.length - 1;
        switch (block.kind) {
          case 'text':
            return <Words key={block.key} spans={block.spans} caret={caret} />;
          case 'points':
            return (
              <View key={block.key} style={styles.points}>
                {block.points.map((spans, i) => (
                  <View key={i} style={styles.point}>
                    <Text style={[styles.bullet, block.start !== null && styles.number]}>
                      {block.start !== null ? `${String(block.start + i)}.` : '\u2022'}
                    </Text>
                    <View style={styles.pointText}>
                      <Words spans={spans} caret={caret && i === block.points.length - 1} />
                    </View>
                  </View>
                ))}
              </View>
            );
          case 'source':
            return <SourceCard key={block.key} source={block.source} {...source} />;
        }
      })}
    </>
  );
}

function Words({
  spans,
  caret,
}: {
  readonly spans: readonly AnswerSpan[];
  readonly caret: boolean;
}): React.JSX.Element {
  return (
    <Text style={styles.words}>
      {spans.map((span, i) =>
        span.bold ? (
          <Text key={i} style={styles.bold}>
            {span.text}
          </Text>
        ) : (
          span.text
        ),
      )}
      {caret ? <Text style={styles.caret}>{'\u258f'}</Text> : null}
    </Text>
  );
}

/**
 * The line under an answer: its thumbs, and at the end the sources it does not name, folded, so
 * each number can still be checked.
 */
export function AnswerFoot({
  sources,
  rating,
  ...props
}: SourceProps & {
  readonly sources: readonly AnswerData[];
  readonly rating: React.ReactNode;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return rating === null ? null : <>{rating}</>;
  return (
    <>
      <View style={styles.foot}>
        {rating}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [styles.othersToggle, pressed && styles.pressed]}
          testID="assistant-other-sources"
        >
          <Text style={styles.othersLabel}>{otherSourcesLabel(sources)}</Text>
          <Icon
            name={open ? 'collapse' : 'expand'}
            size={size.iconInline}
            color={color.textMuted}
          />
        </Pressable>
      </View>
      {open
        ? sources.map((source) => <SourceCard key={source.ref} source={source} {...props} />)
        : null}
    </>
  );
}

/** What a finding of the weekly check was found in, behind one press. */
export function FindingRecords({
  sources,
  records,
}: {
  readonly sources: readonly AnswerData[];
  readonly records: HeldRecords | undefined;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TextButton
        label={t(`auth.assistant.summary.week.${open ? 'hide' : 'records'}`)}
        onPress={() => setOpen(!open)}
        edge="start"
        testID="assistant-finding-records"
      />
      {open
        ? sources.map((source) => (
            <SourceCard
              key={source.ref}
              source={source}
              records={records}
              figureFooter={() => null}
              screenOpener={undefined}
            />
          ))
        : null}
    </>
  );
}

function SourceCard({
  source,
  records,
  figureFooter,
  screenOpener,
}: SourceProps & { readonly source: AnswerSource }): React.JSX.Element | null {
  const entrance = useEntrance();
  if (source.kind === 'screen') {
    const { screen } = source;
    const open = screenOpener?.(screen);
    return open === undefined ? null : (
      <Animated.View style={entrance}>
        <Button
          label={t('auth.assistant.openScreen', { name: screenTitle(screen, 'phone') })}
          variant="secondary"
          onPress={open}
          testID={`assistant-open-${screen}`}
        />
      </Animated.View>
    );
  }
  return (
    <Animated.View style={entrance}>
      {source.kind === 'figure' ? (
        <FigureCard
          figure={source.figure}
          footer={figureFooter(source.figure.key, source.figure.spec)}
        />
      ) : (
        <ListCard list={source.list} records={records} />
      )}
    </Animated.View>
  );
}

/** Records or a report as a card: the first few rows, the rest behind "Lihat semua". */
function ListCard({
  list,
  records,
}: {
  readonly list: AnswerList;
  readonly records: HeldRecords | undefined;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = useMemo(() => shownList(list, open), [list, open]);
  const named = useMemo(
    () => shown.sections.flatMap((section) => section.rows.map((row) => row.record)),
    [shown],
  );
  const pressOf = useHeldRecords(records, named);
  const openMessage = records?.openMessage;
  return (
    <View style={styles.card} testID="assistant-list">
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          {listTitle(list)}
        </Text>
        {list.meta === '' ? null : <Text style={styles.detail}>{list.meta}</Text>}
      </View>
      {shown.sections.map((section) => (
        <Section
          key={section.key}
          section={section}
          pressOf={({ record, message }) =>
            message === undefined || openMessage === undefined
              ? pressOf(record)
              : () => openMessage(message)
          }
        />
      ))}
      {open && list.cut !== null ? <Text style={styles.cut}>{list.cut}</Text> : null}
      {shown.all === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          testID="assistant-list-more"
        >
          <Text style={styles.moreLabel}>
            {open
              ? t('auth.assistant.list.less')
              : t('auth.assistant.list.all', { count: shown.all })}
          </Text>
          <Icon name={open ? 'collapse' : 'expand'} size={size.iconChip} color={color.primary} />
        </Pressable>
      )}
    </View>
  );
}

function Section({
  section,
  pressOf,
}: {
  readonly section: AnswerSection;
  /** What opens a row; undefined where it does not. */
  readonly pressOf: (row: AnswerRow) => (() => void) | undefined;
}): React.JSX.Element {
  const presses = section.rows.map((row) => pressOf(row));
  // Not every row may open (another store's does not): those that do are marked, and the others
  // keep the mark's room, so every amount ends on one line.
  const marked = presses.some((press) => press !== undefined);
  return (
    <View>
      {section.title === null ? null : (
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {section.title}
        </Text>
      )}
      <Rows>
        {section.rows.map((row, i) => (
          <Row key={row.key} row={row} onPress={presses[i]} marked={marked} />
        ))}
        {section.total === null ? null : <Row row={section.total} total />}
      </Rows>
    </View>
  );
}

const TONE = {
  plain: color.text,
  success: color.success,
  warning: color.warning,
  danger: color.danger,
} as const;

function Note({ note }: { readonly note: AnswerNote }): React.JSX.Element {
  return (
    <View style={styles.note}>
      {note.trend !== undefined ? (
        <Icon
          name={note.trend === 'up' ? 'priceUp' : 'priceDown'}
          size={size.iconInline}
          color={TONE[note.tone]}
        />
      ) : note.tone === 'danger' ? (
        <Icon name="warning" size={size.iconInline} color={color.danger} />
      ) : note.tone === 'success' ? (
        <Icon name="check" size={size.iconInline} color={color.success} />
      ) : null}
      <Text style={[styles.noteText, { color: TONE[note.tone] }]}>{note.text}</Text>
    </View>
  );
}

function Row({
  row,
  onPress,
  marked = false,
  total = false,
}: {
  readonly row: AnswerRow;
  readonly onPress?: (() => void) | undefined;
  readonly marked?: boolean;
  readonly total?: boolean;
}): React.JSX.Element {
  const body = (
    <>
      <NameLine
        name={row.title}
        end={
          row.value === null && !marked ? null : (
            <View style={styles.rowEnd}>
              {row.value === null ? null : <Text style={styles.rowValue}>{row.value}</Text>}
              {marked ? (
                <View style={styles.rowOpens}>
                  {onPress === undefined ? null : (
                    <Icon name="chevron" size={size.iconInline} color={color.primary} />
                  )}
                </View>
              ) : null}
            </View>
          )
        }
      >
        {row.notes.length === 0 ? null : (
          <View style={styles.notes}>
            {row.notes.map((note) => (
              <Note key={note.text} note={note} />
            ))}
          </View>
        )}
      </NameLine>
      {row.details.map((detail) => (
        <Text key={detail} style={styles.detail}>
          {detail}
        </Text>
      ))}
      {row.words === undefined ? null : (
        <Text style={styles.quote} testID="assistant-list-words">
          {row.words}
        </Text>
      )}
      {row.seen === undefined ? null : <Text style={styles.detail}>{row.seen}</Text>}
      {row.figures.map((figure) => (
        <View key={figure.label} style={styles.figure}>
          <Text style={styles.figureLabel}>{figure.label}</Text>
          <View style={styles.figureEnd}>
            <Text style={[styles.rowValue, total && styles.rowLead]}>{figure.value}</Text>
            {figure.change === null ? null : (
              <Text style={[styles.detail, figure.bad && styles.figureBad]}>{figure.change}</Text>
            )}
          </View>
        </View>
      ))}
    </>
  );
  if (onPress === undefined) {
    return (
      <View style={styles.row} testID="assistant-list-row">
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID="assistant-list-open"
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  words: { ...type.body, color: color.text },
  bold: { fontWeight: '700' },
  caret: { color: color.primary },
  points: { gap: space.sm },
  point: { flexDirection: 'row', gap: space.sm },
  // Text, so it grows with the font and stays on the point's first line.
  bullet: { ...type.body, color: color.primary, paddingLeft: space.xs },
  number: { ...numeric, paddingLeft: 0 },
  pointText: { flex: 1 },
  // The thumbs at the start and the sources at the end; at a large font they take a line each.
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.md },
  othersToggle: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginVertical: -space.sm,
    marginLeft: 'auto',
  },
  othersLabel: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  card: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
    overflow: 'hidden',
    paddingBottom: space.xs,
  },
  head: { paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.xs, gap: 2 },
  title: { ...type.bodyBold, color: color.text },
  sectionTitle: {
    ...type.caption,
    fontWeight: '700',
    color: color.textMuted,
    paddingHorizontal: space.md,
    paddingTop: space.md,
  },
  row: { paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
  rowPressed: { backgroundColor: color.surfaceAlt },
  rowEnd: { flexDirection: 'row', columnGap: space.md },
  rowLead: { fontWeight: '700' },
  rowValue: {
    ...type.bodySm,
    ...numeric,
    fontWeight: '600',
    color: color.text,
    marginLeft: 'auto',
  },
  rowOpens: {
    width: size.iconInline,
    height: type.bodySm.lineHeight,
    justifyContent: 'center',
    marginLeft: -space.xs,
  },
  // A figure under its own name; the amount and its change keep to the edge.
  figure: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, paddingTop: 2 },
  figureLabel: { ...type.bodySm, color: color.textMuted, flexGrow: 1 },
  figureEnd: { marginLeft: 'auto', alignItems: 'flex-end' },
  figureBad: { color: color.warning, fontWeight: '700' },
  notes: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  noteText: { ...type.caption, fontWeight: '600', flexShrink: 1 },
  detail: { ...type.caption, color: color.textMuted },
  quote: { ...type.bodySm, color: color.text, paddingTop: 2 },
  cut: { ...type.caption, color: color.textMuted, padding: space.md },
  more: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingHorizontal: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  moreLabel: { ...type.bodySm, fontWeight: '700', color: color.primary, flex: 1 },
  pressed: { opacity: 0.6 },
});
