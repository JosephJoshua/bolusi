// The phone's icons in a browser: the same font as the app's, cut down to the icons it uses when
// the web app is built (`phone-screens.ts`).
import { fontUrl, glyphs } from 'virtual:phone-icons';
import { StyleSheet, Text, type ColorValue } from 'react-native';

const FAMILY = 'phone-icons';

const face = new FontFace(FAMILY, `url(${JSON.stringify(fontUrl)}) format("woff2")`, {
  display: 'block',
});
document.fonts.add(face);
face.load().catch(() => undefined);

export default function PhoneIcon({
  name,
  size,
  color,
  testID,
}: {
  readonly name: string;
  readonly size: number;
  readonly color: ColorValue;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <Text
      testID={testID}
      aria-hidden
      selectable={false}
      style={[styles.glyph, { fontSize: size, lineHeight: size, color }]}
    >
      {glyphs[name]}
    </Text>
  );
}

const styles = StyleSheet.create({
  glyph: { fontFamily: FAMILY, fontWeight: 'normal', fontStyle: 'normal' },
});
