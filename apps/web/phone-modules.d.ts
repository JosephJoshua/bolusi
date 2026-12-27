declare module 'virtual:phone-icons' {
  /** The icons the phone's screens use, by name, as the character that draws each. */
  export const glyphs: Readonly<Record<string, string>>;
  export const fontUrl: string;
}

declare module 'react-native-web' {
  /** An HTML element that takes React Native's styles and props. */
  export function unstable_createElement(
    tag: string,
    props: Readonly<Record<string, unknown>>,
  ): React.JSX.Element;
}
