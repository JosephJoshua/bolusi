/**
 * How much room the app has, so a screen can use a tablet's width instead of stretching a phone
 * layout across it.
 *
 * Width classes follow Material 3's window size classes: `compact` is a phone in portrait, `medium`
 * a small tablet or a phone in landscape, `expanded` a tablet in landscape or a big tablet. A
 * screen picks a layout by class (one pane, or a list beside its detail) and never by device type:
 * a phone in split-screen is compact, a tablet in split-screen may be too.
 *
 * On a device the app fills its window, so the window size is the answer. Where screens sit in a
 * smaller box (one pane of a split screen, or the web preview's phone-width column),
 * `ViewportProvider` measures that box and the screens inside size themselves to it.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';

export type WidthClass = 'compact' | 'medium' | 'expanded';

/** Material 3 window size class breakpoints, in dp. */
export const breakpoint = Object.freeze({ medium: 600, expanded: 840 } as const);

export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly widthClass: WidthClass;
  /**
   * How much larger than a phone's room the person's text needs, never under 1. A pane "a phone
   * wide" at 1.3x text is 1.3 phones wide, or names break one word to a line.
   */
  readonly textScale: number;
}

export function widthClassOf(width: number): WidthClass {
  if (width >= breakpoint.expanded) return 'expanded';
  if (width >= breakpoint.medium) return 'medium';
  return 'compact';
}

const MeasuredContext = createContext<{ width: number; height: number } | null>(null);

/**
 * A browser always reports a font scale of 1, so the browser preview that draws text larger
 * (test-support `fontScaleScript`) says here how much larger, and the layout follows as on a device.
 */
export const previewFontScale = (globalThis as { bolusiFontScale?: number }).bolusiFontScale;

export function useViewport(): Viewport {
  const window = useWindowDimensions();
  const measured = useContext(MeasuredContext);
  const { width, height } = measured ?? window;
  return {
    width,
    height,
    widthClass: widthClassOf(width),
    textScale: Math.max(1, previewFontScale ?? window.fontScale),
  };
}

/** Sizes everything inside to this view's own box rather than the window. */
export function ViewportProvider({
  style,
  deferUntilMeasured = false,
  estimate,
  fixed,
  testID,
  children,
}: {
  readonly style?: StyleProp<ViewStyle>;
  /**
   * Render nothing until the box is measured, so no screen lays out for the wrong width first. For
   * a box far from the window's size (the web preview); a pane renders at once and settles on the
   * next frame instead of flashing empty.
   */
  readonly deferUntilMeasured?: boolean | undefined;
  /** The box's size until it is measured, when it is known to differ from the box around it. */
  readonly estimate?: { readonly width: number; readonly height: number } | undefined;
  /**
   * The size the screens inside lay out for, whatever the box measures. For a box whose size
   * follows a choice made inside it, which would otherwise flip that choice back and forth.
   */
  readonly fixed?: { readonly width: number; readonly height: number } | undefined;
  readonly testID?: string | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  // Until this box is measured, the screens inside see the box around it.
  const outer = useContext(MeasuredContext);
  return (
    <View
      style={style}
      testID={testID}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setBox((current) =>
          current?.width === width && current.height === height ? current : { width, height },
        );
      }}
    >
      {box === null && deferUntilMeasured ? null : (
        <MeasuredContext.Provider value={fixed ?? box ?? estimate ?? outer}>
          {children}
        </MeasuredContext.Provider>
      )}
    </View>
  );
}
