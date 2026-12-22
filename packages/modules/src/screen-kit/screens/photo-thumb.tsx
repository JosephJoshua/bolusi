// A photo by its signed ref on the phone, verified before display, with honest placeholders while
// it loads, before it arrives, and when its bytes do not match the signed hash (06 §6). Each module
// passes the state its own runtime resolved.
import { Icon, LoadingState, color, radius, size } from '@bolusi/ui';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import type { ThumbnailState } from '../thumbnail.js';

export function ThumbnailView({
  state,
  full = false,
  fromTop = false,
  testID,
}: {
  readonly state: ThumbnailState;
  /** Fill the parent and show the whole photo uncropped (the full-screen viewer). */
  readonly full?: boolean | undefined;
  /** Crop from the top, where paper says whose it is. */
  readonly fromTop?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const frame = full ? styles.full : styles.placeholder;
  switch (state.kind) {
    case 'ready':
      return (
        <Image
          source={{ uri: state.uri }}
          contentFit={full ? 'contain' : 'cover'}
          contentPosition={fromTop ? 'top' : 'center'}
          style={full ? styles.full : styles.thumb}
          testID={`${testID}.image`}
        />
      );
    case 'loading':
      return (
        <View style={frame} testID={`${testID}.loading`}>
          <LoadingState variant="spinner" />
        </View>
      );
    case 'unavailable':
      return (
        <View style={frame} testID={`${testID}.unavailable`}>
          <Icon name="pending" size={size.iconInline} color={color.textMuted} />
        </View>
      );
    case 'mismatch':
      return (
        <View style={frame} testID={`${testID}.mismatch`}>
          <Icon name="rejected" size={size.iconInline} color={color.danger} />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  thumb: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  placeholder: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  full: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
});
