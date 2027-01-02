/**
 * ChipRow — a row of choice chips that scrolls sideways, for lists whose length the shop or the
 * catalog decides (colours, quick brands, accessories) and for a board's views. Wrapped chips would
 * push the rest of the screen down by a line for every few choices; a row keeps one line's height
 * however many there are.
 *
 * It runs to the screen edges, and an edge with more to swipe to fades out. A chip that simply
 * stopped at the edge read as a label cut short (QA at the largest font: "Belum ada tek"), with no
 * sign that two more views sat past it; the fade says the row goes on. A chip that the row opens on
 * (`useRevealInRow`) is scrolled into sight, so a picked view past the edge is never hidden.
 */
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

import { useCoachTarget } from '../coach.js';
import { bleedMargins, bleedPadding, useBleed } from '../layout.js';
import { SCROLLS_SIDEWAYS } from '../text.js';
import { color, size, space, touch } from '../tokens.js';

export interface ChipRowProps {
  /** ToggleChip, ActionChip or Chip elements, in order. */
  readonly children: ReactNode;
  /**
   * Run through the screen's side padding (AppShell content, `space.lg`) to the screen edges.
   * Default on: a row inside a card or beside a label passes false.
   */
  readonly bleed?: boolean | undefined;
  /** Extra room around the chips inside the scroller (a compact control's touch slop). */
  readonly contentStyle?: StyleProp<ViewStyle>;
  /** What the row sits on, so the fade melts into it. */
  readonly background?: string | undefined;
  readonly accessibilityRole?: 'radiogroup' | 'tablist' | undefined;
  readonly testID?: string | undefined;
}

/** How far an edge fades: wide enough to read as "more", narrow enough to leave a chip readable. */
const FADE = space['3xl'];
/** Where the fade reaches the row's background: the outer part hides the cut chip edge entirely. */
const SOLID_FROM = 0.55;

const styles = StyleSheet.create({
  frame: { flexGrow: 0 },
  // A ScrollView grows by default; inside a scrolling screen that stretched the row to fill it.
  scroller: { flexGrow: 0 },
  // Chips are drawn at 36 dp with their touch padded to 48: Android delivers no touch outside a
  // ScrollView's bounds, so that padding lives inside the row.
  row: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'center',
    paddingVertical: (touch.min - size.control) / 2,
  },
  fade: { position: 'absolute', top: 0, bottom: 0, width: FADE },
  fadeStart: { left: 0 },
  fadeEnd: { right: 0 },
});

/**
 * Lets a chip ask to be in sight: when the row lays it out (the picked view), and with `picked`
 * when it has just been picked, which wins over where the person left the row.
 */
type Reveal = (x: number, width: number, picked?: boolean) => void;
const RevealContext = createContext<Reveal | null>(null);

/** For a chip inside a ChipRow: call with its layout to have the row scroll it into sight. */
export function useRevealInRow(): Reveal | null {
  return useContext(RevealContext);
}

