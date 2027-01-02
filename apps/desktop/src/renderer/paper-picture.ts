// The pixels of a picture in a browser page, for taking a signature from it.
import type { PaperPhoto } from '@bolusi/device/media/paper-signature';

export async function openPaperPicture(uri: string): Promise<PaperPhoto> {
  const picture = new Image();
  picture.src = uri;
  await picture.decode();
  const { naturalWidth: width, naturalHeight: height } = picture;
  return {
    uri,
    width,
    height,
    read: (region, longest) => {
      const wide = Math.max(1, region.width * width);
      const tall = Math.max(1, region.height * height);
      const scale = Math.min(1, longest / Math.max(wide, tall));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(wide * scale));
      canvas.height = Math.max(1, Math.round(tall * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (context === null) return Promise.reject(new Error('no canvas to read the photo'));
      context.imageSmoothingQuality = 'high';
      context.drawImage(
        picture,
        region.x * width,
        region.y * height,
        wide,
        tall,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return Promise.resolve({ width: canvas.width, height: canvas.height, channels: 4, data });
    },
  };
}
