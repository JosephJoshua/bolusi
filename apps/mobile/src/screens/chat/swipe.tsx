/**
 * Swipe a message to the right to answer it: the row follows the finger, an answer arrow comes in
 * behind it, and past the mark a release starts the answer. A short swipe, or one that goes up or
 * down, is the list scrolling and nothing else. Pure RN (`PanResponder`, `Animated`), as the photo
 * viewer's gestures are.
 */
import { Icon, NATIVE_DRIVER, color, radius, size, space } from '@bolusi/ui';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, PanResponder, Platform, StyleSheet, Vibration, type View } from 'react-native';

/** How far the finger travels before a release answers. */
export const SWIPE_REPLY_AT = 56;
/** The row never follows further than this. */
const SWIPE_REPLY_MAX = 80;
/** Sideways travel before the row takes the touch from the list. */
const SWIPE_CLAIM = 12;
/** The round ground the answer arrow sits on. */
const DISC = 36;

export function SwipeToReply({
  onReply,
  still = false,
  children,
}: {
  /** Absent for a line that cannot be answered: the row then never moves. */
  readonly onReply: (() => void) | undefined;
  /** The row stays where it is; what it holds is not drawn anew as this changes. */
  readonly still?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const x = useRef(new Animated.Value(0)).current;
  const reply = useRef(onReply);
  reply.current = still ? undefined : onReply;
  const past = useRef(false);
  // In a browser the press of what lies under the finger arrives as a click after the release,
  // whoever took the touch: the click that ends a swipe stops here.
  const swiped = useRef(false);
  const active = onReply !== undefined;
  const row = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const node = row.current as unknown as {
      addEventListener: (type: 'click', listener: (event: Event) => void, capture: true) => void;
      removeEventListener: (type: 'click', listener: (event: Event) => void, capture: true) => void;
    } | null;
    if (node === null) return undefined;
    const stop = (event: Event): void => {
      if (!swiped.current) return;
      swiped.current = false;
      event.stopPropagation();
      event.preventDefault();
    };
    node.addEventListener('click', stop, true);
    return () => node.removeEventListener('click', stop, true);
  }, [active]);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, { dx, dy }) =>
          reply.current !== undefined && dx > SWIPE_CLAIM && dx > 2 * Math.abs(dy),
        onPanResponderGrant: () => {
          past.current = false;
          swiped.current = true;
        },
        onPanResponderMove: (_event, { dx }) => {
          x.setValue(Math.max(0, Math.min(SWIPE_REPLY_MAX, dx)));
          const now = dx >= SWIPE_REPLY_AT;
          // One short buzz as the mark is crossed, so the hand knows a release will answer.
          if (now && !past.current) Vibration.vibrate(10);
          past.current = now;
        },
        onPanResponderRelease: () => {
          if (past.current) reply.current?.();
          Animated.spring(x, { toValue: 0, bounciness: 0, useNativeDriver: NATIVE_DRIVER }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(x, { toValue: 0, bounciness: 0, useNativeDriver: NATIVE_DRIVER }).start();
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [x],
  );
  if (onReply === undefined) return <>{children}</>;
  const shown = x.interpolate({
    inputRange: [0, SWIPE_REPLY_AT / 2, SWIPE_REPLY_AT],
    outputRange: [0, 0.3, 1],
    extrapolate: 'clamp',
  });
  const grown = x.interpolate({
    inputRange: [0, SWIPE_REPLY_AT],
    outputRange: [0.6, 1],
    extrapolate: 'clamp',
  });
  // The arrow stays in the middle of the room the message has left behind it.
  const middle = x.interpolate({
    inputRange: [0, SWIPE_REPLY_MAX],
    outputRange: [-DISC / 2, (SWIPE_REPLY_MAX - DISC) / 2],
    extrapolate: 'clamp',
  });
  return (
    <Animated.View ref={row} style={styles.row} {...responder.panHandlers}>
      <Animated.View
        style={[
          styles.arrow,
          { opacity: shown, transform: [{ translateX: middle }, { scale: grown }] },
        ]}
        pointerEvents="none"
      >
        <Icon name="reply" size={size.iconInline} color={color.primary} />
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { justifyContent: 'center' },
  arrow: {
    position: 'absolute',
    left: space.lg,
    width: DISC,
    height: DISC,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
