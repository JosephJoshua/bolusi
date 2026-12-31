// Finds what is unusual in a business by learning what is usual (docs/ai.md, "Weekly check"). It
// knows no rule about any kind of work: every kind of change, every field of it and every store and
// person is compared the same way, with their own past and with the others, over the last week and
// the last quarter. What stands out is a case for the AI to look into, not yet a finding.
import { isRupiah, withTwins, type Facts } from './facts.js';
import { logit, logitNoise, mean, median, shareRise, spread, steady, trendOf } from './stats.js';

const DAY_MS = 86_400_000;

/** The two stretches looked at, in days, and how far back each one's usual goes. */
const STRETCHES = [
  { days: 7, usualDays: 182, least: 4 },
  { days: 91, usualDays: 273, least: 6 },
] as const;
/** How far back anything is read. */
export const HISTORY_DAYS = 371;
export const HISTORY_WEEKS = HISTORY_DAYS / 7;

/**
 * How many spreads from usual a case is. Hundreds of thousands of comparisons are made each week, so
 * at 3 a quiet week would have hundreds of cases; at this, about one by chance.
 */
const STANDS_OUT = 4.5;
/** With fewer changes of a kind before, there is no usual to compare with. */
const USUAL_FROM = 30;
/** Others to compare a store or a person with. */
const OTHERS_FROM = 3;
const OTHER_FROM = 20;
/** Marks looked at in pairs, the most telling of a kind. */
const PAIRED = 36;

/** Whom a case is about; neither when it is the whole business. */
export interface Whom {
  readonly storeId: string | null;
  readonly userId: string | null;
}

/** What a case is about, with the changes behind it. */
export interface Case {
  /**
   * `share`: more of the changes say this. `level`: a number is higher or lower than for similar ones.
   * `single`: one change is far from similar ones. `volume`: more or fewer in the week than usual.
   * `trend`: a slow change of the weekly count. `silent`: days with none.
   */
  readonly kind: 'share' | 'level' | 'single' | 'volume' | 'trend' | 'silent';
  readonly type: string;
  readonly whom: Whom;
  readonly days: number;
  /** `path=value` of what stands out, or the path of the number. */
  readonly what: readonly string[];
  /** What it was held against: their own past, or the other stores or people. */
  readonly against: 'past' | 'others';
  /** The marks similar changes were found by. */
  readonly similarBy: readonly string[];
  readonly seen: number;
  readonly of: number;
  /** What it usually is: a share, a count or an amount, as `seen` is. */
  readonly usual: number;
  /** Spreads from usual. */
  readonly z: number;
  /** The Rupiah of the changes behind it. */
  readonly rupiah: number;
  /** The changes behind it, newest first. */
  readonly ids: readonly string[];
}

export interface Counted {
  readonly type: string;
  readonly storeId: string;
  /** Null for the ones nobody in Bolusi made (old servisan). */
  readonly userId: string | null;
  /** 0 is the oldest week read, `HISTORY_WEEKS - 1` the week looked at. */
  readonly week: number;
  readonly count: number;
}

export interface CountedDay {
  readonly type: string;
  readonly storeId: string;
  /** Days before the end of the week looked at: 0 is its last day. */
  readonly ago: number;
  readonly count: number;
}

const strength = (one: Case): number =>
  Math.min(12, Math.abs(one.z)) + Math.min(3, Math.log10(1 + one.rupiah / 100_000) * 1.5);

/** What a case is about, the same another week. */
export const caseKey = ({ kind, type, whom, what }: Case): string =>
  [kind, type, whom.storeId ?? '*', whom.userId ?? '*', ...what].join('|');

// ── what similar changes usually say ────────────────────────────────────────────────────────

interface Compared {
  /** How far the number is from similar ones, in logarithms: 0.1 is about a tenth more. */
  readonly away: ReadonlyMap<Facts, number>;
  readonly usual: ReadonlyMap<Facts, number>;
  readonly spread: number;
  readonly similarBy: readonly string[];
}

/** Changes of one value it takes to know what is usual for it. */
const SIMILAR_FROM = 8;
/** Fields tried for finding similar changes. */
const SIMILAR_TRIED = 14;

