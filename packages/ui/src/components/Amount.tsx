/**
 * Money on screen. `Amount` is a sum on its own (a total under its label, a row's price);
 * `AmountRow` is a label left and its amount right, as on the Kas summary and a payment list.
 * Both use tabular figures so amounts line up, and `formatMoney` keeps "Rp" with its figure.
 * Rows draw no divider: put several in `Rows`, which draws one between rows only.
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { formatMoney, formatSignedMoney } from '@bolusi/i18n';

import { Text } from '../text.js';
import { textWidth } from '../text-width.js';
import { color, numeric, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { besideName } from './NameLine.js';
import { FreshGlow } from './FreshGlow.js';
import { Icon } from './Icon.js';

/** `struck`: a record that no longer counts (a cancelled payment). */
export type AmountTone = 'text' | 'muted' | 'danger' | 'struck';

export interface AmountProps {
  readonly value: number;
  /** `title` for the one sum a screen is about, `strong` for a total, `body` for a line. */
  readonly size?: 'title' | 'strong' | 'body' | undefined;
  /** Shows "+" on a positive change (a cash move, a price added). */
  readonly signed?: boolean | undefined;
  readonly tone?: AmountTone | undefined;
  readonly testID?: string | undefined;
}

export function Amount({
  value,
  size = 'body',
  signed = false,
  tone = 'text',
  testID,
}: AmountProps): React.JSX.Element {
  return (
    <Text style={[styles[size], toneStyle(tone)]} testID={testID}>
      {signed ? formatSignedMoney(value) : formatMoney(value)}
    </Text>
  );
}

export type AmountRowProps = AmountRowBase &
  (
    | {
        /** Opens a step. The whole row is the target, so it draws no chevron (design guide §4). */
        readonly onPress?: (() => void) | undefined;
        readonly action?: undefined;
      }
    | {
        /** The row's own next step, after the amount (a compact "Catat"), instead of `onPress`. */
        readonly action: ReactNode;
        readonly onPress?: undefined;
      }
  );

interface AmountRowBase {
  readonly label: string;
  /**
   * The label is what the record is known by (an item, a customer, a sale), so it is as bold as in
   * every other list (`NameLine`). Left out where the row is a figure and its name.
   */
  readonly named?: boolean | undefined;
  /** The label in the colour of a link, in a list where only some rows open what they name. */
  readonly link?: boolean | undefined;
  /** The amount in the colour of a link: pressing the row opens what it counts. */
  readonly valueLink?: boolean | undefined;
  /** A line under the label: who, which servisan, when. */
  readonly detail?: string | undefined;
  /**
   * The detail runs the row's whole width under the label and amount, instead of a column beside the
   * amount: for several lines of facts that a large font would squeeze into a few words a line.
   */
  readonly detailWide?: boolean | undefined;
  /**
   * Several figures of the row, each with its name, under the label and amount in two columns: a
   * list of rows then reads down a column, which a sentence of figures does not.
   */
  readonly facts?: readonly { readonly label: string; readonly value: string }[] | undefined;
  /** The figures one under the other, for a list whose rows each have different ones. */
  readonly factsListed?: boolean | undefined;
  /** `danger` when the line under the label is a problem to act on ("1 tidak ada di catatan bank"). */
  readonly detailTone?: 'muted' | 'danger' | undefined;
  /**
   * The one fact the eye should land on under the label ("Kurang Rp 198.000"): its own line after
   * the detail, in bold words and the warning or danger colour, never lost among the facts.
   */
  readonly flag?:
    { readonly text: string; readonly tone: 'warning' | 'danger' | 'text' } | null | undefined;
  /** A last muted line of its own after the flag ("Hitungan pertama Rp 0"). */
  readonly note?: string | null | undefined;
  /** The amount, or the words for one ("Kurang Rp 5.000") when a number alone would mislead. */
  readonly value: number | string;
  /** A muted line under the amount, about the amount itself: how it moved ("▲ 12%"). */
  readonly valueDetail?: string | null | undefined;
  readonly signed?: boolean | undefined;
  readonly tone?: AmountTone | undefined;
  /** A total: bold, and no line under it. */
  readonly strong?: boolean | undefined;
  /** The record the row shows: it glows once when another device changes it. */
  readonly freshId?: string | undefined;
  /**
   * A quieter move on the row ("Tarik permintaan"), alone on a line under the label and amount,
   * starting at the label's edge. The row's `action` stays beside the amount as its next step, so
   * the two never sit side by side as if they were alternatives. The detail then takes the row's
   * whole width under them, so the label, amount and action never squeeze it into a narrow column.
   */
  readonly footer?: ReactNode;
  readonly testID: string;
}

/** The text size from which every amount row puts its amount under its label. */
export const STACK_AMOUNT_SCALE = 1.6;

