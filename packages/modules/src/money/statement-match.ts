// Which of the payments staff recorded a bank statement proves arrived. It answers only what cannot
// be read another way; everything else is left for the owner, never guessed:
//
// - A transfer or a "Setor ke bank" is one line of its exact amount, a day before to four days after
//   it was recorded (banks post a weekend on Monday). Two alike are found when there are two such
//   lines; two payments and one line prove neither.
// - QRIS money comes in batches: a line is the sum of the payments since the last batch, whole or
//   less the bank's fee. Lines that read alike are one series, and a series is proved where three
//   batches or more in a row each take up exactly where the one before stopped, in one way only.
//   One made-up payment breaks that, so the batches around it are proved and it is not. A batch at
//   the end of such a row proves nothing yet: the next one shows where it stopped.
//
// Payments found earlier are matched again with the rest: they hold on to their own lines, so a file
// downloaded twice never lends an old line to a new payment. Pure: no bank, file or screen.
import { feeOn, type Fee } from './bank-fees.js';
import { bankDayOf, type Statement, type StatementLine } from './statement.js';

export interface Claim {
  readonly id: string;
  /** When it was recorded. */
  readonly at: number;
  readonly amount: number;
}

/** One QRIS paid into the account, with what the bank keeps of each payment, where it is known. */
export interface BatchedMethod {
  readonly fee: Fee | null;
  readonly claims: readonly Claim[];
}

export interface StatementMatch {
  /** The claims the statement proves arrived. */
  readonly found: ReadonlySet<string>;
  /** Not proved, though the statement covers every day the money could have come in on. */
  readonly absent: ReadonlySet<string>;
}

/** How far from its record a line may be, in days. */
export const MATCH_DAYS = { before: 1, after: 4 } as const;
/** Fewer batches in a row can add up by chance. */
const MIN_CHAIN = 3;

/** Lines that each may be this claim's, by place. */
function linesFor(claim: Claim, lines: readonly StatementLine[]): StatementLine[] {
  const day = bankDayOf(claim.at);
  return lines.filter(
    (line) =>
      line.amount === claim.amount &&
      line.day >= day - MATCH_DAYS.before &&
      line.day <= day + MATCH_DAYS.after,
  );
}

/**
 * The single claims proved among `lines`: claims and lines that could be each other's form a group,
 * proved when each of its claims can have a line of its own.
 */
function matchSingles(claims: readonly Claim[], lines: readonly StatementLine[]): Set<string> {
  const options = new Map(claims.map((claim) => [claim.id, linesFor(claim, lines)] as const));
  const claimsOf = new Map<number, string[]>();
  for (const [id, own] of options) {
    for (const line of own) claimsOf.set(line.at, [...(claimsOf.get(line.at) ?? []), id]);
  }
  const holder = new Map<number, string>();
  const place = (id: string, tried: Set<number>): boolean => {
    for (const { at } of options.get(id) ?? []) {
      if (tried.has(at)) continue;
      tried.add(at);
      const held = holder.get(at);
      if (held === undefined || place(held, tried)) {
        holder.set(at, id);
        return true;
      }
    }
    return false;
  };
  const alone = new Set(claims.filter(({ id }) => !place(id, new Set())).map(({ id }) => id));
  const found = new Set<string>();
  const seen = new Set<string>();
  for (const { id: start } of claims) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const id of group) {
      for (const { at } of options.get(id) ?? []) {
        for (const other of claimsOf.get(at) ?? []) {
          if (seen.has(other)) continue;
          seen.add(other);
          group.push(other);
        }
      }
    }
    if (!group.some((id) => alone.has(id))) group.forEach((id) => found.add(id));
  }
  return found;
}

/** What makes lines one series: their words, without the numbers, dates and codes that change. */
export const seriesOf = (text: string): string =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !/\d/.test(word))
    .join(' ');

interface Run {
  readonly start: number;
  readonly end: number;
  /** False for one that could end elsewhere by chance: it proves nothing, but the line is taken. */
  readonly held: boolean;
}

