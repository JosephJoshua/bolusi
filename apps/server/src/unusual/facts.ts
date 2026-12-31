// What a recorded change says about itself, read from its shape alone (docs/ai.md, "Weekly check"):
// every field of its payload, what happened to the same record before it, and when it was made. No
// field, module or op type is named here, so one added later is compared from its first week.

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const STORE_OFFSET_MS = 9 * HOUR_MS;

/** A change as it was recorded, with what was recorded of the same record before it. */
export interface RecordedOp {
  readonly id: string;
  readonly type: string;
  readonly at: number;
  readonly receivedAt: number;
  readonly storeId: string | null;
  /** Null when nobody in Bolusi made it (an old servisan). */
  readonly userId: string | null;
  readonly entityId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Earlier changes of the record, or of the one it is for (a payment's servisan), oldest first. */
  readonly before: readonly EarlierOp[];
}

export interface EarlierOp {
  readonly type: string;
  readonly at: number;
  readonly userId: string;
  readonly amount: number | null;
}

/** One change as facts that can be counted (`marks`) and numbers that can be compared. */
export interface Facts {
  readonly id: string;
  readonly at: number;
  readonly storeId: string | null;
  readonly userId: string | null;
  readonly entityId: string;
  /** `path=value`, `path=` for one left empty. */
  readonly marks: readonly string[];
  readonly numbers: ReadonlyMap<string, number>;
  /** The Rupiah it is about: its own, else what was last recorded of the record. */
  readonly rupiah: number;
}

/** Fields that identify a person or open something: only whether they are filled is read. */
const KEPT_SECRET = /pass|pin(?!g)|token|secret|code|imei|phone|ktp|nik\b|hash|sha|link|nonce/i;
export const isSecret = (field: string): boolean => KEPT_SECRET.test(field);
/** What a photo or a video is kept under says nothing about the work. */
const isFile = (value: object): boolean => 'mediaId' in value;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const STORE_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Longer than this it is a sentence, told by whether it is there. */
const WORD_MAX = 40;
/** The least a number is taken for Rupiah from. */
export const RUPIAH_FROM = 1_000;
/** Ends the path of an amount that was below zero. */
const BELOW_ZERO = ' (below 0)';
const EPOCH_FROM = 1_000_000_000_000;
/** Entries of a list named together, "screen + battery". */
const TOGETHER_MAX = 5;

export const isRupiah = (value: number): boolean =>
  Number.isInteger(value) && Math.abs(value) >= RUPIAH_FROM;

interface Reading {
  readonly at: number;
  readonly marks: Set<string>;
  readonly numbers: Map<string, number>;
  /** Each value of a field inside a list, to be named together. */
  readonly together: Map<string, string[]>;
}

const add = (numbers: Map<string, number>, path: string, value: number): void =>
  void numbers.set(path, (numbers.get(path) ?? 0) + value);

function read(into: Reading, path: string, value: unknown, listed: boolean): void {
  const key = path.slice(path.lastIndexOf('.') + 1);
  const says = (word: string): void => {
    into.marks.add(`${path}=${word}`);
    if (listed) into.together.set(path, [...(into.together.get(path) ?? []), word]);
  };
  if (value === undefined) return;
  if (value === null || value === '' || value === false) {
    says(value === false ? 'false' : '');
  } else if (value === true) {
    says('true');
  } else if (isSecret(key) && typeof value !== 'object') {
    says('*');
  } else if (typeof value === 'number') {
    if (value >= EPOCH_FROM) add(into.numbers, `${path}.days`, (value - into.at) / DAY_MS);
    else {
      // Short and over are two things, each with its own usual size.
      add(into.numbers, value < 0 ? `${path}${BELOW_ZERO}` : path, Math.abs(value));
      if (value <= 0) says(value === 0 ? '0' : 'below 0');
    }
  } else if (typeof value === 'string') {
    if (STORE_DAY.test(value)) {
      add(into.numbers, `${path}.days`, (Date.parse(value) - into.at) / DAY_MS);
      return;
    }
    const word = value.trim().toLowerCase().replace(/\s+/g, ' ');
    says(word.length > WORD_MAX ? '*' : word);
  } else if (Array.isArray(value)) {
    if (value.length === 0) says('');
    else add(into.numbers, `${path}.count`, value.length);
    for (const one of value) read(into, `${path}[]`, one, true);
  } else if (typeof value === 'object') {
    if (isFile(value)) says('*');
    else {
      for (const [name, one] of Object.entries(value)) {
        read(into, path === '' ? name : `${path}.${name}`, one, listed);
      }
    }
  }
}

/** Every part of the day, three hours each: "jam 21 sampai 24". */
const HOURS = 3;

export function factsOf(op: RecordedOp): Facts {
  const into: Reading = { at: op.at, marks: new Set(), numbers: new Map(), together: new Map() };
  read(into, '', op.payload, false);
  for (const [path, words] of into.together) {
    if (words.length < 2 || words.length > TOGETHER_MAX) continue;
    into.marks.add(`${path}=${[...words].sort().join(' + ')}`);
  }
  const hour = Math.floor(((((op.at + STORE_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS) / HOUR_MS);
  const from = Math.floor(hour / HOURS) * HOURS;
  into.marks.add(`@hour=${String(from)}-${String(from + HOURS)}`);
  if (op.receivedAt - op.at > DAY_MS) into.marks.add('@sent=late');
  for (const type of new Set(op.before.map((one) => one.type))) into.marks.add(`@after=${type}`);
  for (const one of op.before) {
    if (one.userId === op.userId) into.marks.add(`@after own=${one.type}`);
  }
  const first = op.before[0];
  const last = op.before.at(-1);
  if (first === undefined || last === undefined) into.marks.add('@after=');
  else {
    into.numbers.set('@days since it began', Math.max(0, op.at - first.at) / DAY_MS);
    into.numbers.set('@days since the last change', Math.max(0, op.at - last.at) / DAY_MS);
  }
  const own = [...into.numbers.values()].filter(isRupiah).map(Math.abs);
  const amounts = op.before.flatMap(({ amount }) => (amount === null ? [] : [Math.abs(amount)]));
  return {
    id: op.id,
    at: op.at,
    storeId: op.storeId,
    userId: op.userId,
    entityId: op.entityId,
    marks: [...into.marks],
    numbers: into.numbers,
    rupiah: own.length > 0 ? Math.max(...own) : amounts.length > 0 ? Math.max(...amounts) : 0,
  };
}

const pathOf = (mark: string): string => mark.slice(0, mark.indexOf('='));
const wordOf = (mark: string): string => mark.slice(mark.indexOf('=') + 1);
/** A field whose words hardly ever come back is a number or a name of the record, not what it says. */
const NAMES_FROM = 0.9;

/** The fields that tell one record from another rather than what was done. */
function namingPaths(all: readonly Facts[]): ReadonlySet<string> {
  const seen = new Map<string, { times: number; readonly words: Set<string> }>();
  for (const { marks } of all) {
    for (const mark of marks) {
      const word = wordOf(mark);
      if (word === '' || word === '*') continue;
      const path = pathOf(mark);
      const of = seen.get(path) ?? { times: 0, words: new Set() };
      of.times += 1;
      of.words.add(word);
      seen.set(path, of);
    }
  }
  return new Set(
    [...seen].flatMap(([path, { times, words }]) =>
      times >= 10 && words.size > times * NAMES_FROM ? [path] : [],
    ),
  );
}

/** Marks each change that says the same as another of its store on that day. */
export function withTwins(all: readonly Facts[]): Facts[] {
  const naming = namingPaths(all);
  const times = new Map<string, number>();
  const keys = all.map(({ marks, numbers, storeId, at }) => {
    const said = marks.filter(
      (one) => !one.startsWith('@') && !UUID.test(wordOf(one)) && !naming.has(pathOf(one)),
    );
    const counted = [...numbers].flatMap(([path, value]) =>
      path.startsWith('@') || path.endsWith('.days') ? [] : [`${path}=${String(value)}`],
    );
    // One word alone is said again every day: it takes two that tell something.
    const telling = said.filter((one) => !/=(?:|\*|false|true|0)$/.test(one)).length;
    if (telling + counted.length < 2) return null;
    const day = Math.floor((at + STORE_OFFSET_MS) / DAY_MS);
    const key = [storeId ?? '', String(day), ...said.sort(), ...counted.sort()].join('|');
    times.set(key, (times.get(key) ?? 0) + 1);
    return key;
  });
  return all.map((one, at) => {
    const key = keys[at];
    return key != null && times.get(key)! > 1
      ? { ...one, marks: [...one.marks, '@same=today'] }
      : one;
  });
}

/** Fields that name somebody or somewhere. */
const NAMES = /name|address/i;

/** The sentences somebody wrote in a payload, whatever field they are in; no names and no secrets. */
export function sentencesIn(value: unknown, field = ''): string[] {
  if (typeof value === 'string') {
    const text = value.trim();
    return /\s/.test(text) && !isSecret(field) && !NAMES.test(field) ? [text] : [];
  }
  if (Array.isArray(value)) return value.flatMap((one) => sentencesIn(one, field));
  if (typeof value !== 'object' || value === null || isFile(value)) return [];
  return Object.entries(value).flatMap(([name, one]) => sentencesIn(one, name));
}