/** The text size from which a row's figures stand one under the other. */
const ONE_COLUMN_SCALE = 1.3;

const LABEL = type.bodySm;
const LABEL_NAMED = type.name;
const LABEL_STRONG = type.bodyBold;
const VALUE = type.name;

function longestWordWidth(label: string, textScale: number): number {
  return Math.max(...label.split(' ').map((word) => textWidth(word, LABEL_STRONG, textScale)));
}

export function AmountRow({
  label,
  named = false,
  link = false,
  valueLink = false,
  detail,
  detailWide = false,
  detailTone = 'muted',
  facts = [],
  factsListed = false,
  flag,
  note,
  value,
  valueDetail,
  signed = false,
  tone = 'text',
  strong = false,
  onPress,
  action,
  freshId,
  footer,
  testID,
}: AmountRowProps): React.JSX.Element {
  // At a very large font every row's amount goes under its label, so a list reads one way whatever
  // each amount's width.
  const { textScale, width } = useViewport();
  const [measured, setMeasured] = useState<number | null>(null);
  const [actionWidth, setActionWidth] = useState(0);
  const row = measured ?? width - 2 * space.lg;
  const shown =
    typeof value === 'string' ? value : signed ? formatSignedMoney(value) : formatMoney(value);
  // What the amount and the row's button leave on the label's line.
  const beside =
    row -
    Math.max(
      textWidth(shown, strong ? LABEL_STRONG : VALUE, textScale) +
        (tone === 'danger' ? size.iconChip + space.xs : 0),
      textWidth(valueDetail ?? '', type.caption, textScale),
    ) -
    space.md -
    (action === undefined ? 0 : actionWidth + space.md);
  const labelWidth = textWidth(
    label,
    strong ? LABEL_STRONG : named ? LABEL_NAMED : LABEL,
    textScale,
  );
  // A label the amount would break in two takes the row's whole width, and the amount the line under
  // it. Beside a button it wraps instead, or the amount would stand in the middle of the row.
  // Lines under the label take the row's whole width when the amount would break them, and so do a
  // footer and the figures. Under a label with a line of its own they share the amount's line, on
  // two lines of theirs at most.
  const lines = [detail, flag?.text, note].filter(
    (line) => line != null && line !== '',
  ) as string[];
  const stacked =
    textScale >= STACK_AMOUNT_SCALE ||
    (action === undefined
      ? !besideName(labelWidth, row, beside, lines.length === 0)
      : longestWordWidth(label, textScale) > beside);
  const below =
    detailWide ||
    facts.length > 0 ||
    footer !== undefined ||
    lines.some(
      (line) => textWidth(line, type.caption, textScale) > (stacked ? 1.7 * beside : beside),
    );
  const detailText =
    detail === undefined || detail === '' ? null : (
      <Text
        style={[
          styles.rowDetail,
          below && styles.rowDetailWide,
          detailTone === 'danger' && styles.danger,
        ]}
      >
        {detail}
      </Text>
    );
  // Money short reads by its mark as well as its red, for a reader who doesn't go by colour.
  const short =
    tone === 'danger' ? <Icon name="warning" size={size.iconChip} color={color.danger} /> : null;
  const flagText =
    flag === undefined || flag === null ? null : (
      <Text style={[styles.flag, styles[flag.tone]]} testID={`${testID}.flag`}>
        {flag.text}
      </Text>
    );
  const noteText =
    note === undefined || note === null || note === '' ? null : (
      <Text style={[styles.rowDetail, below && styles.rowDetailWide]} testID={`${testID}.note`}>
        {note}
      </Text>
    );
  // Two columns only where every figure fits half the row; else a line each, amounts on the right.
  const factLines =
    factsListed ||
    textScale >= ONE_COLUMN_SCALE ||
    facts.some(
      (fact) =>
        textWidth(`${fact.label} ${fact.value}`, type.caption, textScale) > (row - space.md) / 2,
    );
  const factGrid =
    facts.length === 0 ? null : (
      <View style={styles.facts} testID={`${testID}.facts`}>
        {facts.map((fact) => (
          <View key={fact.label} style={[styles.fact, factLines && styles.factLine]}>
            <Text style={styles.factLabel}>{fact.label}</Text>
            <Text style={styles.factValue}>{fact.value.replaceAll(' ', '\u00a0')}</Text>
          </View>
        ))}
      </View>
    );
  const labelText = (
    <Text
      style={[
        strong ? styles.rowLabelStrong : styles.rowLabel,
        named && !strong && styles.rowLabelNamed,
        link && styles.link,
      ]}
    >
      {label}
    </Text>
  );
  const body: ReactNode = (
    <>
      {freshId === undefined ? null : <FreshGlow id={freshId} />}
      {/* The amount sits level with the label's first line, however far the detail wraps. */}
      <View style={styles.rowContent}>
        {stacked ? <View style={styles.wholeLine}>{labelText}</View> : null}
        <View style={styles.rowText}>
          {stacked ? null : labelText}
          {below ? null : (
            <>
              {detailText}
              {flagText}
              {noteText}
            </>
          )}
        </View>
        {valueDetail === undefined || valueDetail === null || valueDetail === '' ? (
          <View style={[styles.valueLine, styles.valueEnd]}>
            {short}
            <Text
              style={[
                strong ? styles.strong : styles.rowValue,
                toneStyle(tone),
                valueLink && styles.link,
              ]}
              testID={`${testID}.value`}
            >
              {shown}
            </Text>
          </View>
        ) : (
          <View style={styles.valueStack}>
            <View style={styles.valueLine}>
              {short}
              <Text
                style={[
                  strong ? styles.strong : styles.rowValue,
                  toneStyle(tone),
                  valueLink && styles.link,
                ]}
                testID={`${testID}.value`}
              >
                {shown}
              </Text>
            </View>
            <Text style={styles.valueDetail} testID={`${testID}.valueDetail`}>
              {valueDetail}
            </Text>
          </View>
        )}
      </View>
      {action === undefined ? null : (
        <View
          style={styles.action}
          onLayout={(event) => setActionWidth(event.nativeEvent.layout.width)}
        >
          {action}
        </View>
      )}
      {!below ||
      (detailText === null &&
        factGrid === null &&
        flagText === null &&
        noteText === null &&
        footer === undefined) ? null : (
        <View style={styles.below}>
          {detailText}
          {factGrid}
          {flagText}
          {noteText}
          {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
        </View>
      )}
    </>
  );
  const onLayout = (event: LayoutChangeEvent) => setMeasured(event.nativeEvent.layout.width);
  return onPress === undefined ? (
    <View style={[styles.row, below && styles.rowWithFooter]} onLayout={onLayout} testID={testID}>
      {body}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      onLayout={onLayout}
      style={({ pressed }) => [
        styles.row,
        below && styles.rowWithFooter,
        pressed && styles.pressed,
      ]}
      testID={testID}
    >
      {body}
    </Pressable>
  );
}

function toneStyle(tone: AmountTone) {
  return tone === 'text' ? null : styles[tone];
}

const styles = StyleSheet.create({
  link: { color: color.primary },
  title: { ...type.title, ...numeric, color: color.text },
  strong: { ...type.bodyBold, ...numeric, color: color.text },
  body: { ...type.bodySm, ...numeric, fontWeight: '600', color: color.text },
  muted: { color: color.textMuted },
  danger: { color: color.danger },
  warning: { color: color.warning },
  text: { color: color.text },
  // A difference in words under a row's facts: bodySm 600, the colour set by its tone.
  flag: { ...type.bodySm, fontWeight: '600' },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  row: {
    minHeight: touch.min,
    paddingVertical: space.sm,
    flexDirection: 'row',
    // The amount sits level with its label's first line, however far the detail wraps (§4).
    alignItems: 'flex-start',
    gap: space.md,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  // The label and its amount, or the label's own line with the amount and the detail under it.
  rowContent: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: space.md,
    rowGap: space.xs,
  },
  // The label takes what the amount leaves; one that does not fit there has a line of its own.
  rowText: { flex: 1 },
  wholeLine: { width: '100%' },
  // Level with the amount, on the label's first line.
  action: { alignSelf: 'flex-start' },
  rowWithFooter: { flexWrap: 'wrap', rowGap: space.xs },
  // Its own line. The text button's padded height ends the row, so the row's own bottom padding
  // is given back: the gap under it matches the gap under a row without one.
  footer: { flexDirection: 'row', marginBottom: -space.sm },
  rowLabel: { ...type.bodySm, color: color.text },
  rowLabelNamed: LABEL_NAMED,
  rowLabelStrong: { ...type.bodyBold, color: color.text },
  rowDetail: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  // Its own line across the row; the row's gap already sets it off.
  rowDetailWide: { marginTop: 0 },
  below: { width: '100%' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  fact: { flexDirection: 'row', flexBasis: '45%', flexGrow: 1, columnGap: space.xs },
  factLine: { flexBasis: '100%', justifyContent: 'space-between' },
  factLabel: { ...type.caption, color: color.textMuted, flexShrink: 1 },
  factValue: { ...type.caption, ...numeric, color: color.text },
  valueStack: { flexShrink: 1, alignItems: 'flex-end', marginLeft: 'auto' },
  valueDetail: {
    ...type.caption,
    ...numeric,
    color: color.textMuted,
    marginTop: space.xs,
    textAlign: 'right',
  },
  rowValue: {
    ...type.bodySm,
    ...numeric,
    fontWeight: '600',
    color: color.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  // On the label's line or, when it moved under it, at the row's end.
  valueEnd: { marginLeft: 'auto' },
  valueLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
});
