// Small made-up Office files, for the checks of what a sent document really is: a zip of the named
// parts (stored, or packed by `deflate`), and an older Office file with the named streams.

const ascii = (text: string): Uint8Array =>
  Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
const u16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff];
const u32 = (value: number): number[] => [...u16(value & 0xffff), ...u16(value >>> 16)];

export function zipOf(
  parts: Readonly<Record<string, string>>,
  deflate?: (bytes: Uint8Array) => Uint8Array,
): Uint8Array {
  const out: number[] = [];
  const directory: number[] = [];
  for (const [name, words] of Object.entries(parts)) {
    const plain = ascii(words);
    const packed = deflate?.(plain) ?? plain;
    const shared = [
      ...u16(20),
      ...u16(0),
      ...u16(deflate === undefined ? 0 : 8),
      ...u32(0),
      ...u32(0),
      ...u32(packed.length),
      ...u32(plain.length),
      ...u16(name.length),
      ...u16(0),
    ];
    directory.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...shared,
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(out.length),
      ...ascii(name),
    );
    out.push(...u32(0x04034b50), ...shared, ...ascii(name), ...packed);
  }
  const count = Object.keys(parts).length;
  const at = out.length;
  return Uint8Array.from([
    ...out,
    ...directory,
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(count),
    ...u16(count),
    ...u32(directory.length),
    ...u32(at),
    ...u16(0),
  ]);
}

const TYPE = 'application/vnd.openxmlformats-officedocument';
/** The parts of the three Office kinds, as few as make one. */
export const OFFICE_PARTS = {
  xlsx: {
    '[Content_Types].xml': `<Types><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.spreadsheetml.sheet.main+xml"/></Types>`,
    'xl/workbook.xml': '<workbook/>',
  },
  docx: {
    '[Content_Types].xml': `<Types><Override PartName="/word/document.xml" ContentType="${TYPE}.wordprocessingml.document.main+xml"/></Types>`,
    'word/document.xml': '<document/>',
  },
  pptx: {
    '[Content_Types].xml': `<Types><Override PartName="/ppt/presentation.xml" ContentType="${TYPE}.presentationml.presentation.main+xml"/></Types>`,
    'ppt/presentation.xml': '<presentation/>',
  },
} as const;

const record = (id: number, data: readonly number[]): number[] => [
  ...u16(id),
  ...u16(data.length),
  ...data,
];
/** What an old Excel file says each of its sheets is. */
const SHEET = { sheet: [0, 0x10], macro: [1, 0x40], module: [6, 0x06], chart: [2, 0x20] } as const;

/**
 * The book of an older Excel file (`version` 5 or 8): the list of its sheets, then each sheet.
 * `said` is what the list calls each sheet, where that is not what the sheet is.
 */
export function xlsBook(
  sheets: readonly (keyof typeof SHEET)[],
  {
    version = 8,
    locked = false,
    said = sheets,
  }: { version?: 5 | 8; locked?: boolean; said?: readonly (keyof typeof SHEET)[] } = {},
): Uint8Array {
  const start = (kind: number): number[] =>
    record(0x0809, [...u16(version * 256), ...u16(kind), ...u32(0)]);
  const list = (places: readonly number[]): number[] => [
    ...start(0x05),
    ...(locked ? record(0x2f, u32(0)) : []),
    ...said.flatMap((kind, i) =>
      record(0x85, [...u32(places[i] ?? 0), 0, SHEET[kind][0], 1, 0, ...ascii('A')]),
    ),
    ...record(0x0a, []),
  ];
  const from = list([]).length;
  const bodies = sheets.map((kind) => [...start(SHEET[kind][1]), ...record(0x0a, [])]);
  const places = bodies.map((_, i) => from + bodies.slice(0, i).flat().length);
  return Uint8Array.from([...list(places), ...bodies.flat()]);
}

/** The start of a Word file's words, as Word 97 (`since` 0xc1) and the ones after it write it. */
export const docWords = (since = 0xc1): Uint8Array =>
  Uint8Array.from([...u16(0xa5ec), ...u16(since)]);

const CONTENTS: Readonly<Record<string, Uint8Array>> = {
  Workbook: xlsBook(['sheet']),
  Book: xlsBook(['sheet'], { version: 5 }),
  WordDocument: docWords(),
};
const END = 0xfffffffe;

/**
 * An older Office file: its header, one sector of the table, one of names (the root and at most
 * three streams), one that places the small streams, then what the streams hold. A stream given by
 * its name alone holds as little as makes one; `small` keeps them in the root's pieces of 64 bytes.
 */
