// Which of the payments staff recorded a bank statement proves arrived. It answers only what cannot
// be read another way; everything else is left for the owner, never guessed:
//
// - A transfer or a "Setor ke bank" is one line of its exact amount, a day before to four days after
//   it was recorded (banks post a weekend on Monday). Two alike are found when there are two such
//   lines; two payments and one line prove neither. A line that says it pays out QRIS or card
//   payments is never one, whatever its amount.
// - QRIS money comes in batches: a line is the sum of the payments since the last batch, whole or
//   less the bank's fee. Lines that read alike are one series, and a series is proved where three
//   batches or more in a row each take up exactly where the one before stopped, in one way only.
//   One made-up payment breaks that, so the batches around it are proved and it is not. A batch at
//   the end of such a row proves nothing yet: the next one shows where it stopped. A payment someone
//   answered "Tidak ada" may be such a made-up one, so the batches are also read without it.
//
// Payments found earlier are matched again with the rest: they hold on to their own lines, so a file
// downloaded twice never lends an old line to a new payment. Pure: no bank, file or screen.
import { feeKept, type Rate } from './bank-fees.js';
import { bankDayOf, type Statement, type StatementLine } from './statement.js';

export interface Claim {
  readonly id: string;
  /** When it was recorded. */
  readonly at: number;
  readonly amount: number;
}

/** One QRIS paid into the account, with what the bank keeps of each payment, as far as is known. */
export interface BatchedMethod {
  readonly rates: readonly Rate[];
  readonly claims: readonly Claim[];
  /** The claims someone looked for and did not find. */
  readonly missing?: ReadonlySet<string>;
}

export interface StatementMatch {
  /** The claims the statement proves arrived. */
  readonly found: ReadonlySet<string>;
  /** Not proved, though the statement covers every day the money could have come in on. */
  readonly absent: ReadonlySet<string>;
  /** The lines, by place, that pay out QRIS or card payments, or may. */
  readonly payouts: ReadonlySet<number>;
  /** Those of them that add up to QRIS payments, in one way or another. */
  readonly batches: ReadonlySet<number>;
}

/** How far from its record a line may be, in days. */
export const MATCH_DAYS = { before: 1, after: 4 } as const;
/** Fewer batches in a row can add up by chance. */
const MIN_CHAIN = 3;

/**
 * Whether a line says it pays out QRIS or card payments: "KR OTOMATIS ... QR", "KARTU DEBIT", "EDC",
 * "MDR", "SETTLEMENT", or by the company that pays them out ("DOMPET ANAK BANGSA"). A transfer that merely reads so is left for the owner to look up. BCA's
 * automatic credits are such payouts unless they name the transfer they come from.
 */
export function isSettlement(text: string): boolean {
  const words = text.toLowerCase();
  return (
    /qris|settle|xendit|midtrans|merch|mastercard|dompet anak|go-?pay|shopee ?pay|airpay/.test(
      words,
    ) ||
    /(?<![a-z])(qr|edc)/.test(words) ||
    /(?<![a-z])(mdr|mid|tid|gpn|visa|setl|settl|doku)(?![a-z])/.test(words) ||
    /(?<![a-z])(kartu|card) ?(debit|debet|kredit|credit)|(debit|credit) ?card/.test(words) ||
    (/kr ?otomatis/.test(words) &&
      !/(?<![a-z])(llg|rtgs|kliring|trsf|transfer|bi.?fast)/.test(words))
  );
}

/** Whether a settlement's words say it is of QRIS payments. */
export const saysQris = (text: string): boolean => /qris|(?<![a-z])qr/i.test(text);

/** Whether a settlement's words say it is of card payments, and not of QRIS. */
export const saysCard = (text: string): boolean =>
  !saysQris(text) &&
  /(?<![a-z])(edc|gpn|visa)|mastercard|(?<![a-z])(kartu|card) ?(debit|debet|kredit|credit)|(debit|credit) ?card/i.test(
    text,
  );

/**
 * Whether a line out is what the bank keeps of QRIS or card payments ("BIAYA MDR QRIS"). A top-up
 * with its admin, the account's own card fee or a machine's rent is not: nothing else records those.
 */
export const isSettlementFee = (text: string): boolean =>
  /(?<![a-z])mdr(?![a-z])|merchant discount/i.test(text) ||
  (saysQris(text) && /(?<![a-z])(biaya|potongan|adm|admin|fee|charge)(?![a-z])/i.test(text));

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

/** A line nothing in the books accounts for on its day. */
export interface UnaccountedLine {
  readonly line: StatementLine;
  /** The day of a later record of the same amount, which may be this money; null for none. */
  readonly recordedOn: number | null;
}

/**
 * The lines nothing in the books accounts for: each record of the account takes one line of its
 * amount near its day, and a transfer listed as one line with its charge takes both records. `moves`
 * are signed as the lines are, in whole rupiah as they are recorded, whatever cents the bank writes.
 * A record left over that was made days after its line is named beside it: a payment to a supplier
 * typed a week late is one, and recording the line too would count it twice.
 */
