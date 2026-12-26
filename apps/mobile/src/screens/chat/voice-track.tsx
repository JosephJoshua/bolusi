/**
 * The line a voice note fills as it plays. A tap or a drag on it goes to that part of the note; a
 * screen reader steps along it. Pure RN (`PanResponder`), as the swipe that answers a message is.
 */
import { t } from '@bolusi/i18n';
import { color, radius, touch } from '@bolusi/ui';
import { useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, StyleSheet, View } from 'react-native';

/** The dot that travels along the line. */
const THUMB = 14;
/** As tall as the round button beside it, so a finger finds the thin line. */
const BAND = 32;
/** One step of a screen reader's "further" and "back". */
const STEP = 0.1;

const share = (x: number, width: number): number =>
  width <= 0 ? 0 : Math.min(1, Math.max(0, x / width));

/** In a browser the release also arrives as a click, which would press the message under the line. */
const NO_CLICK = Platform.OS === 'web' ? { onClick: (e: Event) => e.stopPropagation() } : {};

export function VoiceTrack({
  progress,
  shown,
  value,
  onSeek,
  testID,
}: {
  /** 0 to 1. */
  readonly progress: number;
  /** The dot is drawn: the note plays or has begun. */
  readonly shown: boolean;
  /** Already-localized: how far it is, for a screen reader. */
  readonly value: string;
  readonly onSeek: (to: number) => void;
  readonly testID: string;
}): React.JSX.Element {
  const [drag, setDrag] = useState<number | null>(null);
  const width = useRef(0);
  const start = useRef(0);
  const seek = useRef(onSeek);
  seek.current = onSeek;
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          start.current = event.nativeEvent.locationX;
          setDrag(share(start.current, width.current));
        },
        onPanResponderMove: (_event, { dx }) => setDrag(share(start.current + dx, width.current)),
        onPanResponderRelease: (_event, { dx }) => {
          setDrag(null);
          seek.current(share(start.current + dx, width.current));
        },
        onPanResponderTerminate: () => setDrag(null),
        // A drag along the line is neither the list scrolling nor a swipe to answer.
        onPanResponderTerminationRequest: () => false,
      }),
    [],
  );
  const at = `${Math.round((drag ?? progress) * 100)}%` as const;
  return (
    <View
      {...responder.panHandlers}
      {...NO_CLICK}
      onLayout={(event) => {
        width.current = event.nativeEvent.layout.width;
      }}
      hitSlop={{ top: (touch.min - BAND) / 2, bottom: 0 }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t('auth.chat.voice.seek')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuetext={value}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) =>
        onSeek(progress + (actionName === 'increment' ? STEP : -STEP))
      }
      style={styles.band}
      testID={testID}
    >
      <View style={styles.track} pointerEvents="none">
        <View style={[styles.played, { width: at }]} />
      </View>
      {shown || drag !== null ? (
        <View style={[styles.thumb, { left: at }]} pointerEvents="none" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    height: BAND,
    justifyContent: 'center',
    marginRight: THUMB / 2,
    // A drag in a browser would select the words around the line, which ends the drag.
    userSelect: 'none',
  },
  track: {
    height: 4,
    borderRadius: radius.full,
    backgroundColor: color.textMuted,
    overflow: 'hidden',
  },
  played: { height: 4, backgroundColor: color.primary },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
});
