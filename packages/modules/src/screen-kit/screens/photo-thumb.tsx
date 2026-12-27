// A photo by its signed ref on the phone, verified before display, with honest placeholders while
// it loads, before it arrives, and when its bytes do not match the signed hash (06 §6). Each module
// passes the state its own runtime resolved.
import { Icon, LoadingState, Text, color, radius, size, space, type } from '@bolusi/ui';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import type { ThumbnailState } from '../thumbnail.js';

export function ThumbnailView({
  state,
  full = false,
  fromTop = false,
  lost = false,
  words,
  testID,
}: {
  readonly state: ThumbnailState;
  /** Fill the parent and show the whole photo uncropped (the full-screen viewer). */
  readonly full?: boolean | undefined;
  /** Crop from the top, where paper says whose it is. */
  readonly fromTop?: boolean | undefined;
  /** While it is not there: it never will be. */
  readonly lost?: boolean | undefined;
  /** What is said under the icon while there is no photo; absent where the place says it itself. */
  readonly words?: { readonly unavailable: string; readonly mismatch: string } | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const frame = full ? styles.full : styles.placeholder;
  // The viewer behind a whole photo is dark.
  const wordsStyle = [styles.words, full ? styles.wordsFull : null];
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
          <Icon
            name={lost ? 'rejected' : 'pending'}
            size={size.iconInline}
            color={lost ? color.danger : color.textMuted}
          />
          {words === undefined ? null : <Text style={wordsStyle}>{words.unavailable}</Text>}
        </View>
      );
    case 'mismatch':
      return (
        <View style={frame} testID={`${testID}.mismatch`}>
          <Icon name="rejected" size={size.iconInline} color={color.danger} />
          {words === undefined ? null : <Text style={wordsStyle}>{words.mismatch}</Text>}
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
    gap: space.xs,
    padding: space.xs,
  },
  words: { ...type.caption, color: color.textMuted, textAlign: 'center' },
  wordsFull: { color: color.onPrimary },
  full: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
});
