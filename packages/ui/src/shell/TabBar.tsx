/**
 * TabBar — the app's top-level places (Servisan, Kas), one tap apart. The chosen tab is drawn in
 * the primary colour with a bold label, so it never rides on colour alone. Shown only when a person
 * has more than one place to go, and only on a place's top level: a screen with a back arrow owns
 * the bottom for its own action.
 *
 * `bar` sits along the bottom of a phone, inside the screen's `AppShell` dock (`ShellTabsProvider`),
 * which draws the rule above it. On a tablet, upright or turned, the tabs are a `rail` down the left
 * edge (`useTabsAsRail`, `RailFrame`): the bottom is left to each pane's own action, and a list and
 * the record beside it never both draw the tabs.
 */
import { useState, type ReactNode } from 'react';
import { Text } from '../text.js';
import { ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { CoachedPressable } from '../coach.js';
import { CountBadge } from '../components/CountBadge.js';
import { Icon, type IconName } from '../components/Icon.js';
import { border, color, size, space, touch, type } from '../tokens.js';
import { ViewportProvider, previewFontScale, useViewport } from '../viewport.js';

export interface TabBarTab<K extends string> {
  readonly key: K;
  /** Already-localized. */
  readonly label: string;
  readonly icon: IconName;
  /** What waits in this place (unread messages): a count on its icon; none at 0. */
  readonly count?: number | undefined;
  /** The count in words, read aloud after the label ("3 pesan belum dibaca"). */
  readonly countLabel?: string | undefined;
}

export interface TabBarProps<K extends string> {
  readonly tabs: readonly TabBarTab<K>[];
  readonly selected: K;
  readonly onSelect: (key: K) => void;
  readonly variant?: 'bar' | 'rail' | undefined;
  readonly testID?: string | undefined;
}

/**
 * Material's rail width at 1x text. No wider, so an upright 800 dp tablet keeps two phone-wide panes
 * (a list beside its record, a record's two columns) beside it. It grows with the text size, as the
 * panes do, so a label at a large font still has room around it.
 */
export const RAIL_WIDTH = 80;

/** A place on the rail, where the screen is tall enough for all of them at it. */
const RAIL_TAB = size.header + space.lg;

/** A bold caption letter's width, as a share of the font size: a little over most words' average. */
const BOLD_LETTER = 0.65;

/**
 * How far the bottom tabs' labels may grow with the system font: as far as every tab's longest word
 * still fits beside the others in `width`, so a label wraps between words and never inside one.
 * Worked out from the words, not measured, so it holds from the first frame on every screen.
 */
export function barLabelMaxScale(labels: readonly string[], width: number): number {
  return Math.max(1, Math.floor(barLabelFit(labels, width) * 20) / 20);
}

/** The scale at which the labels just fit: under 1 on a screen narrower than the phones sold today. */
function barLabelFit(labels: readonly string[], width: number): number {
  const words = labels
    .map((label) => Math.max(0, ...label.split(/\s+/).map((word) => word.length)))
    .sort((a, b) => a - b);
  // A short label's tab still takes a whole touch target, which the longer ones cannot borrow. So
  // the shortest labels leave the sum one at a time until the rest fit what is left.
  let fits = Infinity;
  for (let held = 0; held < words.length; held += 1) {
    const rest = words.slice(held);
    const letters = rest.reduce((sum, length) => sum + length, 0);
    if (letters === 0) continue;
    const room = width - held * touch.min - rest.length * 2 * space.xs;
    fits = Math.min(fits, room / (letters * BOLD_LETTER * type.caption.fontSize));
  }
  return fits === Infinity ? 1 : fits;
}

export function railWidth(textScale: number): number {
  return Math.round(RAIL_WIDTH * textScale);
}

/** The place tabs stand down the left edge whenever the screen is wider than a phone's. */
export function useTabsAsRail(): boolean {
  return useViewport().widthClass !== 'compact';
}

/**
 * The rail beside the places it switches between. The places size themselves to the room the rail
 * leaves, not the window, so a list beside its record and a record's columns split by what is
 * really there. Without a rail, the places alone.
 */
export function RailFrame({
  rail,
  children,
}: {
  /**
   * The `rail` `TabBar`, or null on a phone (its tabs then go into the screen's dock) and on a
   * screen below a place's top level.
   */
  readonly rail: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  const viewport = useViewport();
  const railed = useTabsAsRail();
  const shown = rail !== null && rail !== undefined && rail !== false;
  // The places lay out for the room beside the rail whenever this screen has one, even while a
  // task hides it. Whether the rail shows follows what the place shows (a list beside its record
  // is a top level, a record alone is not), so sizing by the rail's presence would flip a list
  // beside its record on and off without end. One tree either way: hiding the rail never remounts
  // the place under it.
  return (
    <View style={[styles.frame, styles.frameRow]}>
      {shown ? rail : null}
      <ViewportProvider
        style={styles.frame}
        fixed={{
          width: viewport.width - (railed ? railWidth(viewport.textScale) : 0),
          height: viewport.height,
        }}
      >
        {children}
      </ViewportProvider>
    </View>
  );
}

/**
 * A browser grows text past `maxFontSizeMultiplier`, so where the cap holds on a phone, the preview
 * of a larger font draws the labels at their 1x size and the bar still fits.
 */
const PREVIEW_SCALE = previewFontScale ?? 1;

const styles = StyleSheet.create({
  uncapped: {
    fontSize: type.caption.fontSize / PREVIEW_SCALE,
    lineHeight: type.caption.lineHeight / PREVIEW_SCALE,
  },
  frame: { flex: 1 },
  frameRow: { flexDirection: 'row' },
  bar: { backgroundColor: color.surface },
  rail: {
    backgroundColor: color.surface,
    borderRightWidth: border.hairline,
    borderRightColor: color.border,
  },
  // On a tablet the tabs sit under the content's column, not at the far edges of the screen.
  // No gutter of its own: each tab's padding already holds its label off the screen's edge, and six
  // places need the whole width of a 360 dp phone to keep "Perlu dicek" on one line.
  tabs: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: size.contentMax,
    alignSelf: 'center',
  },
  // Along the bottom each tab takes its label's width and an even share of what is left, so a
  // long label ("Perlu dicek") borrows room from a short one ("Kas") and stays on one line at a
  // large font; only when the labels together outgrow the bar does one wrap. Never under a
  // touch target, however short the label.
  barTab: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: touch.min },
  // Each tab is as wide as its label in bold, chosen or not, so picking a tab moves nothing.
  boldWidth: { height: 0, marginTop: -space.xs, opacity: 0, overflow: 'hidden' },
  // One word of a label in bold, out of the flow and unseen: its width is the least the tab may
  // shrink to, so a label wraps between words and never inside one.
  // A clipped spot of no size, so the wide row inside it never widens the screen.
  measurer: { position: 'absolute', top: 0, left: 0, width: 0, height: 0, overflow: 'hidden' },
  measureRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 10000,
    flexDirection: 'row',
    alignItems: 'flex-start',
    opacity: 0,
  },
  wordWidth: { flexShrink: 0 },
  railTabs: { gap: space.xs, paddingTop: space.md },
  // No line over the first tab to keep a count off, and a sideways phone has no height to spare.
  railTab: {
    paddingTop: space.xs,
    paddingHorizontal: space.xs,
    justifyContent: 'center',
  },
  tab: {
    minHeight: size.header,
    // Room over the icon for its count, which otherwise crosses the dock's line.
    paddingTop: space.sm,
    paddingBottom: space.xs,
    paddingHorizontal: space.xs,
    alignItems: 'center',
    // Icons line up across the bar even when one label wraps to a second line at a large font.
    justifyContent: 'flex-start',
    gap: space.xs,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  // Over the icon's top right corner, out of the flow, so a count moves no tab.
  count: { position: 'absolute', top: -space.xs, left: space.md },
  label: { ...type.caption, color: color.textMuted, textAlign: 'center' },
  labelSelected: { color: color.primary, fontWeight: '700' },
});

