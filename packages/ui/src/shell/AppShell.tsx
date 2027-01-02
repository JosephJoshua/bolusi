/**
 * AppShell (design-system §8.1) — the frame every screen sits in.
 *
 * ┌──────────────────────────────┐
 * │ Header (56): [back 48] Title │  title `type.title` (roots) / `type.heading` (details)
 * │     [help][SyncChip][Avatar] │  ← sync always, avatar on a place's top level; 48 dp targets
 * ├──────────────────────────────┤
 * │ Banner slot (§3.6, max one)  │
 * ├──────────────────────────────┤
 * │ Content (pad lg)             │  opt-in scrolling via `scrollable` — see that prop
 * ├──────────────────────────────┤
 * │ Bottom action bar (optional) │  primary Button, 56 dp, thumb zone
 * │ Place tabs (top level only)  │  from `ShellTabsProvider`, same dock as the action
 * └──────────────────────────────┘
 *
 * PURELY PRESENTATIONAL — props in, layout out. No navigation, no sync state, no store access:
 * that wiring is task 24's. The slots are `ReactNode` rather than data props so the shell never
 * grows an opinion about what a banner or a chip *is*.
 *
 * `banner` is a single node, not a list: §3.6 says exactly ONE banner is visible and the rest are
 * counted. `selectBanner` (components/Banner) is what turns many causes into that one node — the
 * shell just renders whatever won.
 *
 * Android hardware back equals `onBack` (§8.1): the shell registers it (back.tsx), and the app's back
 * handler presses the one in front.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActionSlotContext } from '../fresh-action.js';
import { AnimatedText, Text, ValueText } from '../text.js';
import { Pressable, ScrollView, StyleSheet, View, type TextStyle } from 'react-native';

import { useScreenBack } from '../back.js';
import { BannerStrip } from '../components/Banner.js';
import { Icon } from '../components/Icon.js';
import { Sheet } from '../components/Sheet.js';
import { useCoachTarget } from '../coach.js';
import { useStamp } from '../motion.js';
import { textWidth } from '../text-width.js';
import { border, color, size, space, touch, type } from '../tokens.js';
import { RevealProvider, useKeyboardLift, useRevealingScroll } from './keyboard.js';
import { useKeptScroll, type PageScroll } from './kept-scroll.js';
import { ScrollLockContext } from './scroll-lock.js';
import { useViewport } from '../viewport.js';
import { PullRefreshProvider, pullControl, usePullRefresh } from './pull-refresh.js';
import {
  ShellBannerProvider,
  ShellTabsProvider,
  OverlayToastProvider,
  ShellToastProvider,
  useShellBanner,
  useShellSearch,
  useShellTabs,
  useShellToast,
} from './shell-tabs.js';

/** The way back and its name, or neither on a root that has nothing to go back to. */
export type AppShellBack =
  | {
      readonly onBack: () => void;
      /** Already-localized: the back arrow has no words of its own to read out. */
      readonly backLabel: string;
    }
  | { readonly onBack?: undefined; readonly backLabel?: string | undefined };

export type AppShellProps = AppShellBase & AppShellBack;

