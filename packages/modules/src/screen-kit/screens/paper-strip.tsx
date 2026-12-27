// A strip of a photographed paper page around one line, enlarged from one edge, so a line of small
// print or a handwritten number reads on a phone (docs/ai.md): a supplier's nota line from its left
// edge where the writing starts, a count sheet's row from its right edge where the boxes are.
import { border, color, Icon, radius, size, space } from '@bolusi/ui';
import type { ThumbnailRef } from '@bolusi/schemas';
import { Image, type ImageLoadEventData } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useThumbnailState, type ThumbnailLoader } from '../index.js';

/** A page's own shape until its photo loads; a page is taller than wide. */
export const PAGE_ASPECT = 0.76;
/** How much the strip is enlarged unless told otherwise. */
const STRIP_ZOOM = 2;
const STRIP_HEIGHT = 48;

/** The page's own shape once its photo loads, so a line's place on it can be drawn. */
export function usePageAspect(): [number, (event: ImageLoadEventData) => void] {
  const [aspect, setAspect] = useState(PAGE_ASPECT);
  return [
    aspect,
    (event) => {
      if (event.source.width > 0 && event.source.height > 0) {
        setAspect(event.source.width / event.source.height);
      }
    },
  ];
}

export function PaperStrip({
  load,
  page,
  top,
  onPress,
  label,
  from = 'start',
  zoom = STRIP_ZOOM,
  testID,
}: {
  readonly load: ThumbnailLoader;
  readonly page: ThumbnailRef;
  /** Where the line sits down the page, 0 top, 1 bottom. */
  readonly top: number;
  /** Opens the whole page; `label` says so. */
  readonly onPress?: (() => void) | undefined;
  readonly label?: string | undefined;
  /** The edge the strip is enlarged from: where the writing to read is. */
  readonly from?: 'start' | 'end' | undefined;
  /** How many times the page's width the strip shows it at. */
  readonly zoom?: number | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const state = useThumbnailState(load, page);
  const [aspect, onLoad] = usePageAspect();
  if (state.kind !== 'ready') return null;
  const strip = (
    <View style={styles.strip} testID={testID}>
      {/* The page enlarged past the strip's width, its line moved up to the strip's middle. */}
      <View
        style={[
          styles.stripPage,
          from === 'end' ? styles.fromEnd : styles.fromStart,
          {
            width: `${zoom * 100}%`,
            aspectRatio: aspect,
            transform: [{ translateY: `${-top * 100}%` }],
          },
        ]}
      >
        <Image source={{ uri: state.uri }} contentFit="fill" style={styles.full} onLoad={onLoad} />
      </View>
      {onPress === undefined ? null : (
        <View style={styles.opens}>
          <Icon name="search" size={size.iconInline} color={color.text} />
        </View>
      )}
    </View>
  );
  if (onPress === undefined) return strip;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => (pressed ? styles.pressed : null)}
    >
      {strip}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    height: STRIP_HEIGHT,
    overflow: 'hidden',
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
  },
  stripPage: {
    position: 'absolute',
    top: STRIP_HEIGHT / 2,
  },
  // Says the strip opens, over whatever the photo shows there.
  opens: {
    position: 'absolute',
    right: space.xs,
    bottom: space.xs,
    padding: space.xs,
    borderRadius: radius.sm,
    backgroundColor: color.surface,
  },
  fromStart: { left: 0 },
  fromEnd: { right: 0 },
  full: { width: '100%', height: '100%' },
  pressed: { opacity: 0.7 },
});