export function TabBar<K extends string>({
  tabs,
  selected,
  onSelect,
  variant = 'bar',
  testID = 'ui.tabBar',
}: TabBarProps<K>): React.JSX.Element {
  const rail = variant === 'rail';
  const { textScale, width, height } = useViewport();
  // Along the bottom: each tab's widest word in bold, as measured.
  const [words, setWords] = useState<Readonly<Record<string, number>>>({});
  const wordsOf = (label: string) => label.split(/\s+/).filter((word) => word !== '');
  const widest = (label: string) => Math.max(0, ...wordsOf(label).map((word) => words[word] ?? 0));
  // Along the bottom the labels grow with the system font only as far as their words still fit
  // side by side, one word a line at most.
  const labels = tabs.map((tab) => tab.label);
  const barWidth = Math.min(width, size.contentMax);
  const maxScale = rail ? undefined : barLabelMaxScale(labels, barWidth);
  const uncapped = maxScale !== undefined && maxScale < PREVIEW_SCALE ? styles.uncapped : null;
  // On a very narrow screen the tabs give up their side padding, so the last place is never cut
  // off: a short label's touch target already keeps the words beside it apart.
  const side = !rail && barLabelFit(labels, barWidth) < 1 ? 0 : space.xs;
  const floors = tabs.map((tab) => Math.max(touch.min, Math.ceil(widest(tab.label)) + 2 * side));
  // Measured again whenever the text is (a new font size remounts it), so the latest width stands.
  const measureWord = (word: string) => (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setWords((was) => (was[word] === width ? was : { ...was, [word]: width }));
  };
  // Every place in view on a phone held sideways too: closer together, and past that it scrolls.
  const tight = height < space.md + tabs.length * (RAIL_TAB + space.xs);
  const railTab = {
    minHeight: tight ? Math.max(touch.min, Math.floor(height / tabs.length)) : RAIL_TAB,
  };
  const places = (
    <View style={rail ? (tight ? null : styles.railTabs) : styles.tabs} accessibilityRole="tablist">
      {tabs.map((tab, index) => {
        const chosen = tab.key === selected;
        return (
          <CoachedPressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: chosen }}
            accessibilityLabel={
              tab.countLabel === undefined ? tab.label : `${tab.label}, ${tab.countLabel}`
            }
            onPress={() => onSelect(tab.key)}
            style={({ pressed }) => [
              styles.tab,
              rail ? styles.railTab : styles.barTab,
              rail ? railTab : { minWidth: floors[index], paddingHorizontal: side },
              pressed && styles.pressed,
            ]}
            testID={`${testID}.${tab.key}`}
          >
            <View>
              <Icon name={tab.icon} size={24} color={chosen ? color.primary : color.textMuted} />
              {tab.count === undefined || tab.count <= 0 ? null : (
                <View style={styles.count}>
                  <CountBadge
                    count={tab.count}
                    unseen
                    maxScale={maxScale}
                    testID={`${testID}.${tab.key}.count`}
                  />
                </View>
              )}
            </View>
            <Text
              style={[styles.label, chosen && styles.labelSelected, uncapped]}
              maxFontSizeMultiplier={maxScale}
            >
              {tab.label}
            </Text>
            {rail ? null : (
              <Text
                style={[styles.label, styles.labelSelected, styles.boldWidth, uncapped]}
                maxFontSizeMultiplier={maxScale}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                aria-hidden
              >
                {tab.label}
              </Text>
            )}
          </CoachedPressable>
        );
      })}
    </View>
  );
  return (
    <View
      style={rail ? [styles.rail, { width: railWidth(textScale) }] : styles.bar}
      testID={testID}
    >
      {rail ? null : (
        <View
          style={styles.measurer}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        >
          <View style={styles.measureRow}>
            {[...new Set(tabs.flatMap((tab) => wordsOf(tab.label)))].map((word) => (
              <Text
                key={word}
                style={[styles.label, styles.labelSelected, styles.wordWidth, uncapped]}
                maxFontSizeMultiplier={maxScale}
                onLayout={measureWord(word)}
              >
                {word}
              </Text>
            ))}
          </View>
        </View>
      )}
      {rail ? <ScrollView showsVerticalScrollIndicator={false}>{places}</ScrollView> : places}
    </View>
  );
}