interface AppShellBase {
  /** Already-localized screen title. */
  readonly title: string;
  /**
   * §8.1: list roots use `type.title`; detail screens use `type.heading`. Defaults from `onBack`:
   * a screen you can go back from is a detail.
   */
  readonly titleVariant?: 'root' | 'detail' | undefined;
  /**
   * A status chip beside the title ("Nonaktif" beside a person's name), wrapping under it when the
   * bar has no room for both.
   */
  readonly titleChip?: ReactNode;
  /** What tells this title apart from another that reads the same, on its own line under it. */
  readonly subtitleAbout?: string | undefined;
  /** One quiet line under a plain title that changes while the screen is open ("Sedang aktif"). */
  readonly subtitle?: string | undefined;
  /** The subtitle is happening now ("mengetik…"): in the colour of what is live. */
  readonly subtitleLive?: boolean | undefined;
  /** The title lands like a stamp: the number of a servisan that was just opened. */
  readonly stampTitle?: boolean | undefined;
  /** §8.1: always present. Supply a `<SyncChip />`. */
  readonly syncChip: ReactNode;
  /**
   * The account menu, on a place's top level: supply an `<AvatarButton />`. A record or a step passes
   * `null`, so its name keeps the bar; a step staff hand over in the middle of (intake) keeps it. Apps may compose additional header-right
   * chrome into this slot (the notes root fills it with `[language chip][avatar]`); the shell keeps
   * one opaque slot and forms no opinion about its contents.
   */
  readonly avatar: ReactNode;
  /** §3.6 banner slot — at most one, already selected via `selectBanner`. */
  readonly banner?: ReactNode;
  /**
   * The same strip, at the top of the page instead: it scrolls away with the content. For lasting
   * news about the record on screen (its refused changes), so a fixed strip never holds a small
   * screen at a large font. Answers to what the user just did stay in `banner`, seen wherever they
   * scrolled. A screen that does not scroll shows it under the banner slot.
   */
  readonly pageBanner?: ReactNode;
  readonly children: ReactNode;
  /** Bottom action bar: the screen's one primary Button, in the thumb zone (§0, §8.1). */
  readonly bottomAction?: ReactNode;
  /**
   * Scroll the content slot when it overflows the viewport (task 206). **Opt-in, and deliberately so.**
   *
   * Set this ONLY on a screen whose content is plain views. A screen whose content is a `List` (i.e.
   * a `FlatList`) must leave it `false`: RN refuses to nest a same-orientation `VirtualizedList`
   * inside a plain `ScrollView` — it logs "VirtualizedLists should never be nested inside plain
   * ScrollViews with the same orientation because it can break windowing" and windowing/`onEndReached`
   * stop working. 5 of the 13 current AppShell screens render a `List`, which is why scrolling is not
   * the default; those screens already scroll through the list itself.
   *
   * Do not reach for this to fix a full-bleed screen either (capture viewfinder, signature pad): a
   * lone `flex: 1` child that IS the viewport wants to fill, not scroll.
   *
   * This cannot be caught by the test suite — `packages/ui/test/doubles/react-native.tsx` replaces
   * both `ScrollView` and `FlatList` with pass-through host nodes, so the nesting warning can only
   * appear on a device or the emulator lane.
   */
  readonly scrollable?: boolean | undefined;
  /**
   * With `scrollable`, the content starts again at the top whenever this changes. A wizard passes
   * its step, so a new step does not open at the previous step's scroll position with its header
   * scrolled out of view.
   */
  readonly scrollKey?: string | number | undefined;
  /** With `scrollable`: where the page was left, to open there again (kept-scroll.ts). */
  readonly pageScroll?: PageScroll | undefined;
  /**
   * The content may grow past `size.contentMax`, up to `size.wideMax`, for a screen that lays its
   * halves out in `Columns`. The bottom action grows with it, so both stand on the same edges.
   */
  readonly wide?: boolean | undefined;
  /**
   * Screen-covering overlays — today only `ConfirmSheet` (§3.10, the one sanctioned modal).
   *
   * They render as a SIBLING of the content slot, never inside it, and that placement is the whole
   * point. `ConfirmSheet`'s root is `position: 'absolute'` with all four edges at 0, which resolves
   * against its containing block. Passed as a child it lands inside the content — and once `scrollable`
   * made that content a ScrollView, the containing block became the full SCROLLABLE height rather than
   * the viewport, so on a long screen the sheet's bottom-docked Cancel/Confirm rendered below the
   * visible window. A confirmation whose buttons are off-screen is worse than no confirmation.
   *
   * Rendered LAST so it paints over the header and the action bar, which is what a modal must do.
   */
  readonly overlay?: ReactNode;
  /**
   * Help for the whole screen ("Berlaku di semua toko…"), already localized. It sits behind an info
   * button in the header and opens in a sheet, so a line of help never takes a row of the page
   * (design guide §4, "no hint rows"). `label` names the button, `closeLabel` the sheet's close.
   */
  readonly help?:
    { readonly text: string; readonly label: string; readonly closeLabel: string } | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.surface },
  header: {
    // A floor, not a fixed height: a title that wraps at a large font grows the bar instead of
    // spilling out of it.
    minHeight: size.header,
    paddingVertical: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    // The icon buttons at its ends carry their own padding inside their 48 dp: the bar adds only a
    // little, so the title keeps the room it needs to stay on one line on a 360 dp phone.
    paddingHorizontal: space.xs,
    borderBottomWidth: border.hairline,
    borderBottomColor: color.border,
  },
  back: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRoot: { ...type.title, color: color.text, flex: 1 },
  titleDetail: { ...type.heading, color: color.text, flex: 1 },
  // A record name too long for one line at heading size steps down (`detailTitleStep`).
  titleDetailLong: { ...type.bodyBold, color: color.text, flex: 1 },
  titleDetailLongest: { ...type.bodySm, fontWeight: '600', color: color.text, flex: 1 },
  titleWithChip: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  // Hugs its words so the chip sits right after them, and wraps under them before the title
  // itself wraps; a name longer than the bar still wraps.
  titleBesideChip: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto' },
  // Beside an icon button the icon's own padding is the gap; at a bare edge the title lines up with
  // the content under it (the bar's 4 plus 12 is the screen's 16).
  titleAfterEdge: { marginLeft: space.md },
  titleBeforeEdge: { marginRight: space.md },
  titleHug: { flex: 0 },
  stampSlot: { flex: 1, alignItems: 'flex-start' },
  // The titles above without `flex`: a stamped title hugs its words inside `stampSlot`.
  // Grown from its leading edge, so the big first frame of the stamp never covers the back button.
  stampRoot: { ...type.title, color: color.text, transformOrigin: 'left center' },
  stampDetail: { ...type.heading, color: color.text, transformOrigin: 'left center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: touch.gap },
  help: { width: touch.min, height: touch.min, alignItems: 'center', justifyContent: 'center' },
  subtitle: { ...type.caption, color: color.textMuted },
  subtitleLive: { color: color.primary },
  helpText: { ...type.body, color: color.text, paddingBottom: space.xl },
  content: { flex: 1 },
  /**
   * `flexGrow` — NOT `flex` — is load-bearing (task 206). On a ScrollView's content container,
   * `flex: 1` would clamp the content to the viewport height and defeat scrolling entirely; the
   * screen would clip exactly as it did before. `flexGrow: 1` lets short content still fill the
   * viewport (so the centered empty / loading / error states stay centered) while tall content is
   * free to exceed it and scroll. The padding moves onto the measured view inside, so a field's
   * measured position is its scroll position (keyboard.tsx).
   */
  scrollContainer: { flexGrow: 1 },
  contentInner: { flexGrow: 1, padding: space.lg },
  /**
   * The plain slot is exactly the space between the header and the action bar. A list inside
   * windows its rows against this height; a slot that grew with its content (`flexGrow` alone)
   * let a `List` take its full content height, so it rendered every loaded row at once and the
   * action bar slid off screen.
   */
  contentFixed: { flex: 1, padding: space.lg },
  /**
   * The bottom dock: the screen's action and, on a place's top level, its tabs, as one block with
   * one rule above it. Two bars stacked with a rule each read as two competing bottoms.
   */
  dock: {
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
    backgroundColor: color.surface,
  },
  actionBar: { padding: space.lg },
  toastSlot: { paddingHorizontal: space.lg, paddingTop: space.md },
  // Last in the dock, or over the tabs: its own room under it, where the action has the bar's.
  toastAlone: { paddingBottom: space.md },
  // The tabs under it give the action its bottom breathing room, so the dock stays compact: the
  // button and tabs keep their full touch size, only the padding between them is trimmed.
  // Enough that the button clears the counts on the tabs' icons.
  actionBarAboveTabs: { paddingTop: space.md, paddingBottom: space.sm },
  /**
   * Content and the bottom action are one centred column no wider than `size.contentMax`. On a phone
   * that is the whole width; on a tablet lines and buttons stop at a readable width instead of
   * running edge to edge. The header and banner still span the screen, as app bars do.
   */
  column: { width: '100%', maxWidth: size.contentMax, alignSelf: 'center' },
  columnWide: { maxWidth: size.wideMax },
  columnFill: { flex: 1 },
  // Scrolled content holds the gutter inside its column, so the column is that much wider and its
  // edges still stand over the bottom button's.
  scrolled: { maxWidth: size.contentMax + 2 * space.lg },
  scrolledWide: { maxWidth: size.wideMax + 2 * space.lg },
});

