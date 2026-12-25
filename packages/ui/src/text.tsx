/**
 * Text and text inputs that draw at the system font size after it changes with the app open.
 *
 * On Android a live font size change leaves text measured at the old size: React's next commit
 * brings back its own text nodes, with their old measures, so text draws at the new size inside
 * old boxes (QA runs on PR #45). Fresh text nodes measure at the new size, so these remount ONLY
 * the text nodes when the font scale changes. The screens around them keep their state, so an open
 * form and whatever was typed into it survive. MainActivity tells JS the new scale
 * (apps/mobile/plugins/withActivityConfigChanges.ts).
 *
 * Every text in the app goes through these instead of `react-native`'s (the lint rule says so).
 */
import { holdLastWord, holdSeparators } from '@bolusi/i18n';
import { createContext, useContext, type ComponentPropsWithRef, type ReactNode } from 'react';
import {
  Animated,
  Platform,
  Text as RNText,
  TextInput as RNTextInput,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';

const FontScaleContext = createContext(1);

/** Feeds the system font scale to every `Text` below. Put it once at the app's root. */
export function FontScaleProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const { fontScale } = useWindowDimensions();
  return <FontScaleContext.Provider value={fontScale}>{children}</FontScaleContext.Provider>;
}

/** The system font scale, for drawing that has to make room for text (a chart's axis). */
export function useFontScale(): number {
  return useContext(FontScaleContext);
}

/**
 * Wrapped text never leaves a short word alone on its last line. iOS breaks lines so when told to
 * (`lineBreakStrategyIOS`) and the browser does for longer text; Android cannot, and its even
 * lines break a short sentence early, so there and in the browser the last two words are held
 * together.
 */
const PRETTY = Platform.OS === 'web' ? ({ textWrap: 'pretty' } as object as TextStyle) : null;

const hold = (text: string): string =>
  Platform.OS === 'ios' ? holdSeparators(text) : holdLastWord(text);
const held = (children: ReactNode): ReactNode =>
  typeof children === 'string' ? hold(children) : children;

/**
 * Text never cuts itself off: labels, titles, chips and amounts wrap or the layout changes
 * (design guide §9). The one exception, a long value someone typed shown in a list row, is
 * `ValueText`.
 */
export type TextProps = Omit<
  ComponentPropsWithRef<typeof RNText>,
  'numberOfLines' | 'ellipsizeMode'
>;

export function Text({ style, children, ...props }: TextProps): React.JSX.Element {
  return (
    <RNText
      key={useContext(FontScaleContext)}
      lineBreakStrategyIOS="push-out"
      {...props}
      style={[PRETTY, style]}
    >
      {held(children)}
    </RNText>
  );
}

/**
 * A value someone typed (a customer's name, a part's model list) shown in a list row, cut to
 * `lines` with an ellipsis. Its full text must be one tap away. It marks itself so the browser
 * layout check allows the cut.
 */
export function ValueText({
  lines,
  style,
  children,
  ...props
}: TextProps & { readonly lines: number }): React.JSX.Element {
  const marked = { ...props, dataSet: { ellipsis: 'value' } } as TextProps;
  return (
    <RNText
      key={useContext(FontScaleContext)}
      numberOfLines={lines}
      lineBreakStrategyIOS="push-out"
      {...marked}
      // In the browser `textWrap` lets a line break again that `numberOfLines={1}` holds whole.
      style={lines === 1 ? style : [PRETTY, style]}
    >
      {held(children)}
    </RNText>
  );
}

/**
 * Props that mark a row meant to scroll sideways (a chip row, a photo strip), so the browser layout
 * check (`side-scroll`) allows content wider than the row there and nowhere else.
 */
export const SCROLLS_SIDEWAYS = { dataSet: { scrollX: 'row' } } as object;

/**
 * `Text` that takes animated styles, for figures and titles that move. The whole animated text
 * remounts on a new font scale, not just its text node inside: native-driven animations stay
 * bound to the view they started on, so a fresh view under the same animated node crashes Android
 * ("Animated node is already attached to a view").
 */
export function AnimatedText({
  style,
  children,
  ...props
}: Omit<
  ComponentPropsWithRef<typeof Animated.Text>,
  'numberOfLines' | 'ellipsizeMode'
>): React.JSX.Element {
  return (
    <Animated.Text
      key={useContext(FontScaleContext)}
      lineBreakStrategyIOS="push-out"
      {...props}
      style={PRETTY === null ? style : [PRETTY, style]}
    >
      {typeof children === 'string' ? hold(children) : children}
    </Animated.Text>
  );
}

/** The bare input under the design system's fields. Screens use `TextInput` or `SearchField`. */
export function NativeTextInput(
  props: ComponentPropsWithRef<typeof RNTextInput>,
): React.JSX.Element {
  return <RNTextInput key={useContext(FontScaleContext)} {...props} />;
}
