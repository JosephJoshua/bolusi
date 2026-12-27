// The gallery binding for `GalleryPort`: the system photo picker, then a resize into the cache, a
// photo by the camera's own rule and a logo smaller. Native only, and not device-verified here, like the rest of this folder's native
// files. Neither platform asks for photo permission: Android 13+ and iOS 14+ use the system picker.
import type { PersonPhotoTaking } from '@bolusi/modules/screen-kit';
import { PERSON_PHOTO_EDGE } from '@bolusi/schemas';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { compressCapture } from '@bolusi/device/media/compression';
import type { GalleryPort, PickedImage } from '@bolusi/device/media/import';

import type { ChatFilePlatform } from './chat-files.js';
import { expoImageCompressor } from './native.js';
import type { PersonPhotoPicker } from './person-photo-picker.js';

/** A logo prints a few centimetres wide; this keeps it sharp at 300 dpi without carrying a photo. */
const LOGO_MAX_EDGE = 800;

/** A picked photo made small by the camera's own rule. */
async function ready(asset: ImagePicker.ImagePickerAsset): Promise<PickedImage> {
  const { uri } = await compressCapture({ compressor: expoImageCompressor }, asset.uri, asset);
  return { uri, mime: 'image/jpeg' };
}

/** A photo another app shared in, by the same rule: its size is read from the photo itself. */
export async function photoOf(uri: string): Promise<PickedImage> {
  const { width, height } = await ImageManipulator.manipulate(uri).renderAsync();
  const small = await compressCapture({ compressor: expoImageCompressor }, uri, { width, height });
  return { uri: small.uri, mime: 'image/jpeg' };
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

/**
 * A video already on the phone, for the staff chat. An iPhone hands over its HEVC clips as an MP4 of
 * the size the chat's own recorder makes; Android hands the file over as it is. Null on cancel.
 */
export async function pickSavedVideo(): ReturnType<ChatFilePlatform['pickVideo']> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: false,
    videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (asset === undefined) return null;
  return {
    uri: asset.uri,
    mime: asset.mimeType,
    name: asset.fileName ?? null,
    durationMs: asset.duration == null || asset.duration <= 0 ? null : asset.duration,
  };
}

const CROPPED: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: true,
  aspect: [1, 1],
  quality: 1,
};

async function small(result: ImagePicker.ImagePickerResult): ReturnType<PersonPhotoTaking> {
  const asset = result.canceled ? undefined : result.assets[0];
  if (asset === undefined) return 'closed';
  try {
    // Some phones' crop is a pixel or more from square: the middle is taken.
    const edge = Math.min(asset.width, asset.height);
    const context = ImageManipulator.manipulate(asset.uri);
    context.crop({
      originX: Math.floor((asset.width - edge) / 2),
      originY: Math.floor((asset.height - edge) / 2),
      width: edge,
      height: edge,
    });
    context.resize({ width: PERSON_PHOTO_EDGE, height: PERSON_PHOTO_EDGE });
    const image = await context.renderAsync();
    const { base64 } = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.8,
      base64: true,
    });
    return base64 === undefined ? 'unreadable' : { jpeg: base64 };
  } catch {
    return 'unreadable';
  }
}

/**
 * A profile photo from this phone's camera or gallery: the system's own square crop, then made
 * small.
 */
export const expoPersonPhotoPicker: PersonPhotoPicker = {
  async camera() {
    if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) return 'noCamera';
    return small(
      await ImagePicker.launchCameraAsync({ ...CROPPED, cameraType: ImagePicker.CameraType.front }),
    );
  },
  gallery: async () => small(await ImagePicker.launchImageLibraryAsync(CROPPED)),
};