/**
 * The title as a stamp. It keeps the title's room in the bar, but the text itself only hugs its
 * words, so it lands about its own middle rather than the middle of the bar.
 */
function StampedTitle({
  title,
  style,
  edges,
  testID,
}: {
  readonly title: string;
  readonly style: TextStyle;
  readonly edges: readonly (TextStyle | null)[];
  readonly testID: string;
}): React.JSX.Element {
  const stamp = useStamp();
  const coached = useCoachTarget(testID, { plain: true });
  return (
    <View style={[styles.stampSlot, ...edges]}>
      <AnimatedText ref={coached} testID={testID} style={[style, stamp]}>
        {title}
      </AnimatedText>
    </View>
  );
}

/** The steps a detail title takes down the type ladder to stay on one line. */
const DETAIL_TITLES = [type.heading, type.bodyBold, { ...type.bodySm, fontWeight: '600' }] as const;

/**
 * Which of `DETAIL_TITLES` a detail title is drawn at: the largest that keeps it on one line in the
 * `room` the bar's buttons leave it. A record name too long for one line at any size takes two, at
 * the middle size, or the smallest once a large font would make them three. Worked out from its
 * letters, so the size is settled before the first frame.
 */
export function detailTitleStep(title: string, room: number, textScale: number): 0 | 1 | 2 {
  const lines = (step: 0 | 1 | 2): number =>
    textWidth(title, DETAIL_TITLES[step], textScale) / Math.max(1, room);
  for (const step of [0, 1, 2] as const) if (lines(step) <= 1) return step;
  // Lines break between words, so two of them never fill whole.
  return lines(1) <= 1.7 ? 1 : 2;
}

