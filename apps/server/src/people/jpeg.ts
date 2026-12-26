/**
 * A JPEG with its size, without what a camera writes beside the picture (where and when it was
 * taken, on what phone); null for anything that is not one whole JPEG.
 */
export function plainJpeg(
  bytes: Uint8Array,
): { readonly bytes: Buffer; readonly width: number; readonly height: number } | null {
  const file = Buffer.from(bytes);
  if (file.length < 4 || file.readUInt16BE(0) !== 0xffd8) return null;
  if (file.readUInt16BE(file.length - 2) !== 0xffd9) return null;
  const kept: Buffer[] = [file.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let at = 2;
  while (at + 4 <= file.length) {
    if (file[at] !== 0xff) return null;
    const marker = file[at + 1] ?? 0;
    const end = at + 2 + file.readUInt16BE(at + 2);
    if (end < at + 4 || end > file.length) return null;
    // A frame header: C0 to CF, but for the three of them that are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (end < at + 9) return null;
      size = { height: file.readUInt16BE(at + 5), width: file.readUInt16BE(at + 7) };
    }
    // The picture itself follows the scan header, to the end of the file.
    if (marker === 0xda) {
      return size === null ? null : { bytes: Buffer.concat([...kept, file.subarray(at)]), ...size };
    }
    // Comments and application data go, but for what says how to read the colours.
    const colours = marker === 0xe0 || marker === 0xe2 || marker === 0xee;
    const aside = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef);
    if (!aside || colours) kept.push(file.subarray(at, end));
    at = end;
  }
  return null;
}
