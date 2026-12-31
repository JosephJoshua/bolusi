// A photo picked on the customer's phone, cut down before it is sent: a full camera picture is
// several megabytes of their data.
import { REPORT_PHOTO_BYTES_MAX, REPORT_PHOTO_EDGE } from '@bolusi/schemas';

/** The picture as a JPEG in base64, small enough to send; rejects when it cannot be read. */
export async function smallJpeg(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (let edge = REPORT_PHOTO_EDGE; edge >= REPORT_PHOTO_EDGE / 4; edge /= 2) {
      const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const pen = canvas.getContext('2d');
      if (pen === null) throw new Error('no canvas');
      // A see-through picture (a screenshot) would turn black as a JPEG.
      pen.fillStyle = '#ffffff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', 0.75).split(',')[1] ?? '';
      if (jpeg !== '' && jpeg.length * 0.75 <= REPORT_PHOTO_BYTES_MAX) return jpeg;
    }
    throw new Error('photo too large');
  } finally {
    picture.close();
  }
}
