// `expo-image` in a browser, as far as the phone's screens use it: a picture fitted to its box.
import { unstable_createElement } from 'react-native-web';
import type { ImageStyle, StyleProp } from 'react-native';

export interface ImageLoadEventData {
  readonly source: { readonly width: number; readonly height: number };
}

export function Image({
  source,
  contentFit = 'cover',
  contentPosition = 'center',
  style,
  onLoad,
  testID,
}: {
  readonly source: { readonly uri: string };
  readonly contentFit?: 'contain' | 'cover' | 'fill';
  readonly contentPosition?: 'top' | 'center';
  readonly style?: StyleProp<ImageStyle>;
  readonly onLoad?: (event: ImageLoadEventData) => void;
  readonly testID?: string;
}): React.JSX.Element {
  return unstable_createElement('img', {
    src: source.uri,
    alt: '',
    draggable: false,
    testID,
    style: [{ objectFit: contentFit, objectPosition: contentPosition }, style],
    onLoad: (event: React.SyntheticEvent<HTMLImageElement>) =>
      onLoad?.({
        source: {
          width: event.currentTarget.naturalWidth,
          height: event.currentTarget.naturalHeight,
        },
      }),
  });
}
