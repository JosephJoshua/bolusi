// The gallery binding for `GalleryPort`: the system photo picker, then a resize into the cache, a
// photo by the camera's own rule and a logo smaller. Native only, and not device-verified here, like the rest of this folder's native
// files. Neither platform asks for photo permission: Android 13+ and iOS 14+ use the system picker.
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { compressCapture } from '@bolusi/device/media/compression';
import type { GalleryPort, PickedImage } from '@bolusi/device/media/import';

import { expoImageCompressor } from './native.js';

/** A logo prints a few centimetres wide; this keeps it sharp at 300 dpi without carrying a photo. */
const LOGO_MAX_EDGE = 800;

/** A picked photo made small by the camera's own rule. */
async function ready(asset: ImagePicker.ImagePickerAsset): Promise<PickedImage> {
  const { uri } = await compressCapture({ compressor: expoImageCompressor }, asset.uri, asset);
  return { uri, mime: 'image/jpeg' };
}

export const expoGallery: GalleryPort = {
  async pick(use) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      quality: 1,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return null;
    if (use === 'photo') return ready(asset);
    // A PNG stays a PNG so a logo on a transparent background does not turn black as a JPEG.
    const png = asset.mimeType === 'image/png';
    const context = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > LOGO_MAX_EDGE) {
      context.resize(
        asset.width >= asset.height ? { width: LOGO_MAX_EDGE } : { height: LOGO_MAX_EDGE },
      );
    }
    const image = await context.renderAsync();
    const saved = await image.saveAsync(
      png ? { format: SaveFormat.PNG } : { format: SaveFormat.JPEG, compress: 0.85 },
    );
    return { uri: saved.uri, mime: png ? 'image/png' : 'image/jpeg' };
  },
  async pickSeveral(most) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: most,
      orderedSelection: true,
      quality: 1,
    });
    return (result.canceled ? [] : result.assets).map((asset) => () => ready(asset));
  },
};
