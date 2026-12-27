// How long a clip runs, read from its own file: an MP4 (or the MOV an iPhone films) says it in its
// `moov` box. The phone's picker tells the length of a clip it hands over; one shared from another
// app comes with none.

type ReadPart = (offset: number, length: number) => Promise<Uint8Array>;

const u32 = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] ?? 0) * 0x1000000 +
    ((bytes[at + 1] ?? 0) << 16) +
    ((bytes[at + 2] ?? 0) << 8) +
    (bytes[at + 3] ?? 0)) >>>
  0;
const u64 = (bytes: Uint8Array, at: number): number =>
  u32(bytes, at) * 0x100000000 + u32(bytes, at + 4);
const kindOf = (bytes: Uint8Array): string =>
  String.fromCharCode(...Array.from(bytes.subarray(4, 8)));

const BOXES_MAX = 200;

/** Where a box's contents begin and end, between `from` and `to`; null where there is none. */
async function findBox(
  read: ReadPart,
  kind: string,
  from: number,
  to: number,
): Promise<{ readonly from: number; readonly to: number } | null> {
  let at = from;
  for (let i = 0; i < BOXES_MAX && at + 8 <= to; i += 1) {
    const head = await read(at, 16);
    if (head.length < 8) return null;
    const short = u32(head, 0);
    const long = short === 1;
    const size = long ? u64(head, 8) : short === 0 ? to - at : short;
    if (size < (long ? 16 : 8) || !Number.isSafeInteger(at + size)) return null;
    if (kindOf(head) === kind) return { from: at + (long ? 16 : 8), to: Math.min(to, at + size) };
    at += size;
  }
  return null;
}

/** The length in milliseconds; null for a file that does not say. */
export async function clipLengthMs(read: ReadPart, sizeBytes: number): Promise<number | null> {
  const first = await read(0, 8);
  if (first.length < 8 || kindOf(first) !== 'ftyp') return null;
  const moov = await findBox(read, 'moov', 0, sizeBytes);
  const mvhd = moov === null ? null : await findBox(read, 'mvhd', moov.from, moov.to);
  if (mvhd === null) return null;
  const said = await read(mvhd.from, 32);
  const wide = said[0] === 1;
  if (said.length < (wide ? 32 : 20)) return null;
  const scale = u32(said, wide ? 20 : 12);
  const length = wide ? u64(said, 24) : u32(said, 16);
  return scale === 0 || length === 0 ? null : Math.round((length / scale) * 1000);
}