/** Each change's word for a field; the longest when a list says several (they are named together). */
function wordsBy(rows: readonly Facts[]): Map<string, Map<Facts, string>> {
  const by = new Map<string, Map<Facts, string>>();
  for (const row of rows) {
    for (const mark of row.marks) {
      const at = mark.indexOf('=');
      const path = mark.slice(0, at);
      if (path.startsWith('@')) continue;
      const word = mark.slice(at + 1);
      const of = by.get(path) ?? new Map<Facts, string>();
      if (word.length >= (of.get(row)?.length ?? 0)) of.set(row, word);
      by.set(path, of);
    }
  }
  return by;
}

/**
 * A number of every change beside the usual one of similar changes. Which fields make changes
 * similar (the phone and the repair for a price, the part for a cost) is found, not told: the ones
 * that leave the numbers closest together.
 */
function compared(
  rows: readonly Facts[],
  path: string,
  words: ReadonlyMap<string, ReadonlyMap<Facts, string>>,
): Compared | null {
  const having = rows.filter((row) => (row.numbers.get(path) ?? 0) > 0);
  if (having.length < USUAL_FROM) return null;
  const log = new Map(having.map((row) => [row, Math.log(row.numbers.get(path)!)]));
  const middle = median([...log.values()]);

  type Grouping = readonly string[];
  const awayBy = (by: Grouping): { away: Map<Facts, number>; usual: Map<Facts, number> } => {
    const cells = new Map<string, Facts[]>();
    for (const row of having) {
      const key = by.map((field) => words.get(field)?.get(row) ?? '').join('|');
      const cell = cells.get(key);
      if (cell === undefined) cells.set(key, [row]);
      else cell.push(row);
    }
    const away = new Map<Facts, number>();
    const usual = new Map<Facts, number>();
    for (const cell of cells.values()) {
      if (cell.length < SIMILAR_FROM) continue;
      const own = median(cell.map((row) => log.get(row)!));
      for (const row of cell) {
        away.set(row, log.get(row)! - own);
        usual.set(row, Math.exp(own));
      }
    }
    return { away, usual };
  };
  const total = mean([...log.values()].map((value) => Math.abs(value - middle)));
  /** How close it leaves them; a change with nothing similar counts as far as it was. */
  const left = (away: ReadonlyMap<Facts, number>): number =>
    mean(having.map((row) => Math.abs(away.get(row) ?? log.get(row)! - middle)));

  let best: { by: Grouping; left: number } = { by: [], left: total };
  const fields = [...words]
    .filter(([, of]) => {
      const kinds = new Set(of.values()).size;
      return kinds > 1 && kinds * SIMILAR_FROM <= having.length * 2;
    })
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, SIMILAR_TRIED)
    .map(([field]) => field);
  for (let deep = 0; deep < 3; deep += 1) {
    const from = best;
    for (const field of fields) {
      if (from.by.includes(field)) continue;
      const by = [...from.by, field];
      const now = left(awayBy(by).away);
      if (now < best.left && now < from.left * 0.85) best = { by, left: now };
    }
    if (best === from) break;
  }
  const { away, usual } = awayBy(best.by);
  if (away.size < USUAL_FROM) return null;
  const wide = spread([...away.values()], 0);
  // Prices are round: many are exactly the usual one, and the rest still differ a little.
  return {
    away,
    usual,
    spread: Math.max(
      0.05,
      wide,
      mean([...away.values()].map((one) => Math.min(1, Math.abs(one)))) * 0.8,
    ),
    similarBy: best.by,
  };
}

// ── one kind of change ──────────────────────────────────────────────────────────────────────

interface Group {
  readonly whom: Whom;
  readonly rows: readonly Facts[];
}

function groupsOf(rows: readonly Facts[]): Group[] {
  const stores = new Map<string, Facts[]>();
  const people = new Map<string, Facts[]>();
  for (const row of rows) {
    if (row.storeId !== null) {
      const at = stores.get(row.storeId);
      if (at === undefined) stores.set(row.storeId, [row]);
      else at.push(row);
    }
    if (row.userId === null) continue;
    const key = `${row.storeId ?? ''}|${row.userId}`;
    const of = people.get(key);
    if (of === undefined) people.set(key, [row]);
    else of.push(row);
  }
  return [
    { whom: { storeId: null, userId: null }, rows },
    ...[...stores].map(([storeId, of]) => ({ whom: { storeId, userId: null }, rows: of })),
    ...[...people].map(([key, of]) => ({
      whom: { storeId: key.split('|')[0] || null, userId: key.split('|')[1]! },
      rows: of,
    })),
  ];
}