export function oleOf(
  streams: readonly (string | readonly [string, Uint8Array])[],
  { small = false }: { small?: boolean } = {},
): Uint8Array {
  const held = streams.map((one) =>
    typeof one === 'string' ? ([one, CONTENTS[one] ?? new Uint8Array(0)] as const) : one,
  );
  const piece = small ? 64 : 512;
  const table: number[] = small ? [] : [0xfffffffd, END, END];
  const data: number[] = [];
  const names = held.map(([name, bytes]) => {
    const first = table.length;
    const count = Math.ceil(bytes.length / piece);
    for (let i = 0; i < count; i += 1) table.push(i === count - 1 ? END : first + i + 1);
    data.push(...bytes, ...new Array<number>(count * piece - bytes.length).fill(0));
    return { name, kind: 2, first: count === 0 ? END : first, length: bytes.length };
  });
  const sectors = Math.ceil(data.length / 512);
  const main = small
    ? [
        0xfffffffd,
        END,
        END,
        ...Array.from({ length: sectors }, (_, i) => (i === sectors - 1 ? END : i + 4)),
      ]
    : table;
  const bytes = new Uint8Array((4 + sectors) * 512).fill(0xff, 512, 1024).fill(0xff, 1536, 2048);
  const put = (at: number, values: readonly number[]): void => bytes.set(values, at);
  put(0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  put(30, u16(9));
  put(48, u32(1));
  put(56, u32(small ? 4096 : 0));
  put(60, u32(2));
  put(64, u32(1));
  put(68, u32(END));
  for (let i = 0; i < 109; i += 1) put(76 + i * 4, u32(i === 0 ? 0 : 0xffffffff));
  put(512, main.flatMap(u32));
  if (small) put(1536, table.flatMap(u32));
  put(2048, data);
  const root = {
    name: 'Root Entry',
    kind: 5,
    first: small ? 3 : END,
    length: small ? data.length : 0,
  };
  [root, ...names].forEach(({ name, kind, first, length }, i) => {
    const entry = 1024 + i * 128;
    put(
      entry,
      [...name].flatMap((char) => u16(char.charCodeAt(0))),
    );
    put(entry + 64, [...u16((name.length + 1) * 2), kind]);
    put(entry + 116, [...u32(first), ...u32(length)]);
  });
  return bytes;
}

/**
 * An older Office file of `sectors` sectors whose names fill `names` of them, four to a sector
 * from the root's on: each a stream `streams` gives, in turn. The rest holds one stream, `held` over
 * and over. `next` has each sector of a chain followed by itself.
 */
export function bigOle({
  sectors,
  names,
  streams,
  held,
  next = {},
}: {
  readonly sectors: number;
  readonly names: number;
  readonly streams: readonly string[];
  readonly held: Uint8Array;
  readonly next?: { readonly names?: 'itself'; readonly held?: 'itself' };
}): Uint8Array {
  const bytes = new Uint8Array((sectors + 1) * 512);
  const view = new DataView(bytes.buffer);
  const put = (at: number, value: number): void => view.setUint32(at, value, true);
  const tables = Math.ceil((sectors + 1) / 128);
  const lists = Math.ceil(Math.max(0, tables - 109) / 127);
  const firstName = tables + lists;
  const firstHeld = firstName + names;
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(30, 9, true);
  put(48, firstName);
  put(60, END);
  put(68, lists === 0 ? END : tables);
  for (let i = 0; i < 109; i += 1) put(76 + i * 4, i < tables ? i : 0xffffffff);
  for (let i = 0; i < lists; i += 1) {
    const at = (tables + i + 1) * 512;
    for (let j = 0; j < 127; j += 1) {
      const table = 109 + i * 127 + j;
      put(at + j * 4, table < tables ? table : 0xffffffff);
    }
    put(at + 508, i === lists - 1 ? END : tables + i + 1);
  }
  for (let id = 0; id < sectors; id += 1) {
    const last = id === firstHeld - 1 || id === sectors - 1;
    const loops = id < firstHeld ? next.names : next.held;
    const after = id < firstName ? 0xfffffffd : loops === 'itself' ? id : last ? END : id + 1;
    put(512 + id * 4, after);
  }
  for (let i = 0; i < names * 4; i += 1) {
    const at = (firstName + 1) * 512 + i * 128;
    const name = i === 0 ? 'Root Entry' : (streams[(i - 1) % streams.length] ?? '');
    [...name].forEach((char, j) => view.setUint16(at + j * 2, char.charCodeAt(0), true));
    view.setUint16(at + 64, (name.length + 1) * 2, true);
    bytes[at + 66] = i === 0 ? 5 : 2;
    put(at + 116, i === 0 ? END : firstHeld);
    put(at + 120, i === 0 ? 0 : (sectors - firstHeld) * 512);
  }
  const from = (firstHeld + 1) * 512;
  for (let at = from; at + held.length <= bytes.length; at += held.length) bytes.set(held, at);
  return bytes;
}

export const textBytes = ascii;
