/**
 * Android's back button, answered once for every screen: it does what the way out in front does.
 * An open sheet closes, else the screen's header arrow is pressed. Each registers itself here while
 * it is mounted and the app's back handler asks `pressBack` first, so no screen wires its own.
 * There is no `BackHandler` here: the same screens draw on the PC and the web.
 *
 * A place kept mounted out of sight (another tab, a locked shell, what a camera covers) has nothing
 * the person sees: `Shown` and `OutOfSight` mark it, and back passes it over.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

interface Way {
  /** Closes the sheet, or the header arrow; undefined on a screen with no way back of its own. */
  readonly out: (() => void) | undefined;
  readonly hidden: boolean;
}

type Entry = { readonly current: Way };

/** Open sheets and mounted screens, the last opened at the end. */
const sheets: Entry[] = [];
const screens: Entry[] = [];
/** Told each time a sheet closes (`TapGuard`). */
const closedListeners = new Set<() => void>();

const HiddenContext = createContext(false);
const BesideContext = createContext(false);

/**
 * Marks what is inside as not the person's to see or press while `hidden`, and inside anything else
 * that is. It stays drawn, behind whatever covers it.
 */
export function OutOfSight({
  hidden,
  style,
  testID,
  children,
}: {
  readonly hidden: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  const outer = useContext(HiddenContext);
  return (
    <View
      testID={testID}
      style={style}
      pointerEvents={hidden ? 'none' : 'auto'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    >
      <HiddenContext.Provider value={hidden || outer}>{children}</HiddenContext.Provider>
    </View>
  );
}

export function useOutOfSight(): boolean {
  return useContext(HiddenContext);
}

const FILL = { flex: 1 } as const;
const HIDDEN = { display: 'none' } as const;

/**
 * A place kept mounted, with what was typed in it, while another is in front. The one way to hide a
 * part of a phone screen (lint: bolusi/hidden-in-place).
 */
export function Shown({
  when,
  testID,
  children,
}: {
  readonly when: boolean;
  readonly testID?: string | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <OutOfSight testID={testID} style={when ? FILL : HIDDEN} hidden={!when}>
      {children}
    </OutOfSight>
  );
}

/** The list beside an open record: back closes the record, never the list's own arrow. */
export function BesideRecord({
  beside,
  children,
}: {
  readonly beside: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <BesideContext.Provider value={beside}>{children}</BesideContext.Provider>;
}

function useWay(list: Entry[], out: (() => void) | undefined, hidden: boolean): void {
  const entry = useRef<Way>({ out, hidden });
  entry.current = { out, hidden };
  useEffect(() => {
    list.push(entry);
    return () => {
      list.splice(list.indexOf(entry), 1);
    };
  }, [list]);
}

/** Back closes this sheet, the same as its own close or cancel. */
export function useSheetBack(close: () => void): void {
  useWay(sheets, close, useOutOfSight());
  useEffect(
    () => () => {
      for (const listener of closedListeners) listener();
    },
    [],
  );
}

/** Back presses this screen's header arrow. */
export function useScreenBack(onBack: (() => void) | undefined): void {
  const beside = useContext(BesideContext);
  useWay(screens, onBack, useOutOfSight() || beside);
}

/** Runs the way out in front; false when nothing in sight has one, and the app decides. */
export function pressBack(): boolean {
  const inSight = ({ current }: Entry): boolean => !current.hidden && current.out !== undefined;
  const front = sheets.filter(inSight).at(-1) ?? screens.filter(inSight).at(-1);
  if (front === undefined) return false;
  front.current.out?.();
  return true;
}

/** How long after a sheet closed a tap is still the second half of the one that closed it. */
export const TAP_GUARD_MS = 350;

/**
 * Takes the taps right after a sheet closed: the second tap of a double tap on a sheet's button
 * would land on whatever was under it. Mounted once by the app, over everything.
 */
export function TapGuard(): React.JSX.Element | null {
  const [guards, setGuards] = useState(0);
  useEffect(() => {
    const listener = (): void => setGuards((now) => now + 1);
    closedListeners.add(listener);
    return () => {
      closedListeners.delete(listener);
    };
  }, []);
  useEffect(() => {
    if (guards === 0) return undefined;
    const timer = setTimeout(() => setGuards(0), TAP_GUARD_MS);
    return () => clearTimeout(timer);
  }, [guards]);
  return guards === 0 ? null : (
    <View
      testID="tap-guard"
      collapsable={false}
      onStartShouldSetResponder={() => true}
      style={StyleSheet.absoluteFill}
    />
  );
}
