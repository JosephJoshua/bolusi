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
import type { ReactNode } from 'react';
import { Text } from '../text.js';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '../components/Icon.js';
import { border, color, size, space, touch, type } from '../tokens.js';
import { ViewportProvider, useViewport } from '../viewport.js';

export interface TabBarTab<K extends string> {
  readonly key: K;
  /** Already-localized. */
  readonly label: string;
  readonly icon: IconName;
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

const styles = StyleSheet.create({
  frame: { flex: 1 },
  frameRow: { flexDirection: 'row' },
  bar: { backgroundColor: color.surface },
  rail: {
    backgroundColor: color.surface,
    borderRightWidth: border.hairline,
    borderRightColor: color.border,
    paddingTop: space.md,
  },
  // On a tablet the tabs sit under the content's column, not at the far edges of the screen.
  // A gutter on each side, so a label that wraps at a large font never runs to the screen's edge.
  tabs: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: size.contentMax,
    alignSelf: 'center',
    paddingHorizontal: space.xs,
  },
  // Along the bottom each tab takes its label's width and an even share of what is left, so a
  // long label ("Perlu dicek") borrows room from a short one ("Kas") and stays on one line at a
  // large font; only when the labels together outgrow the bar does one wrap. Never under a
  // touch target, however short the label.
  barTab: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: touch.min },
  // Each tab is as wide as its label in bold, chosen or not, so picking a tab moves nothing.
  boldWidth: { height: 0, marginTop: -space.xs, opacity: 0, overflow: 'hidden' },
  railTabs: { gap: space.xs },
  railTab: {
    flex: 1,
    minHeight: size.header + space.lg,
    paddingHorizontal: space.xs,
    justifyContent: 'center',
  },
  tab: {
    minHeight: size.header,
    paddingVertical: space.xs,
    paddingHorizontal: space.xs,
    alignItems: 'center',
    // Icons line up across the bar even when one label wraps to a second line at a large font.
    justifyContent: 'flex-start',
    gap: space.xs,
  },
  pressed: { backgroundColor: color.surfaceAlt },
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
  const { textScale } = useViewport();
  return (
    <View
      style={rail ? [styles.rail, { width: railWidth(textScale) }] : styles.bar}
      testID={testID}
    >
      <View style={rail ? styles.railTabs : styles.tabs} accessibilityRole="tablist">
        {tabs.map((tab) => {
          const chosen = tab.key === selected;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: chosen }}
              accessibilityLabel={tab.label}
              onPress={() => onSelect(tab.key)}
              style={({ pressed }) => [
                styles.tab,
                rail ? styles.railTab : styles.barTab,
                pressed && styles.pressed,
              ]}
              testID={`${testID}.${tab.key}`}
            >
              <Icon name={tab.icon} size={24} color={chosen ? color.primary : color.textMuted} />
              <Text style={[styles.label, chosen && styles.labelSelected]}>{tab.label}</Text>
              {rail ? null : (
                <Text
                  style={[styles.label, styles.labelSelected, styles.boldWidth]}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  aria-hidden
                >
                  {tab.label}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