const levelOf = ({ storeId, userId }: Whom): 'person' | 'store' | 'business' =>
  userId !== null ? 'person' : storeId !== null ? 'store' : 'business';

const newestFirst = (rows: readonly Facts[]): string[] =>
  [...rows].sort((a, b) => b.at - a.at).map((row) => row.id);
const rupiahOf = (rows: readonly Facts[]): number => rows.reduce((sum, row) => sum + row.rupiah, 0);

/** The marks of a change by number, with those of its numbers far from similar ones. */
interface Marked {
  readonly names: readonly string[];
  readonly of: ReadonlyMap<Facts, readonly number[]>;
}

/** A mark on every change, or on hardly any, tells nothing apart. */
function telling(rows: readonly Facts[], more: ReadonlyMap<Facts, readonly string[]>): Marked {
  const times = new Map<string, number>();
  const all = new Map(rows.map((row) => [row, [...row.marks, ...(more.get(row) ?? [])]]));
  for (const marks of all.values())
    for (const one of marks) times.set(one, (times.get(one) ?? 0) + 1);
  const kept = [...times].filter(([, n]) => n >= STRETCHES[0].least && n < rows.length * 0.995);
  const number = new Map(kept.map(([name], at) => [name, at]));
  return {
    names: kept.map(([name]) => name),
    of: new Map(
      [...all].map(([row, marks]) => [
        row,
        marks.flatMap((one) => number.get(one) ?? []).sort((a, b) => a - b),
      ]),
    ),
  };
}

/** Counts marks, and pairs of the ones in `paired`, over some changes. */
function tallyOf(
  rows: readonly Facts[],
  { names, of }: Marked,
  paired: ReadonlySet<number>,
): { readonly n: number; readonly times: Map<number, number> } {
  const times = new Map<number, number>();
  const size = names.length;
  for (const row of rows) {
    const marks = of.get(row)!;
    for (const one of marks) times.set(one, (times.get(one) ?? 0) + 1);
    const pairs = marks.filter((one) => paired.has(one));
    for (let a = 0; a < pairs.length; a += 1) {
      for (let b = a + 1; b < pairs.length; b += 1) {
        const key = size + pairs[a]! * size + pairs[b]!;
        times.set(key, (times.get(key) ?? 0) + 1);
      }
    }
  }
  return { n: rows.length, times };
}

/** Marks that go together by themselves: "cancelled" always with a reason, one thing said twice. */
const marksOf = (key: number, size: number): readonly number[] =>
  key < size ? [key] : [Math.floor((key - size) / size), (key - size) % size];

/** Lets the server answer whoever is waiting before going on. */
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface ReadPart {
  /**
   * Of a kind with very many changes a part is read, all of the last week's before the rest: these
   * are the ones too many for a longer stretch.
   */
  readonly weekOnly?: ReadonlySet<string>;
  /**
   * The same work from before Bolusi, for its numbers alone: the old system recorded so little else
   * that every field Bolusi adds would look new.
   */
  readonly old?: readonly Facts[];
  /** Bolusi's own records are too few yet to say how often anything is usual. */
  readonly numbersOnly?: boolean;
}

