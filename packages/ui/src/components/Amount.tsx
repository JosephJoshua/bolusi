/**
 * Money on screen. `Amount` is a sum on its own (a total under its label, a row's price);
 * `AmountRow` is a label left and its amount right, as on the Kas summary and a payment list.
 * Both use tabular figures so amounts line up, and `formatMoney` keeps "Rp" with its figure.
 * Rows draw no divider: put several in `Rows`, which draws one between rows only.
 */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatMoney, formatSignedMoney } from '@bolusi/i18n';

import { Text } from '../text.js';
import { color, numeric, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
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

/** A letter's width as a share of the font size: narrow ones ("i", "t"), capitals, and the rest. */
const NARROW = 0.33;
const CAPITAL = 0.7;
const LETTER = 0.57;

/** A little more than the label takes on one line, without measuring it on screen. */
function lineWidth(label: string, fontSize: number): number {
  let share = 0;
  for (const letter of label)
    share += /[ .,:'()\-ijlrtf]/.test(letter) ? NARROW : /[A-Zmw]/.test(letter) ? CAPITAL : LETTER;
  return share * fontSize;
}

function longestWord(label: string): string {
  return label
    .split(' ')
    .reduce((longest, word) => (word.length > longest.length ? word : longest));
}

/**
 * The room a label keeps beside its amount: what a short one needs ("Tunai"), so its amount stays
 * on its line, and a fair share of the row for a longer one, which wraps in it. A value in words
 * ("Kurang Rp 5.000") leaves the label more, as it can wrap too.
 */
function labelFloor(
  label: string,
  strong: boolean,
  share: number,
  textScale: number,
  width: number,
): number {
  const { fontSize } = strong ? type.bodyBold : type.bodySm;
  return Math.min(lineWidth(label, fontSize * textScale), width * share);
}

export function AmountRow({
  label,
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
  // A footer takes the row's whole width under the label and amount, so the detail goes with it.
  const below = detailWide || facts.length > 0 || footer !== undefined;
  // At a very large font every row's amount goes under its label, so a list reads one way whatever
  // each amount's width; below that, only an amount with no room beside the label moves.
  const { textScale, width } = useViewport();
  const stacked = textScale >= STACK_AMOUNT_SCALE;
  const shown =
    typeof value === 'string' ? value : signed ? formatSignedMoney(value) : formatMoney(value);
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
        lineWidth(`${fact.label} ${fact.value}`, type.caption.fontSize) * textScale >
        (width - 2 * space.lg - space.md) / 2,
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
  const body: ReactNode = (
    <>
      {freshId === undefined ? null : <FreshGlow id={freshId} />}
      {/* The amount sits level with the label's first line, however far the detail wraps. */}
      <View style={styles.rowContent}>
        <View
          style={[
            styles.rowText,
            {
              minWidth: labelFloor(
                // Beside a button the label wraps between its words, rather than send the amount to
                // the middle of the row.
                action === undefined ? label : longestWord(label),
                strong,
                typeof value === 'string' ? 0.45 : 0.36,
                textScale,
                width,
              ),
            },
            stacked && styles.rowTextStacked,
          ]}
        >
          <Text style={[strong ? styles.rowLabelStrong : styles.rowLabel, link && styles.link]}>
            {label}
          </Text>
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
      {action === undefined ? null : <View style={styles.action}>{action}</View>}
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
  return onPress === undefined ? (
    <View style={[styles.row, below && styles.rowWithFooter]} testID={testID}>
      {body}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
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
  // When the label's fair share and the amount no longer fit side by side (a long amount at a
  // large font), the amount moves under the label, to the right, and the label takes the width.
  rowContent: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: space.md,
    rowGap: space.xs,
  },
  // The label takes what the amount leaves and wraps there; the amount moves under it only when
  // even a fair share of the row is not left for the label.
  rowText: { flex: 1 },
  rowTextStacked: { minWidth: '100%' },
  // Level with the amount, on the label's first line.
  action: { alignSelf: 'flex-start' },
  rowWithFooter: { flexWrap: 'wrap', rowGap: space.xs },
  // Its own line. The text button's padded height ends the row, so the row's own bottom padding
  // is given back: the gap under it matches the gap under a row without one.
  footer: { flexDirection: 'row', marginBottom: -space.sm },
  rowLabel: { ...type.bodySm, color: color.text },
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
