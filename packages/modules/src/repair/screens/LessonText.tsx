/** What a lesson says, in lines that end where a person would pause, at any width and text size. */
import { Text, useFontScale, type TextProps } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { lessonLines } from '../lesson-lines.js';

export function LessonText({
  text,
  beside = 0,
  style,
  ...props
}: Omit<TextProps, 'children' | 'onLayout'> & {
  readonly text: string;
  /** What stands left and right of it, for its first drawing, before its own width is known. */
  readonly beside?: number;
}): React.JSX.Element {
  const window = useWindowDimensions();
  const scale = useFontScale();
  const [width, setWidth] = useState<number | null>(null);
  const { fontSize = 16 } = StyleSheet.flatten(style) ?? {};
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Text {...props} style={style}>
        {lessonLines(text, width ?? window.width - beside, fontSize * scale)}
      </Text>
    </View>
  );
}