/** The cases in one kind of change; `end` is the end of the week looked at. */
export async function casesOfType(
  type: string,
  read: readonly Facts[],
  end: number,
  { weekOnly = new Set(), old = [], numbersOnly = false }: ReadPart = {},
): Promise<Case[]> {
  const rows = withTwins(read);
  const all = [...rows, ...old];
  const within = (row: Facts, from: number, to: number): boolean =>
    row.at >= end - from * DAY_MS && row.at < end - to * DAY_MS;
  const cases: Case[] = [];

  // Numbers first: one far from similar ones is a mark like any other from here on.
  const paths = new Map<string, number>();
  for (const row of all)
    for (const path of row.numbers.keys()) paths.set(path, (paths.get(path) ?? 0) + 1);
  const words = wordsBy(all);
  const far = new Map<Facts, string[]>();
  const numbers = new Map<string, Compared>();
  for (const [path, times] of paths) {
    if (times < USUAL_FROM) continue;
    await breathe();
    const held = compared(all, path, words);
    if (held === null) continue;
    numbers.set(path, held);
    for (const [row, away] of held.away) {
      if (Math.abs(away) < Math.max(Math.log(1.3), held.spread * 3)) continue;
      far.set(row, [
        ...(far.get(row) ?? []),
        `${path}=${away > 0 ? 'far above' : 'far below'} similar`,
      ]);
    }
  }

  const groups = groupsOf(rows);
  const marked = telling(rows, far);
  const size = marked.names.length;
  const overall = tallyOf(rows, marked, new Set());
  // In pairs, those that split the changes best; a rare one far from similar ones is always among them.
  const paired = new Set(
    [...overall.times]
      .sort((a, b) => Math.min(b[1], rows.length - b[1]) - Math.min(a[1], rows.length - a[1]))
      .filter(([key], at) => at < PAIRED || marked.names[key]!.endsWith('similar'))
      .slice(0, PAIRED * 2)
      .map(([key]) => key),
  );

  for (const { days, usualDays, least } of STRETCHES) {
    await breathe();
    const now = groups.map((group) =>
      group.rows.filter((row) => within(row, days, 0) && (days === 7 || !weekOnly.has(row.id))),
    );
    const past = groups.map((group) =>
      group.rows.filter((row) => within(row, days + usualDays, days)),
    );
    const pastNumbers = groups.map(({ whom }, at) =>
      whom.userId !== null
        ? past[at]!
        : [
            ...past[at]!,
            ...old.filter(
              (row) =>
                within(row, days + usualDays, days) &&
                (whom.storeId === null || whom.storeId === row.storeId),
            ),
          ],
    );
    for (const [path, held] of numbers) {
      cases.push(...levelCases(type, path, held, { groups, now, past: pastNumbers, days, least }));
    }
    if (numbersOnly) continue;
    const nowTally = now.map((of) => tallyOf(of, marked, paired));
    const pastTally = past.map((of) => tallyOf(of, marked, paired));

    for (const [at, group] of groups.entries()) {
      if (at % 8 === 0) await breathe();
      const level = levelOf(group.whom);
      const seen = nowTally[at]!;
      const before = pastTally[at]!;
      if (seen.n < least) continue;
      const others = groups.flatMap((other, i) =>
        i !== at && levelOf(other.whom) === level ? [i] : [],
      );
      const found: { key: number; z: number; case: Case }[] = [];
      for (const [key, k] of seen.times) {
        if (k < least) continue;
        const share = k / seen.n;
        // Against their own past, less whatever moved for the others as well.
        const pastK = before.times.get(key) ?? 0;
        let z = 0;
        let usual = 0;
        let against: Case['against'] = 'past';
        if (before.n >= USUAL_FROM) {
          const sum = (of: typeof nowTally, what: (one: (typeof nowTally)[number]) => number) =>
            others.reduce((total, i) => total + what(of[i]!), 0);
          const nowN = sum(nowTally, (one) => one.n);
          const pastN = sum(pastTally, (one) => one.n);
          let moved = 1;
          if (nowN >= USUAL_FROM && pastN >= USUAL_FROM) {
            const was = (sum(pastTally, (one) => one.times.get(key) ?? 0) + 1) / (pastN + 2);
            const is = (sum(nowTally, (one) => one.times.get(key) ?? 0) + 1) / (nowN + 2);
            moved = Math.max(1, is / was);
          }
          usual = Math.min(1, (pastK / before.n) * moved);
          z = shareRise(k, seen.n, usual * before.n, before.n);
          if (!risen(share, usual)) z = 0;
        }
        // Against the others, for what has long been so; a quarter tells a habit from a chance.
        if (days > 7 && z < STANDS_OUT) {
          const held = others.filter((i) => nowTally[i]!.n >= OTHER_FROM);
          if (held.length >= OTHERS_FROM && seen.n >= OTHER_FROM) {
            const theirs = held.map((i) => logit(nowTally[i]!.times.get(key) ?? 0, nowTally[i]!.n));
            const middle = median(theirs);
            const apart = Math.max(0.35, spread(theirs, middle));
            const away =
              (logit(k, seen.n) - middle) / Math.sqrt(apart ** 2 + logitNoise(k, seen.n));
            const theirShare = 1 / (1 + Math.exp(-middle));
            if (away > z && risen(share, theirShare)) {
              z = away;
              usual = theirShare;
              against = 'others';
            }
          }
        }
        if (z < STANDS_OUT) continue;
        const what = marksOf(key, size);
        const behind = now[at]!.filter((row) =>
          what.every((one) => marked.of.get(row)!.includes(one)),
        );
        found.push({
          key,
          z,
          case: {
            kind: 'share',
            type,
            whom: group.whom,
            days,
            what: what.map((one) => marked.names[one]!),
            against,
            similarBy: [
              ...new Set(
                what.flatMap((one) => {
                  const name = marked.names[one]!;
                  return name.endsWith('similar')
                    ? (numbers.get(name.slice(0, name.lastIndexOf('=')))?.similarBy ?? [])
                    : [];
                }),
              ),
            ],
            seen: k,
            of: seen.n,
            usual,
            z,
            rupiah: rupiahOf(behind),
            ids: newestFirst(behind),
          },
        });
      }
      // Two marks together only when they tell clearly more than either alone.
      const alone = new Map(found.map((one) => [one.key, one.z]));
      cases.push(
        ...found
          .filter(
            ({ key, z }) =>
              key < size || marksOf(key, size).every((one) => z > (alone.get(one) ?? 0) + 1),
          )
          .map((one) => one.case),
      );
    }
  }

  for (const [path, held] of numbers) cases.push(...singleCases(type, path, held, rows, end));
  return cases;
}