/**
 * Whether a list root's title would break inside a word at title size beside the sync chip, search
 * and avatar: its longest word, at a bold glyph of about 0.62 of the font size, against the room
 * left in the bar. Such a title steps down to heading size ("Beranda" at the largest font on a
 * 360 dp phone), so it wraps between words or not at all.
 */
export function rootTitleBreaksWord(title: string, width: number, textScale: number): boolean {
  const room = width - 3 * touch.min - 2 * space.md;
  const longest = Math.max(0, ...title.split(/\s+/).map((word) => word.length));
  return longest * 0.62 * type.title.fontSize * textScale > room;
}

export function AppShell({
  title,
  titleVariant: titleVariantProp,
  stampTitle = false,
  titleChip,
  subtitle,
  subtitleAbout,
  subtitleLive = false,
  onBack,
  backLabel,
  syncChip,
  avatar,
  banner: ownBanner,
  pageBanner,
  children,
  bottomAction,
  scrollable = false,
  scrollKey,
  pageScroll,
  wide = false,
  overlay,
  help,
  testID = 'ui.appShell',
}: AppShellProps): React.JSX.Element {
  useScreenBack(onBack);
  // A screen whose state has no action passes `null`: no empty bar is drawn for it.
  const hasAction = bottomAction !== undefined && bottomAction !== null && bottomAction !== false;
  const titleVariant = titleVariantProp ?? (onBack === undefined ? 'root' : 'detail');
  const viewport = useViewport();
  const atEnd = [syncChip, avatar, help].filter(
    (one) => one !== undefined && one !== null && one !== false,
  ).length;
  // The bar's own padding, then the buttons, or the margin a bare edge has in place of one.
  const titleRoom =
    viewport.width -
    2 * space.xs -
    (onBack === undefined ? space.md : touch.min) -
    (atEnd === 0 ? space.md : atEnd * touch.min + (atEnd - 1) * touch.gap);
  const titleStyle =
    titleVariant === 'root'
      ? rootTitleBreaksWord(title, viewport.width, viewport.textScale)
        ? styles.titleDetail
        : styles.titleRoot
      : [styles.titleDetail, styles.titleDetailLong, styles.titleDetailLongest][
          detailTitleStep(title, titleRoom, viewport.textScale)
        ];
  const [locks, setLocks] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const scrollLock = useMemo(
    () => ({
      lock: () => {
        setLocks((n) => n + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          setLocks((n) => n - 1);
        };
      },
    }),
    [],
  );
  const reveal = useRevealingScroll();
  const kept = useKeptScroll(pageScroll, reveal.scroll);
  const keyboard = useKeyboardLift();
  // Over an open keyboard the tabs would only squeeze the screen: they come back when it closes.
  const placeTabs = useShellTabs();
  const search = useShellSearch();
  const lastingBanner = useShellBanner();
  const banner = ownBanner ?? lastingBanner;
  const tabs = keyboard.lift === 0 ? placeTabs : null;
  const toast = useShellToast();
  const pull = usePullRefresh();
  // Only a place's top level is pulled down: its own page, or the list inside it.
  const pagePull = onBack === undefined ? pull : null;
  // A sheet open over the screen covers the dock: it takes the toast and shows it above its own
  // action, and gives it back to the dock when it closes.
  const [sheets, setSheets] = useState(0);
  const takeToast = useCallback(() => {
    setSheets((open) => open + 1);
    return () => setSheets((open) => open - 1);
  }, []);
  const overlayToast = useMemo(() => ({ toast, take: takeToast }), [toast, takeToast]);
  const docked = sheets > 0 ? null : toast;
  // A lesson points at a record's number.
  const coachedTitle = useCoachTarget(stampTitle ? undefined : `${testID}.title`, { plain: true });
  const titleEdges = [
    onBack === undefined ? styles.titleAfterEdge : null,
    help === undefined && syncChip == null && avatar == null ? styles.titleBeforeEdge : null,
  ];
  return (
    <ScrollLockContext.Provider value={scrollLock}>
      {/* This shell draws the tabs and the toast; a shell nested inside draws neither. */}
      <ShellTabsProvider tabs={null}>
        <ShellBannerProvider banner={undefined}>
          <ShellToastProvider toast={null}>
            {/* The keyboard covers the screen rather than shrinking it (keyboard.tsx), so the shell lifts
          its content and bottom action above it. Measured in the window, so it adds nothing on a
          platform where the window did shrink. */}
            <View
              ref={keyboard.ref}
              testID={testID}
              style={[styles.root, keyboard.lift === 0 ? null : { paddingBottom: keyboard.lift }]}
            >
              <View testID={`${testID}.header`} style={styles.header}>
                {onBack === undefined ? null : (
                  <Pressable
                    testID={`${testID}.back`}
                    accessibilityRole="button"
                    accessibilityLabel={backLabel}
                    onPress={onBack}
                    style={styles.back}
                  >
                    <Icon name="back" size={size.iconInline} color={color.text} />
                  </Pressable>
                )}

                {stampTitle ? (
                  <StampedTitle
                    title={title}
                    style={titleVariant === 'root' ? styles.stampRoot : styles.stampDetail}
                    edges={titleEdges}
                    testID={`${testID}.title`}
                  />
                ) : titleChip === undefined || titleChip === null ? (
                  <View style={[styles.stampSlot, ...titleEdges]}>
                    <Text
                      ref={coachedTitle}
                      accessibilityRole="header"
                      testID={`${testID}.title`}
                      style={[titleStyle, styles.titleHug]}
                    >
                      {title}
                    </Text>
                    {subtitleAbout === undefined ? null : (
                      <ValueText lines={1} style={styles.subtitle} testID={`${testID}.about`}>
                        {subtitleAbout}
                      </ValueText>
                    )}
                    {subtitle === undefined ? null : (
                      <ValueText
                        lines={1}
                        style={[styles.subtitle, subtitleLive ? styles.subtitleLive : null]}
                        testID={`${testID}.subtitle`}
                      >
                        {subtitle}
                      </ValueText>
                    )}
                  </View>
                ) : (
                  <View style={[styles.titleWithChip, ...titleEdges]}>
                    <Text
                      accessibilityRole="header"
                      testID={`${testID}.title`}
                      style={[titleStyle, styles.titleBesideChip]}
                    >
                      {title}
                    </Text>
                    {titleChip}
                  </View>
                )}

                <View testID={`${testID}.headerRight`} style={styles.headerRight}>
                  {help === undefined ? null : (
                    <Pressable
                      testID={`${testID}.help`}
                      accessibilityRole="button"
                      accessibilityLabel={help.label}
                      onPress={() => setHelpOpen(true)}
                      style={styles.help}
                    >
                      <Icon name="help" size={size.iconInline} color={color.textMuted} />
                    </Pressable>
                  )}
                  {syncChip}
                  {titleVariant === 'root' && onBack === undefined ? search : null}
                  {avatar}
                </View>
              </View>

              {banner === undefined ? null : (
                <View testID={`${testID}.bannerSlot`}>
                  <BannerStrip>{banner}</BannerStrip>
                </View>
              )}
              {/* A page that does not scroll has nothing to scroll it away with: it sits under the slot. */}
              {scrollable || pageBanner === undefined ? null : (
                <View testID={`${testID}.pageBanner`}>
                  <BannerStrip>{pageBanner}</BannerStrip>
                </View>
              )}

              {/*
        The content slot. Plain View by default; a ScrollView only when the screen opts in (task 206
        — see the `scrollable` prop docs for why this is not the default). The slot keeps ONE testID
        either way so navigation and the Maestro flows do not care which shape it took.
      */}
              {scrollable ? (
                <ScrollView
                  key={scrollKey}
                  ref={reveal.scrollRef}
                  testID={`${testID}.content`}
                  style={styles.content}
                  contentContainerStyle={styles.scrollContainer}
                  // The header/action bar are fixed chrome; only this slot scrolls, so a bounce at the edges
                  // would read as the whole screen coming loose, except to pull it down.
                  bounces={pagePull !== null}
                  refreshControl={pullControl(pagePull)}
                  keyboardShouldPersistTaps="handled"
                  // A drag inside the content (reordering a list) holds the page still until it ends.
                  scrollEnabled={locks === 0}
                  onLayout={(event) => {
                    reveal.onLayout(event);
                    kept.onViewport(event.nativeEvent.layout.height);
                  }}
                  onContentSizeChange={kept.onContentSizeChange}
                  onScroll={(event) => {
                    reveal.onScroll(event);
                    kept.onScroll(event);
                  }}
                  onTouchStart={kept.onTouch}
                  onScrollBeginDrag={kept.onTouch}
                  scrollEventThrottle={16}
                >
                  {pageBanner === undefined ? null : (
                    <View testID={`${testID}.pageBanner`}>
                      <BannerStrip>{pageBanner}</BannerStrip>
                    </View>
                  )}
                  {/* What a focused field is measured against when it is scrolled into sight. */}
                  <View
                    ref={reveal.contentRef}
                    collapsable={false}
                    style={[
                      styles.contentInner,
                      styles.column,
                      wide ? styles.scrolledWide : styles.scrolled,
                    ]}
                    testID={`${testID}.contentInner`}
                  >
                    <RevealProvider port={reveal.port}>{children}</RevealProvider>
                  </View>
                </ScrollView>
              ) : (
                <View testID={`${testID}.content`} style={styles.contentFixed}>
                  <View style={[styles.column, styles.columnFill, wide ? styles.columnWide : null]}>
                    <PullRefreshProvider value={pagePull}>{children}</PullRefreshProvider>
                  </View>
                </View>
              )}

              {!hasAction && tabs === null && docked === null ? null : (
                <View testID={`${testID}.dock`} style={styles.dock}>
                  {docked === null ? null : (
                    <View
                      testID={`${testID}.toast`}
                      style={[styles.toastSlot, hasAction ? null : styles.toastAlone]}
                    >
                      <View style={styles.column}>{docked}</View>
                    </View>
                  )}
                  {!hasAction ? null : (
                    <View
                      testID={`${testID}.actionBar`}
                      style={[styles.actionBar, tabs === null ? null : styles.actionBarAboveTabs]}
                    >
                      <View style={[styles.column, wide ? styles.columnWide : null]}>
                        <ActionSlotContext.Provider value={String(scrollKey ?? '')}>
                          {bottomAction}
                        </ActionSlotContext.Provider>
                      </View>
                    </View>
                  )}
                  {tabs}
                </View>
              )}

              {/* Outside the content slot on purpose — see the `overlay` prop docs. Last, so it paints over
          the header, the action bar and the tabs the way a modal must. */}
              <OverlayToastProvider value={overlayToast}>
                <PullRefreshProvider value={null}>{overlay}</PullRefreshProvider>
              </OverlayToastProvider>
              {help === undefined || !helpOpen ? null : (
                <Sheet
                  title={title}
                  closeLabel={help.closeLabel}
                  onClose={() => setHelpOpen(false)}
                  testID={`${testID}.helpSheet`}
                >
                  <Text style={styles.helpText} testID={`${testID}.helpText`}>
                    {help.text}
                  </Text>
                </Sheet>
              )}
            </View>
          </ShellToastProvider>
        </ShellBannerProvider>
      </ShellTabsProvider>
    </ScrollLockContext.Provider>
  );
}
