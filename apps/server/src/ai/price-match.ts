// Matching the rows of a supplier's price list to the business's own goods (docs/ai.md, "Files in a
// question"). The words are compared the way the search boxes do, both ways round; the numbers and
// grades in a name ("A14", "128GB", "Pro", "OEM") must agree, since "LCD A14" is never "LCD A15".
import { compileQuery, DEFAULT_SYNONYMS, MIN_SCORE, scoreDocument } from '@bolusi/core';

export interface OwnGoods {
  readonly id: string;
  readonly name: string;
  readonly codes: readonly string[];
}

export interface GoodsMatch {
  readonly id: string;
  /** Whether it is plainly that one, rather than the likeliest. */
  readonly sure: boolean;
}

const SURE_MATCH = 0.75;
/** The goods scored for one row, those sharing its rarest words first. */
const SCORED_MAX = 12;
/** Two goods this close are not told apart. */
const TIE = 0.02;

/** Words that make another product of the same name. */
const VARIANTS: ReadonlySet<string> = new Set(
  'pro max plus ultra lite mini note air se fe neo prime play core duos oem ori original copy kw incell oled amoled tft ips super'.split(
    ' ',
  ),
);
/** Makers: a list for one maker leaves its name out. */
const MAKERS: ReadonlySet<string> = new Set(
  'samsung galaxy apple iphone ip xiaomi redmi poco oppo vivo realme infinix tecno itel huawei nokia asus honor'.split(
    ' ',
  ),
);
/** How many come in a pack says nothing of what it is. */
const PACK = /\b\d+\s*(?:pcs|pc|buah|unit|set|lembar)\b/g;

/** A name's words, "iphone11" as two and "A 14" also as one. */
function wordsOf(name: string): { readonly all: ReadonlySet<string>; readonly telling: string[] } {
  const plain = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(PACK, ' ')
    .replace(/(\p{L}{4,})(\d)/gu, '$1 $2')
    .replace(/(\d)\s+(gb|tb|mah|w|mm|inch)\b/g, '$1$2')
    .split(/[^\p{L}\d+]+/u)
    .map((word) => word.replace(/\++$/, (plus) => (plus === '' ? '' : ' plus')).split(' '))
    .flat()
    .filter((word) => word !== '');
  // "A 14" is "A14": a lone letter belongs to the number after it.
  const joined: string[] = [];
  for (const word of plain) {
    const before = joined.at(-1);
    if (before !== undefined && /^\p{L}$/u.test(before) && /^\d/.test(word)) {
      joined[joined.length - 1] = before + word;
    } else joined.push(word);
  }
  return {
    all: new Set(joined),
    telling: joined.filter((word) => /\d/.test(word) || VARIANTS.has(word)),
  };
}

const documentOf = (text: string) => ({ id: '', text: [text], rank: 0 });

/** Whether a text holds a word, a typo or another word for it included. */
const holds = (text: string, word: string): boolean => {
  const query = compileQuery(word, DEFAULT_SYNONYMS);
  return query !== null && scoreDocument(query, documentOf(text)) >= SURE_MATCH;
};

/** Each names a thing the other does not ("LCD" and "Konektor cas"): two kinds of goods. */
function differ(
  ours: ReadonlySet<string>,
  row: string,
  rows: ReadonlySet<string>,
  name: string,
): boolean {
  const lacksOne = (all: ReadonlySet<string>, other: ReadonlySet<string>, text: string) =>
    [...all].some(
      (word) =>
        !other.has(word) &&
        !/\d/.test(word) &&
        !VARIANTS.has(word) &&
        !MAKERS.has(word) &&
        !holds(text, word),
    );
  return lacksOne(ours, rows, row) && lacksOne(rows, ours, name);
}

/** Finds what a row of a price list is among the goods; null when it is none of them. */
export function goodsMatcher(goods: readonly OwnGoods[]): (name: string) => GoodsMatch | null {
  const known = goods.map((one) => ({
    ...one,
    ...wordsOf(one.name),
    query: compileQuery(one.name, DEFAULT_SYNONYMS),
  }));
  const holding = new Map<string, number[]>();
  known.forEach((one, i) => {
    for (const word of one.all) holding.set(word, [...(holding.get(word) ?? []), i]);
  });
  const byCode = new Map<string, number>();
  known.forEach((one, i) => {
    for (const code of one.codes) if (code.length >= 5) byCode.set(code.toLowerCase(), i);
  });

  return (name) => {
    for (const word of name.toLowerCase().split(/\s+/)) {
      const coded = byCode.get(word);
      if (coded !== undefined) return { id: known[coded]!.id, sure: true };
    }
    const row = wordsOf(name);
    const query = compileQuery(name, DEFAULT_SYNONYMS);
    if (query === null) return null;
    const shared = new Map<number, number>();
    for (const word of row.all) {
      const holders = holding.get(word) ?? [];
      for (const i of holders) {
        shared.set(i, (shared.get(i) ?? 0) + Math.log(1 + known.length / holders.length));
      }
    }
    const scored = [...shared]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, SCORED_MAX)
      .flatMap(([i]) => {
        const one = known[i]!;
        const lacks = one.telling.filter((word) => !row.all.has(word)).length;
        const adds = row.telling.filter((word) => !one.all.has(word)).length;
        // Each names a number the other does not: two products.
        if (lacks > 0 && adds > 0) return [];
        const words = Math.max(
          scoreDocument(query, documentOf(one.name)),
          one.query === null ? 0 : scoreDocument(one.query, documentOf(name)),
        );
        if (words < MIN_SCORE || differ(one.all, name, row.all, one.name)) return [];
        return [
          {
            id: one.id,
            sure: words >= SURE_MATCH && lacks + adds === 0,
            score: words - (lacks + adds) * 0.1,
          },
        ];
      })
      .sort((a, b) => Number(b.sure) - Number(a.sure) || b.score - a.score);
    const [best, next] = scored;
    if (best === undefined) return null;
    const tied = next !== undefined && next.sure === best.sure && best.score - next.score < TIE;
    return { id: best.id, sure: best.sure && !tied };
  };
}

const TIMES: Readonly<Record<string, number>> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
};
const MONEY =
  /^(?:rp\.?|idr)?\s*(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?\s*(?:[.,]?-+)?\s*(?:\/\s*\p{L}+)?$/iu;

/**
 * The rupiah a cell of a price column says: "Rp 1.250.000,-", "450rb", "185000", "12500.5"; null when
 * it says none. `inThousands`: the column leaves the last three zeros out.
 */
export function rupiahIn(cell: string, inThousands = false): number | null {
  const said = MONEY.exec(cell.normalize('NFKC').trim());
  if (said === null) return null;
  const digits = said[1]!;
  const marks = new Set(digits.replace(/\d/g, ''));
  // Marks between groups of three are thousands; a last one before other digits is the decimals.
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','));
  const grouped = /^\d{1,3}(?:[.,]\d{3})+$/.test(digits) && marks.size === 1 && !/^0/.test(digits);
  const plain =
    last < 0 || grouped
      ? digits.replace(/[.,]/g, '')
      : `${digits.slice(0, last).replace(/[.,]/g, '')}.${digits.slice(last + 1)}`;
  const unit = said[2]?.toLowerCase();
  const value = Math.round(
    Number(plain) * (unit === undefined ? (inThousands ? 1_000 : 1) : TIMES[unit]!),
  );
  return Number.isSafeInteger(value) && value > 0 && value <= 10_000_000_000 ? value : null;
}