/** Whether a share is worth a look beside the usual one, however sure the difference is. */
const risen = (share: number, usual: number): boolean =>
  share >= 0.03 && (share >= usual * 2 || share - usual >= 0.2);

/** A number that is steadily higher or lower than similar ones, for a store or a person. */
function levelCases(
  type: string,
  path: string,
  held: Compared,
  {
    groups,
    now,
    past,
    days,
    least,
  }: {
    readonly groups: readonly Group[];
    readonly now: readonly (readonly Facts[])[];
    readonly past: readonly (readonly Facts[])[];
    readonly days: number;
    readonly least: number;
  },
): Case[] {
  if (path.startsWith('@')) return [];
  const limit = held.spread * 3.5;
  const awayOf = (rows: readonly Facts[]): number[] =>
    rows.flatMap((row) => {
      const away = held.away.get(row);
      return away === undefined ? [] : [Math.max(-limit, Math.min(limit, away))];
    });
  const nowAway = now.map(awayOf);
  return groups.flatMap((group, at): Case[] => {
    const is = nowAway[at]!;
    if (is.length < least * 2) return [];
    const was = awayOf(past[at]!);
    const level = levelOf(group.whom);
    const others = groups.flatMap((other, i) =>
      i !== at && levelOf(other.whom) === level && nowAway[i]!.length >= OTHER_FROM
        ? [mean(nowAway[i]!)]
        : [],
    );
    const noise = (n: number): number => (held.spread ** 2 * BUNCHED_LEVEL) / n;
    let z = 0;
    let usual = 0;
    let against: Case['against'] = 'past';
    if (was.length >= USUAL_FROM) {
      usual = mean(was);
      z = (mean(is) - usual) / Math.sqrt(noise(is.length) + noise(was.length));
    }
    if (days > 7 && Math.abs(z) < STANDS_OUT && others.length >= OTHERS_FROM) {
      const middle = median(others);
      const apart = Math.max(0.03, spread(others, middle));
      const away = (mean(is) - middle) / Math.sqrt(apart ** 2 + noise(is.length));
      if (Math.abs(away) > Math.abs(z)) {
        z = away;
        usual = middle;
        against = 'others';
      }
    }
    const change = Math.exp(mean(is) - usual) - 1;
    if (Math.abs(z) < STANDS_OUT || Math.abs(change) < 0.1) return [];
    const behind = now[at]!.filter((row) => {
      const away = held.away.get(row);
      return away !== undefined && Math.sign(away - usual) === Math.sign(change);
    });
    const values = behind.flatMap((row) => row.numbers.get(path) ?? []);
    const amounts = isRupiah(Math.round(median(values)));
    return [
      {
        kind: 'level',
        type,
        whom: group.whom,
        days,
        what: [path, change > 0 ? 'higher' : 'lower'],
        against,
        similarBy: held.similarBy,
        seen: Math.round(change * 100),
        of: is.length,
        usual: 0,
        z,
        rupiah: amounts
          ? Math.round(
              behind.reduce(
                (sum, row) => sum + Math.abs(row.numbers.get(path)! - held.usual.get(row)!),
                0,
              ),
            )
          : 0,
        ids: newestFirst(behind),
      },
    ];
  });
}
/** Prices of one kind are set together, so they stray together too. */
const BUNCHED_LEVEL = 2;