/** The runs of claims each line of a series may have paid out, in a chain long enough to trust. */
function matchSeries(
  claims: readonly Claim[],
  lines: readonly StatementLine[],
  kept: (amount: number) => number,
): ReadonlyMap<number, readonly Run[]> {
  const sums = [0];
  for (const { amount } of claims) sums.push(sums.at(-1)! + amount - kept(amount));
  const days = claims.map((claim) => bankDayOf(claim.at));
  /** Where the batch of `line` ends when it starts at `start`; null when none adds up to it. */
  const endOf = (line: StatementLine, start: number): number | null => {
    const goal = sums[start]! + line.amount;
    let low = start + 1;
    let high = claims.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      // The bank rounds the fee of the batch or of each payment: up to a rupiah apart for each.
      if (sums[middle]! + (middle - start) < goal) low = middle + 1;
      else high = middle;
    }
    if (low > claims.length || low <= start) return null;
    const exact = kept === none;
    if (Math.abs(sums[low]! - goal) > (exact ? 0 : low - start)) return null;
    const inTime = days[start]! >= line.day - MATCH_DAYS.after && days[low - 1]! <= line.day;
    return inTime ? low : null;
  };
  // Batches follow each other: (line, start) leads to (the next line, this one's end).
  const ends = lines.map((line) => {
    const byStart = new Map<number, number>();
    claims.forEach((_, start) => {
      const end = endOf(line, start);
      if (end !== null) byStart.set(start, end);
    });
    return byStart;
  });
  const before = lines.map(() => new Map<number, number>());
  const after = lines.map(() => new Map<number, number>());
  ends.forEach((byStart, k) => {
    for (const [start, end] of byStart) {
      const length = before[k]!.get(start) ?? 0;
      if (ends[k + 1]?.has(end) === true) {
        before[k + 1]!.set(end, Math.max(before[k + 1]!.get(end) ?? 0, length + 1));
      }
    }
  });
  for (let k = lines.length - 1; k >= 0; k -= 1) {
    for (const [start, end] of ends[k]!) {
      after[k]!.set(start, ends[k + 1]?.has(end) === true ? after[k + 1]!.get(end)! + 1 : 0);
    }
  }
  const runs = new Map<number, readonly Run[]>();
  lines.forEach((line, k) => {
    const chained = [...ends[k]!].flatMap(([start, end]) => {
      const [earlier, later] = [before[k]!.get(start) ?? 0, after[k]!.get(start)!];
      if (earlier + later + 1 < MIN_CHAIN) return [];
      // Held at both ends: by the batch beside it, or by the first or last payment there is.
      const held = (earlier > 0 || start === 0) && (later > 0 || end === claims.length);
      return [{ start, end, held }];
    });
    if (chained.length > 0) runs.set(line.at, chained);
  });
  return runs;
}

const none = (): number => 0;

export function matchStatement(
  statement: Statement,
  singles: readonly Claim[],
  batched: readonly BatchedMethod[],
): StatementMatch {
  const credits = statement.lines.filter((line) => line.amount > 0);
  const found = new Set<string>();

  const series = new Map<string, StatementLine[]>();
  for (const line of credits) {
    const key = seriesOf(line.text);
    series.set(key, [...(series.get(key) ?? []), line]);
  }
  // Every batch each line could be, over the methods, whole or less the fee.
  const batches = new Map<number, Map<string, { ids: readonly string[]; held: boolean }>>();
  batched.forEach(({ fee, claims }, method) => {
    const ordered = [...claims].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const ways = [
      none,
      ...(fee === null || fee.percent === 0 ? [] : [(amount: number) => feeOn(fee, amount)]),
    ];
    for (const lines of series.values()) {
      for (const kept of ways) {
        for (const [at, runs] of matchSeries(ordered, lines, kept)) {
          const could =
            batches.get(at) ?? new Map<string, { ids: readonly string[]; held: boolean }>();
          for (const { start, end, held } of runs) {
            const ids = ordered.slice(start, end).map(({ id }) => id);
            could.set([method, start, end].join(':'), { ids, held });
          }
          batches.set(at, could);
        }
      }
    }
  });
  // A line that can be read one way only proves its payments; one two lines would prove is not.
  const proofs = [...batches.values()]
    .filter((could) => could.size === 1)
    .flatMap((could) => [...could.values()].flatMap(({ ids, held }) => (held ? ids : [])));
  const times = new Map<string, number>();
  for (const id of proofs) times.set(id, (times.get(id) ?? 0) + 1);
  for (const [id, count] of times) if (count === 1) found.add(id);

  // A line that is a batch, or may be one, proves no transfer of the same amount.
  const free = credits.filter((line) => !batches.has(line.at));
  for (const id of matchSingles(singles, free)) found.add(id);

  const covers = (claim: Claim): boolean => {
    const day = bankDayOf(claim.at);
    return day - MATCH_DAYS.before >= statement.from && day + MATCH_DAYS.after <= statement.to;
  };
  const absent = new Set(
    singles
      .filter(
        (claim) => !found.has(claim.id) && covers(claim) && linesFor(claim, credits).length === 0,
      )
      .map(({ id }) => id),
  );
  return { found, absent };
}
