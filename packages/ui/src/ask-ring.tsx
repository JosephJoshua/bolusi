/**
 * AskRing: a ring that shows for a moment round the box it is put in, over its edges, to say "here"
 * after the page scrolled to it. It takes no touches and fades by itself.
 */
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';

import { NATIVE_DRIVER } from './motion.js';
import { border, color, motion, radius, space } from './tokens.js';

const HOLD_MS = 1_400;

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    left: -space.sm,
    right: -space.sm,
    top: -space.sm,
    bottom: -space.sm,
    borderRadius: radius.md,
    borderWidth: border.focus,
    borderColor: color.primary,
  },
  section: { top: space['2xl'] - space.sm },
});

export function AskRing({
  section = false,
}: {
  /** Round a `Section`, whose gap above it stays outside the ring. */
  readonly section?: boolean | undefined;
}): React.JSX.Element {
  const shown = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    // Only a fade, so it is the same for someone who asked for less movement.
    const fade = Animated.timing(shown, {
      toValue: 0,
      delay: HOLD_MS,
      duration: motion.duration.base,
      useNativeDriver: NATIVE_DRIVER,
    });
    fade.start();
    return () => fade.stop();
  }, [shown]);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.ring, section && styles.section, { opacity: shown }]}
      testID="ui.askRing"
    />
  );
}