/** One change far from similar ones is a case by itself only from here, and only for this much. */
const SINGLE_FROM = 6;
const SINGLE_RUPIAH = 250_000;

function singleCases(
  type: string,
  path: string,
  held: Compared,
  rows: readonly Facts[],
  end: number,
): Case[] {
  if (path.startsWith('@') || path.endsWith('.days')) return [];
  return rows.flatMap((row): Case[] => {
    const away = held.away.get(row);
    if (away === undefined || row.at < end - STRETCHES[0].days * DAY_MS || row.at >= end) return [];
    const z = away / held.spread;
    const value = row.numbers.get(path)!;
    const usual = held.usual.get(row)!;
    if (Math.abs(z) < SINGLE_FROM || Math.abs(value - usual) < SINGLE_RUPIAH) return [];
    return [
      {
        kind: 'single',
        type,
        whom: { storeId: row.storeId, userId: row.userId },
        days: STRETCHES[0].days,
        what: [path, away > 0 ? 'higher' : 'lower', row.id],
        against: 'others',
        similarBy: held.similarBy,
        seen: value,
        of: 1,
        usual: Math.round(usual),
        z,
        rupiah: Math.abs(value - usual),
        ids: [row.id],
      },
    ];
  });
}

// ── how many ────────────────────────────────────────────────────────────────────────────────

/** Weeks the usual count is read from, and the fewest of them that make one. */
const VOLUME_WEEKS = 26;
const VOLUME_FROM = 8;
/** The stretches a slow change is looked for over. */
const TREND_WEEKS = [26, 52] as const;
/** Few series are looked at for this, so it takes less to stand out. */
const TREND_FROM = 3;
/** A slow change smaller than this is not worth a word. */
const TREND_CHANGE = 0.15;
/** A week with fewer than this says little by itself. */
const TREND_COUNT = 10;

/** More or fewer of a kind of change in the week, or slowly over months, than is usual. */
export function volumeCases(counts: readonly Counted[]): Case[] {
  const series = new Map<string, { type: string; whom: Whom; weeks: number[] }>();
  const put = (type: string, whom: Whom, week: number, count: number): void => {
    const key = `${type}|${whom.storeId ?? ''}|${whom.userId ?? ''}`;
    const one = series.get(key) ?? { type, whom, weeks: Array<number>(HISTORY_WEEKS).fill(0) };
    one.weeks[week]! += count;
    series.set(key, one);
  };
  for (const { type, storeId, userId, week, count } of counts) {
    put(type, { storeId: null, userId: null }, week, count);
    put(type, { storeId, userId: null }, week, count);
    if (userId !== null) put(type, { storeId, userId }, week, count);
  }
  const last = HISTORY_WEEKS - 1;
  return [...series.values()].flatMap(({ type, whom, weeks }): Case[] => {
    const started = weeks.findIndex((count) => count > 0);
    const usual = weeks.slice(Math.max(started, last - VOLUME_WEEKS), last);
    if (usual.length < VOLUME_FROM) return [];
    const whole = series.get(`${type}||`)!.weeks;
    /** The same weeks of everyone else; none for the business as a whole. */
    const rest = whom.storeId === null ? null : whole.map((count, week) => count - weeks[week]!);
    const about = {
      type,
      whom,
      against: 'past' as const,
      similarBy: [],
      rupiah: 0,
      ids: [],
    };
    const out: Case[] = [];

    const middle = median(usual);
    const stray = Math.max(1, spread(usual.map(steady)));
    const now = weeks[last]!;
    // A holiday or a price rise that moved everyone's week explains this one's.
    let expected = middle;
    if (rest !== null) {
      const theirs = median(rest.slice(last - usual.length, last));
      expected = middle * ((rest[last]! + 10) / (theirs + 10));
    }
    const raw = (steady(now) - steady(middle)) / (stray * 1.1);
    const beside = (steady(now) - steady(expected)) / (stray * 1.1);
    const z =
      Math.sign(raw) === Math.sign(beside)
        ? Math.sign(raw) * Math.min(Math.abs(raw), Math.abs(beside))
        : 0;
    // One person's quiet week is a day off; the store's shows when nobody took the work over.
    if (Math.abs(z) >= STANDS_OUT && !(z < 0 && whom.userId !== null)) {
      out.push({
        ...about,
        kind: 'volume',
        days: 7,
        what: [z > 0 ? 'more' : 'fewer'],
        seen: now,
        of: 1,
        usual: Math.round(middle),
        z,
      });
    }

    if (whom.userId !== null) return out;
    let strongest: Case | null = null;
    for (const stretch of TREND_WEEKS) {
      if (last + 1 - started < stretch) continue;
      const own = weeks.slice(-stretch);
      if (median(own) < TREND_COUNT) continue;
      const trend = trendOf(own);
      const { change } = trend;
      let sure = trend.z;
      if (rest !== null && median(rest.slice(-stretch)) >= TREND_COUNT) {
        // What the other stores went through as well is the business's trend, not this store's.
        const others = trendOf(rest.slice(-stretch));
        const apart = change - others.change;
        sure *= Math.sign(apart) === Math.sign(change) ? Math.min(1, apart / change) : 0;
      }
      if (Math.abs(sure) < TREND_FROM || Math.abs(change) < TREND_CHANGE) continue;
      if (strongest !== null && Math.abs(strongest.z) >= Math.abs(sure)) continue;
      strongest = {
        ...about,
        kind: 'trend',
        days: stretch * 7,
        what: [change > 0 ? 'rising' : 'falling'],
        seen: Math.round(change * 100),
        of: stretch,
        usual: 0,
        z: sure,
      };
    }
    return strongest === null ? out : [...out, strongest];
  });
}