export function unknownLines(
  all: readonly StatementLine[],
  moves: readonly Claim[],
): readonly UnaccountedLine[] {
  const original = new Map(all.map((line) => [line.at, line] as const));
  const lines = all.map((line) => ({ ...line, amount: Math.round(line.amount) }));
  const holder = new Map<string, StatementLine>();
  const optionsOf = (line: StatementLine) =>
    moves.filter((move) => linesFor(move, [line]).length > 0);
  const place = (line: StatementLine, tried: Set<string>): boolean => {
    for (const { id } of optionsOf(line)) {
      if (tried.has(id)) continue;
      tried.add(id);
      const held = holder.get(id);
      if (held === undefined || place(held, tried)) {
        holder.set(id, line);
        return true;
      }
    }
    return false;
  };
  const left = lines.filter((line) => !place(line, new Set()));
  const spare = moves.filter(({ id }) => !holder.has(id));
  const alone = left.filter((line) => {
    for (const [index, one] of spare.entries()) {
      const other = spare.findIndex(
        (move, at) =>
          at !== index &&
          move.at === one.at &&
          linesFor({ ...one, amount: one.amount + move.amount }, [line]).length > 0,
      );
      if (other < 0) continue;
      spare.splice(Math.max(index, other), 1);
      spare.splice(Math.min(index, other), 1);
      return false;
    }
    return true;
  });
  return alone.map((line) => {
    const later = spare
      .filter(({ at, amount }) => amount === line.amount && bankDayOf(at) > line.day)
      .sort((a, b) => a.at - b.at)[0];
    if (later !== undefined) spare.splice(spare.indexOf(later), 1);
    return { line: original.get(line.at)!, recordedOn: later?.at ?? null };
  });
}

/** What makes lines one series: their words, without the numbers, dates and codes that change. */
export const seriesOf = (text: string): string =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !/\d/.test(word))
    .join(' ');

/** What the bank keeps of a payment. */
type Kept = (claim: Claim) => number;
const none: Kept = () => 0;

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
  kept: Kept,
): ReadonlyMap<number, readonly Run[]> {
  const sums = [0];
  for (const claim of claims) sums.push(sums.at(-1)! + claim.amount - kept(claim));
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

/** Another payment alike, near in time, that `claim` could be taken for. */
const twinOf =
  (claim: Claim) =>
  (other: Claim): boolean =>
    other.amount === claim.amount &&
    Math.abs(bankDayOf(other.at) - bankDayOf(claim.at)) <= MATCH_DAYS.after;

export function matchStatement(
  statement: Statement,
  singles: readonly Claim[],
  batched: readonly BatchedMethod[],
): StatementMatch {
  const credits = statement.lines.filter((line) => line.amount > 0);
  const found = new Set<string>();

  const series = new Map<string, StatementLine[]>();
  for (const line of credits) {
    if (line.unsided === true) continue;
    const key = seriesOf(line.text);
    series.set(key, [...(series.get(key) ?? []), line]);
  }
  // Every batch each line could be, with the payments of it the line would prove.
  const batches = new Map<number, Map<string, ReadonlySet<string>>>();
  batched.forEach(({ rates, claims, missing = new Set<string>() }, method) => {
    const all = [...claims].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const [flagged, unflagged] = [
      all.filter(({ id }) => missing.has(id)),
      all.filter(({ id }) => !missing.has(id)),
    ];
    const ways: Kept[] = [
      none,
      ...(rates.every(({ percent }) => percent === 0)
        ? []
        : [({ at, amount }: Claim) => feeKept(rates, at, amount)]),
    ];
    // Read without the flagged ones, a payment alike to one of them could be it: not proved.
    const readings = [
      { ordered: all, sure: () => true },
      ...(flagged.length === 0
        ? []
        : [{ ordered: unflagged, sure: (claim: Claim) => !flagged.some(twinOf(claim)) }]),
    ];
    for (const { ordered, sure } of readings) {
      for (const lines of series.values()) {
        for (const kept of ways) {
          for (const [at, runs] of matchSeries(ordered, lines, kept)) {
            const could = batches.get(at) ?? new Map<string, ReadonlySet<string>>();
            for (const { start, end, held } of runs) {
              const paid = ordered.slice(start, end);
              const key = [method, paid[0]!.id, paid.at(-1)!.id, paid.length].join(':');
              const proves = held ? paid.filter(sure).map(({ id }) => id) : [];
              could.set(key, new Set([...(could.get(key) ?? []), ...proves]));
            }
            batches.set(at, could);
          }
        }
      }
    }
  });
  // A line that can be read one way only proves its payments; one two lines would prove is not.
  const proofs = [...batches.values()]
    .filter((could) => could.size === 1)
    .flatMap((could) => [...could.values()].flatMap((proves) => [...proves]));
  const times = new Map<string, number>();
  for (const id of proofs) times.set(id, (times.get(id) ?? 0) + 1);
  for (const [id, count] of times) if (count === 1) found.add(id);

  // A line that is a batch, or may be one, proves no transfer of the same amount.
  const free = credits.filter(
    (line) => !batches.has(line.at) && line.unsided !== true && !isSettlement(line.text),
  );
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
  const payouts = new Set([
    ...batches.keys(),
    ...credits.filter((line) => isSettlement(line.text)).map(({ at }) => at),
  ]);
  return { found, absent, payouts, batches: new Set(batches.keys()) };
}
