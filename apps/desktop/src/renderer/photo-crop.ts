// The square a person cuts from a picture for their profile photo: where it lies as they drag and
// zoom, and the small JPEG made of it.
import { PERSON_PHOTO_EDGE } from '@bolusi/schemas';

export interface Crop {
  /** The middle of the square, as a share of the picture's width and height. */
  readonly x: number;
  readonly y: number;
  /** 1 takes the largest square that fits; 3 a third of it. */
  readonly zoom: number;
}
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

export const ZOOM_MAX = 4;
export const WHOLE: Crop = { x: 0.5, y: 0.5, zoom: 1 };

/** The square in the picture's own pixels. */
export function squareOf(size: PictureSize, { x, y, zoom }: Crop) {
  const edge = Math.min(size.width, size.height) / zoom;
  return { left: x * size.width - edge / 2, top: y * size.height - edge / 2, edge };
}

/** The crop moved so that its square stays on the picture. */
export function within(size: PictureSize, crop: Crop): Crop {
  const zoom = Math.min(ZOOM_MAX, Math.max(1, crop.zoom));
  const edge = Math.min(size.width, size.height) / zoom;
  const middle = (at: number, length: number): number => {
    const half = edge / 2 / length;
    return Math.min(1 - half, Math.max(half, at));
  };
  return { x: middle(crop.x, size.width), y: middle(crop.y, size.height), zoom };
}

/** The picture dragged by this many pixels of a frame `frame` pixels wide. */
export function dragged(
  size: PictureSize,
  crop: Crop,
  by: { readonly dx: number; readonly dy: number },
  frame: number,
): Crop {
  const scale = squareOf(size, crop).edge / frame;
  return within(size, {
    ...crop,
    x: crop.x - (by.dx * scale) / size.width,
    y: crop.y - (by.dy * scale) / size.height,
  });
}

export function drawCrop(canvas: HTMLCanvasElement, picture: ImageBitmap, crop: Crop): void {
  const context = canvas.getContext('2d');
  if (context === null) return;
  const { left, top, edge } = squareOf(picture, crop);
  // JPEG has no transparency: a see-through picture lands on white, not black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, left, top, edge, edge, 0, 0, canvas.width, canvas.height);
}

/** The cut square as a small JPEG in base64. */
export function croppedJpeg(picture: ImageBitmap, crop: Crop): string {
  const canvas = document.createElement('canvas');
  canvas.width = PERSON_PHOTO_EDGE;
  canvas.height = PERSON_PHOTO_EDGE;
  drawCrop(canvas, picture, crop);
  const data = canvas.toDataURL('image/jpeg', 0.85);
  return data.slice(data.indexOf(',') + 1);
}