/** Days looked back over for days with nothing recorded. */
export const SILENT_DAYS = 28;
/** Few series are looked at for this, so it takes less to stand out. */
const SILENT_FROM = 3.2;

/**
 * Days a store recorded none of what it records nearly every day. `closed` are its planned closures,
 * in days before the end of the week.
 */
export function silentCases(
  days: readonly CountedDay[],
  closed: ReadonlyMap<string, ReadonlySet<number>>,
): Case[] {
  const series = new Map<string, { type: string; storeId: string; days: Map<number, number> }>();
  for (const { type, storeId, ago, count } of days) {
    const key = `${type}|${storeId}`;
    const one = series.get(key) ?? { type, storeId, days: new Map<number, number>() };
    one.days.set(ago, count);
    series.set(key, one);
  }
  const all = [...series.values()];
  return all.flatMap(({ type, storeId, days: of }): Case[] => {
    const oldest = Math.max(...of.keys());
    if (oldest < SILENT_DAYS * 2) return [];
    const shut = closed.get(storeId) ?? new Set();
    const beside = all.filter((one) => one.type === type && one.storeId !== storeId);
    /** Most other stores recorded none either: a holiday. */
    const holiday = (ago: number): boolean =>
      beside.length > 0 && beside.filter((one) => !one.days.has(ago)).length * 2 > beside.length;
    // Every weekday apart: a store shut on Sundays has no silent Sundays.
    let chance = 0;
    const silent: number[] = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const usual: number[] = [];
      for (let ago = SILENT_DAYS + weekday; ago <= oldest; ago += 7) usual.push(ago);
      const none = usual.filter((ago) => !of.has(ago)).length;
      // Never empty before: as unlikely as it is long, or as the day is busy.
      const surprise =
        none === 0
          ? Math.max(Math.log(2 * usual.length + 2), median(usual.map((ago) => of.get(ago)!)) / 2)
          : Math.log(usual.length / none);
      for (let ago = weekday; ago < SILENT_DAYS; ago += 7) {
        if (of.has(ago) || shut.has(ago) || holiday(ago)) continue;
        silent.push(ago);
        chance += surprise;
      }
    }
    // As surely as a z of the others: any days of the four weeks could have been the empty ones,
    // and days in a row are one thing that happened.
    silent.sort((one, other) => one - other);
    const runs = silent.filter((ago, n) => n === 0 || silent[n - 1] !== ago - 1).length;
    const ways = Array.from({ length: runs }, (_, n) =>
      Math.log((SILENT_DAYS - n) / (n + 1)),
    ).reduce((sum, one) => sum + one, 0);
    const z = Math.sqrt(Math.max(0, 2 * (chance - ways)));
    if (z < SILENT_FROM || !silent.some((ago) => ago < 7)) return [];
    return [
      {
        kind: 'silent',
        type,
        whom: { storeId, userId: null },
        days: SILENT_DAYS,
        what: ['none'],
        against: 'past',
        similarBy: silent.map(String),
        seen: silent.length,
        of: SILENT_DAYS,
        usual: 0,
        z,
        rupiah: 0,
        ids: [],
      },
    ];
  });
}

