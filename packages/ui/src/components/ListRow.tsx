/**
 * ListRow (design-system §3.4) — the default collection surface.
 *
 * Text wraps instead of truncating (design guide §4/§9): a long name or a 1.3x font grows the row
 * from its 64 dp default rather than cutting a word off.
 *
 * A row draws no divider: put rows in `Rows` or `List`, which draw one between rows only.
 */
import type { ReactNode } from 'react';
import { Text } from '../text.js';
import { Pressable, StyleSheet, View } from 'react-native';

import { useCoachTarget } from '../coach.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { bleedPadding, type Bleed } from '../layout.js';
import { Icon, type IconName } from './Icon.js';
import { NameLine } from './NameLine.js';
import { FreshGlow } from './FreshGlow.js';

export interface ListRowProps {
  /** Already-localized primary text. */
  readonly primaryText: string;
  /** Already-localized secondary text (timestamp, preview, meta). */
  readonly secondaryText?: string | undefined;
  /** Leading slot: icon or avatar, `size.avatarRow` (§3.4). */
  readonly leading?: ReactNode;
  /** A menu row's picture, on the text edge the row would have without it. */
  readonly icon?: IconName | undefined;
  /** Trailing slot: typically a SyncStatusChip (§3.5). */
  readonly trailing?: ReactNode;
  readonly onPress?: (() => void) | undefined;
  /** §3.4: a chevron marks a row that navigates. Only meaningful with `onPress`. */
  readonly showChevron?: boolean | undefined;
  /**
   * Set on a row that is one choice of several (the store a device joins): the row becomes a radio,
   * every row shows a ring, the chosen one filled with bold text, so the choice never rides on colour
   * alone.
   * Only meaningful with `onPress`.
   */
  readonly selected?: boolean | undefined;
  /**
   * Set on a row that is one of several choices the user may COMBINE (a person's roles): the row
   * becomes a checkbox with a tick box at the end, filled when ticked. Use `selected` instead when
   * only one may be picked. Only meaningful with `onPress`.
   */
  readonly checked?: boolean | undefined;
  /** The row opens a list to pick from, and something of it is picked: a lesson goes on from it. */
  readonly filled?: boolean | undefined;
  /**
   * The primary text is the thing to find (a person's name), so it is as bold and as large as the
   * name of any record (`NameLine`). A menu row or a choice is not a record and stays larger.
   */
  readonly emphasis?: boolean | undefined;
  /** The primary text is an item's name: the size and weight `NameLine` gives one in every list. */
  readonly item?: boolean | undefined;
  /** The row starts something destructive (cancelling a ticket), so its text is red. */
  readonly danger?: boolean | undefined;
  /** A status under the text (a chip), so it never squeezes a long name the way a trailing chip does. */
  readonly below?: ReactNode;
  /**
   * A short status (a chip) on the secondary line, after its text ("Kasir  [PIN terkunci]"), so rows
   * with and without one keep the same height. It moves under the text only when the line is full.
   * Pass `null` on the rows without one, so their line keeps the chip's height too.
   */
  readonly secondaryAside?: ReactNode;
  /** The record the row shows: it glows once when another device changes it (`FreshGlow`). */
  readonly freshId?: string | undefined;
  /**
   * How far the row reaches through the gutter (`useBleed`), when it sits in a list pulled out by
   * `bleedMargins`: its padding puts the text back on the column's edge. Rows of a full-screen list
   * keep the gutter's own padding.
   */
  readonly bleed?: Bleed | undefined;
  /** The trailing content is an amount: level with the primary text, however much stands under that. */
  readonly amountTrails?: boolean | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  base: {
    minHeight: touch.row,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
  },
  // With a leading avatar or icon the padding centres it on a one-line row; on a taller row (a long
  // name, a status) it stays level with the first line instead of floating to the middle.
  withLeading: { paddingVertical: (touch.row - size.avatarRow) / 2 },
  leading: {
    width: size.avatarRow,
    height: size.avatarRow,
    marginRight: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  icon: { marginRight: space.md, alignSelf: 'center' },
  texts: { flex: 1, justifyContent: 'center' },
  textsBesideLeading: { minHeight: size.avatarRow },
  // As tall as a chip whether or not this row has one, so a list of people keeps one row height.
  secondaryLine: {
    minHeight: size.chip,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  primary: { ...type.body, color: color.text },
  primaryItem: type.name,
  primarySelected: { fontWeight: '600' },
  primaryDanger: { color: color.danger },
  secondary: { ...type.bodySm, color: color.textMuted },
  below: { flexDirection: 'row', marginTop: space.xs },
  trailing: { flexDirection: 'row', alignItems: 'center', marginLeft: space.sm },
  trailingAmount: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  box: {
    width: size.checkbox,
    height: size.checkbox,
    borderRadius: radius.xs,
    borderWidth: border.focus,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: { backgroundColor: color.primary, borderColor: color.primary },
});

export function ListRow({
  primaryText,
  secondaryText,
  leading,
  icon,
  trailing,
  onPress,
  showChevron = false,
  selected,
  checked,
  filled,
  emphasis = false,
  item = false,
  danger = false,
  below,
  secondaryAside,
  freshId,
  bleed,
  amountTrails = false,
  testID = 'ui.listRow',
}: ListRowProps): React.JSX.Element {
  // An item's price shares its name's line, and what stands under them has the row's whole width.
  const priced = item && amountTrails;
  const coached = useCoachTarget(testID, {
    filled: (selected ?? checked ?? filled) === true,
  });
  const content = (
    <>
      {freshId === undefined ? null : <FreshGlow id={freshId} testID={`${testID}.fresh`} />}
      {leading === undefined ? null : (
        <View testID={`${testID}.leading`} style={styles.leading}>
          {leading}
        </View>
      )}

      {icon === undefined ? null : (
        <View style={styles.icon}>
          <Icon
            name={icon}
            size={size.iconInline}
            color={danger ? color.danger : color.textMuted}
          />
        </View>
      )}

      <View style={[styles.texts, leading === undefined ? null : styles.textsBesideLeading]}>
        {priced ? (
          <NameLine name={primaryText} end={trailing} testID={`${testID}.primary`} />
        ) : (
          <Text
            testID={`${testID}.primary`}
            style={[
              styles.primary,
              // A name is never larger than the amount at the end of its line.
              item || emphasis || amountTrails ? styles.primaryItem : null,
              selected === true ? styles.primarySelected : null,
              danger ? styles.primaryDanger : null,
            ]}
          >
            {primaryText}
          </Text>
        )}
        {secondaryAside === undefined ? (
          secondaryText === undefined ? null : (
            <Text testID={`${testID}.secondary`} style={styles.secondary}>
              {secondaryText}
            </Text>
          )
        ) : (
          <View testID={`${testID}.secondaryLine`} style={styles.secondaryLine}>
            {secondaryText === undefined ? null : (
              <Text testID={`${testID}.secondary`} style={styles.secondary}>
                {secondaryText}
              </Text>
            )}
            {secondaryAside}
          </View>
        )}
        {below === undefined ? null : (
          <View testID={`${testID}.below`} style={styles.below}>
            {below}
          </View>
        )}
      </View>

      {(trailing === undefined || priced) &&
      !showChevron &&
      selected === undefined &&
      checked === undefined ? null : (
        <View
          testID={`${testID}.trailing`}
          style={[styles.trailing, amountTrails ? styles.trailingAmount : null]}
        >
          {priced ? null : trailing}
          {checked === undefined ? null : (
            <View testID={`${testID}.box`} style={[styles.box, checked ? styles.boxChecked : null]}>
              {checked ? <Icon name="check" size={size.iconChip} color={color.onPrimary} /> : null}
            </View>
          )}
          {/* A radio row shows its empty ring too, so a list nobody has picked from yet still
              reads as a choice. */}
          {selected === undefined ? null : selected ? (
            <View testID={`${testID}.check`}>
              <Icon name="radioOn" size={size.iconInline} color={color.primary} />
            </View>
          ) : (
            <Icon name="radioOff" size={size.iconInline} color={color.textMuted} />
          )}
          {showChevron ? (
            <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
          ) : null}
        </View>
      )}
    </>
  );

  if (onPress === undefined) {
    return (
      <View
        testID={testID}
        style={[
          styles.base,
          leading === undefined ? null : styles.withLeading,
          bleed === undefined ? null : bleedPadding(bleed),
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      ref={coached}
      testID={testID}
      accessibilityRole={
        checked !== undefined ? 'checkbox' : selected === undefined ? 'button' : 'radio'
      }
      accessibilityLabel={primaryText}
      {...(checked !== undefined
        ? { accessibilityState: { checked } }
        : selected === undefined
          ? {}
          : { accessibilityState: { checked: selected, selected } })}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.base,
        leading === undefined ? null : styles.withLeading,
        bleed === undefined ? null : bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      {content}
    </Pressable>
  );
}