function EdgeFade({
  side,
  background,
  testID,
}: {
  readonly side: 'start' | 'end';
  readonly background: string;
  readonly testID: string;
}): React.JSX.Element {
  // A gradient id is a document-wide name on the web: one per row, in characters a url() accepts.
  const id = `chipRowFade${useId().replace(/[^A-Za-z0-9]/g, '')}${side}`;
  // Clear at the inner edge, solid well before the outer one.
  const stops: readonly (readonly [number, number])[] =
    side === 'start'
      ? [
          [0, 1],
          [1 - SOLID_FROM, 1],
          [1, 0],
        ]
      : [
          [0, 0],
          [SOLID_FROM, 1],
          [1, 1],
        ];
  return (
    <View
      pointerEvents="none"
      style={[styles.fade, side === 'start' ? styles.fadeStart : styles.fadeEnd]}
      testID={testID}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
            {stops.map(([offset, opacity]) => (
              <Stop key={offset} offset={offset} stopColor={background} stopOpacity={opacity} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

export function ChipRow({
  children,
  bleed = true,
  contentStyle,
  background = color.surface,
  accessibilityRole,
  testID = 'ui.chipRow',
}: ChipRowProps): React.JSX.Element {
  // It bleeds through the screen's gutter (`useBleed`), and only the outer one beside another column.
  const gutter = useBleed();
  const scroller = useRef<ScrollView>(null);
  const width = useRef(0);
  const content = useRef(0);
  const offset = useRef(0);
  const pending = useRef<{ x: number; width: number } | null>(null);
  // The chip last asked to be in sight, shown again when the row's content grows after it asked
  // (a scroll to it before the row had its full width stops short, under the fade).
  const wanted = useRef<{ x: number; width: number } | null>(null);
  // The person moved the row themselves (a swipe, a wheel, a browser bringing a chip into view):
  // a layout or a growth no longer moves it under them, only a newly picked chip does.
  const moved = useRef(false);
  // Where the row's own last jump went, to tell its scroll report from the person's.
  const jumped = useRef<number | null>(null);
  const [more, setMore] = useState({ start: false, end: false });

  const update = useCallback(() => {
    // A pixel of rounding is not "more".
    const start = offset.current > 1;
    const end = content.current - offset.current - width.current > 1;
    setMore((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);

  const scrollToShow = useCallback(
    (x: number, itemWidth: number, picked = false) => {
      if (picked) moved.current = false;
      else if (moved.current) return;
      wanted.current = { x, width: itemWidth };
      if (width.current === 0) {
        pending.current = { x, width: itemWidth };
        return;
      }
      pending.current = null;
      const left = offset.current;
      const right = left + width.current;
      // In sight means clear of the fades too, so its label reads whole. At rest there is no
      // start fade, so a first chip there is in sight as it is.
      const shownFrom = left > 1 ? left + FADE : left;
      if (x >= shownFrom && x + itemWidth + FADE <= right) return;
      // A chip too wide for the room between the fades shows its start: its label reads from there.
      const to = Math.max(
        0,
        x < shownFrom ? x - FADE : Math.min(x - FADE, x + itemWidth + FADE - width.current),
      );
      jumped.current = to;
      scroller.current?.scrollTo({ x: to, animated: false });
      // A jump made here may not report a scroll (react-native-web), so the start fade would stay
      // off over a chip cut at the left edge: take the new offset now.
      offset.current = to;
      update();
    },
    [update],
  );

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      width.current = event.nativeEvent.layout.width;
      update();
      // Also when the row lost width after it was shown (a button beside it, a turned screen).
      const show = pending.current ?? wanted.current;
      if (show !== null) scrollToShow(show.x, show.width);
    },
    [update, scrollToShow],
  );
  const onContentSizeChange = useCallback(
    (contentWidth: number) => {
      // A jump made before the content had this width stopped at the end it had then, whatever
      // offset was asked for: take that, so the chip asked for is brought into sight again.
      offset.current = Math.min(offset.current, Math.max(0, content.current - width.current));
      content.current = contentWidth;
      update();
      if (wanted.current !== null) scrollToShow(wanted.current.x, wanted.current.width);
    },
    [update, scrollToShow],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = event.nativeEvent.contentOffset.x;
      // A jump past the content's end stops at the end it has.
      const landed =
        jumped.current === null
          ? null
          : Math.min(jumped.current, Math.max(0, content.current - width.current));
      const own =
        jumped.current !== null &&
        (Math.abs(x - jumped.current) <= 1 || (landed !== null && Math.abs(x - landed) <= 1));
      jumped.current = null;
      if (!own && Math.abs(x - offset.current) > 1) {
        moved.current = true;
        wanted.current = null;
      }
      offset.current = x;
      update();
    },
    [update],
  );

  return (
    <View style={[styles.frame, bleed ? bleedMargins(gutter) : null]}>
      <ScrollView
        ref={scroller}
        horizontal
        {...SCROLLS_SIDEWAYS}
        showsHorizontalScrollIndicator={false}
        // A tap on a chip lands even while a field above still holds the keyboard.
        keyboardShouldPersistTaps="handled"
        style={styles.scroller}
        contentContainerStyle={[styles.row, bleed ? bleedPadding(gutter) : null, contentStyle]}
        onLayout={onLayout}
        onContentSizeChange={onContentSizeChange}
        onScroll={onScroll}
        // Once the person swipes, the row stays where they leave it.
        onScrollBeginDrag={() => {
          moved.current = true;
          wanted.current = null;
        }}
        scrollEventThrottle={32}
        accessibilityRole={accessibilityRole}
        testID={testID}
      >
        <RevealContext.Provider value={scrollToShow}>{children}</RevealContext.Provider>
      </ScrollView>
      {more.start ? (
        <EdgeFade side="start" background={background} testID={`${testID}.fade.start`} />
      ) : null}
      {more.end ? (
        <EdgeFade side="end" background={background} testID={`${testID}.fade.end`} />
      ) : null}
    </View>
  );
}

/** The touch room a 36 dp chip reaches past what it draws, up to the 48 dp floor. */
const CHIP_SLOP = (touch.min - size.control) / 2;

const wrapStyles = StyleSheet.create({
  // Android delivers no touch outside a parent's bounds: the outer rows' slop lives inside the
  // group, and rows sit two slops apart so neighbouring targets never overlap.
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: space.sm,
    rowGap: 2 * CHIP_SLOP,
    paddingVertical: CHIP_SLOP,
  },
});

/**
 * ChipWrap — chips on as many lines as they need, for a set that must all be in sight at once (a
 * servisan's repair types). Each chip keeps its full 48 dp target on every line.
 */
export function ChipWrap({
  children,
  testID,
}: {
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <View style={wrapStyles.wrap} testID={testID}>
      {children}
    </View>
  );
}

/**
 * One option's pressable; inside a scrolling row the picked one asks to be in sight: when it is
 * laid out, and when it becomes the picked one (a tap on a chip half under the fade).
 */
export function RowOption({
  selected,
  justPicked,
  ...props
}: React.ComponentProps<typeof Pressable> & {
  readonly selected: boolean;
  /** The row's choice has changed since it opened. */
  readonly justPicked: boolean;
}): React.JSX.Element {
  const reveal = useRevealInRow();
  const box = useRef<{ x: number; width: number } | null>(null);
  const revealAcross = useCallback(() => {
    if (reveal !== null && box.current !== null) reveal(box.current.x, box.current.width, true);
  }, [reveal]);
  const coached = useCoachTarget(props.testID, { filled: selected, revealAcross });
  useEffect(() => {
    if (selected && reveal !== null && box.current !== null)
      reveal(box.current.x, box.current.width, true);
  }, [selected, reveal]);
  const onLayout =
    reveal === null
      ? undefined
      : (event: LayoutChangeEvent) => {
          const { x, width } = event.nativeEvent.layout;
          const joins = box.current === null;
          box.current = { x, width };
          if (selected) reveal(x, width, joins && justPicked);
        };
  return <Pressable ref={coached} {...props} onLayout={onLayout} />;
}