// ── the ones worth a look ───────────────────────────────────────────────────────────────────

/** Of one kind of change at one store before the others come first, so one trouble does not crowd them out. */
const ALIKE_MAX = 3;

/** What was looked into lately: cases by {@link caseKey}, and the changes behind them. */
export interface LookedAt {
  readonly keys: ReadonlySet<string>;
  readonly ids: ReadonlySet<string>;
}

/** Of a case's changes, how many may have been looked at already for it to be news. */
const NEWS_FROM = 0.5;

/**
 * The cases to look into, the strongest first, each told once: of several about much the same
 * changes, the clearest stays. One that was looked into lately, or is mostly made of changes that
 * were, is left out. Those beyond {@link ALIKE_MAX} of a kind come after all the others.
 */
export function strongest(
  all: readonly Case[],
  { keys, ids }: LookedAt = { keys: new Set(), ids: new Set() },
): Case[] {
  const first: Case[] = [];
  const later: Case[] = [];
  const kept: Held[] = [];
  const isNews = (one: Case): boolean =>
    !keys.has(caseKey(one)) &&
    (one.ids.length === 0 ||
      one.ids.filter((id) => ids.has(id)).length < one.ids.length * NEWS_FROM);
  const sorted = narrowest(all.filter(isNews)).sort((a, b) => strength(b) - strength(a));
  const alike = new Map<string, number>();
  for (const one of sorted) {
    if (kept.some((other) => sameThing(one, other))) continue;
    const key = `${one.type}|${one.whom.storeId ?? '*'}`;
    const before = alike.get(key) ?? 0;
    alike.set(key, before + 1);
    kept.push({ case: one, ids: new Set(one.ids) });
    (before < ALIKE_MAX ? first : later).push(one);
  }
  return [...first, ...later];
}

/** How much of a wider case one store or person must be for it to be theirs. */
const THEIRS_FROM = 0.7;

/**
 * Leaves out a case about the business that is nearly all some stores', each with a case of its own,
 * and one about a store that is nearly all one person's.
 */
function narrowest(all: readonly Case[]): Case[] {
  const alike = new Map<string, Case[]>();
  for (const one of all) {
    if (one.ids.length === 0) continue;
    const key = [one.kind, one.type, one.days, ...one.what].join('|');
    alike.set(key, [...(alike.get(key) ?? []), one]);
  }
  const wide = new Set<Case>();
  for (const cases of alike.values()) {
    for (const one of cases) {
      const ids = new Set(one.ids);
      const level = DEPTH[levelOf(one.whom)];
      const within = cases
        .filter((other) => DEPTH[levelOf(other.whom)] > level)
        .map((other) => other.ids.filter((id) => ids.has(id)));
      const together = new Set(
        cases
          .filter((other) => level === DEPTH.business && levelOf(other.whom) === 'store')
          .flatMap((other) => other.ids.filter((id) => ids.has(id))),
      );
      const enough = one.ids.length * THEIRS_FROM;
      const theirs = together.size >= enough || within.some((some) => some.length >= enough);
      if (theirs) wide.add(one);
    }
  }
  return all.filter((one) => !wide.has(one));
}
const DEPTH = { business: 0, store: 1, person: 2 } as const;

/** A case kept, with its changes ready to be compared with those of the next ones. */
interface Held {
  readonly case: Case;
  readonly ids: ReadonlySet<string>;
}

function sameThing(one: Case, { case: other, ids: theirs }: Held): boolean {
  if (one.ids.length === 0 || other.ids.length === 0) {
    // Fewer of what always comes together (a servisan and its photos) is one thing.
    return (
      one.ids.length === other.ids.length &&
      one.whom.storeId === other.whom.storeId &&
      one.what[0] === other.what[0] &&
      one.kind === other.kind
    );
  }
  return (
    one.ids.filter((id) => theirs.has(id)).length * 2 >= Math.min(one.ids.length, other.ids.length)
  );
}
