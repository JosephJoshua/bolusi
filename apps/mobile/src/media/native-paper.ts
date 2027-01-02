// The pixels of a kept photo on a phone, for taking a signature from it. React Native hands out files,
// never pixels: the phone's image library cuts and shrinks the photo, and the PNG it writes is read.
import type { PaperPhoto } from '@bolusi/device/media/paper-signature';
import { pngPixels } from '@bolusi/device/media/png-pixels';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

export async function openExpoPaper(uri: string): Promise<PaperPhoto> {
  // Kept open until the signature is saved: the file it came from may be cleared at any time.
  const whole = await ImageManipulator.manipulate(uri).renderAsync();
  const { width, height } = whole;
  return {
    uri,
    width,
    height,
    close: () => whole.release(),
    async read(region, longest) {
      const originX = Math.floor(region.x * width);
      const originY = Math.floor(region.y * height);
      const wide = Math.max(1, Math.min(width - originX, Math.round(region.width * width)));
      const tall = Math.max(1, Math.min(height - originY, Math.round(region.height * height)));
      const context = ImageManipulator.manipulate(whole);
      context.crop({ originX, originY, width: wide, height: tall });
      if (Math.max(wide, tall) > longest) {
        context.resize(wide >= tall ? { width: longest } : { height: longest });
      }
      const image = await context.renderAsync();
      const saved = new File((await image.saveAsync({ format: SaveFormat.PNG })).uri);
      image.release();
      context.release();
      try {
        return pngPixels(await saved.bytes());
      } finally {
        saved.delete();
      }
    },
  };
}
