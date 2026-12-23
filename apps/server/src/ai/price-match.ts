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

/** Words that make another product of the same name; "X" and "XR" are models as "11" is. */
const VARIANTS: ReadonlySet<string> = new Set(
  'pro max plus ultra lite mini note air se fe neo prime play core duos x xr xs oem ori copy kw incell oled amoled tft ips super'.split(
    ' ',
  ),
);
/** Each maker by the words for it. */
const MAKERS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    samsung: 'samsung galaxy',
    apple: 'apple iphone',
    xiaomi: 'xiaomi redmi poco',
    oppo: 'oppo',
    vivo: 'vivo',
    realme: 'realme',
    infinix: 'infinix',
    tecno: 'tecno',
    itel: 'itel',
    huawei: 'huawei',
    honor: 'honor',
    nokia: 'nokia',
    asus: 'asus',
  }).flatMap(([maker, words]) => words.split(' ').map((word) => [word, maker])),
);
/** Lines of one maker that number their phones each their own way. */
const LINES: ReadonlySet<string> = new Set(['redmi', 'poco']);
/** Words that say nothing of which product it is: the unit it is priced by, its colour. */
const ASIDE: ReadonlySet<string> = new Set(
  'pcs pc buah unit hp hitam putih biru merah hijau kuning ungu pink abu silver gold black white blue red green purple gray grey'.split(
    ' ',
  ),
);

interface Words {
  /** The name in the words both sides are compared by. */
  readonly text: string;
  readonly all: ReadonlySet<string>;
  /** Those that tell one model or grade from another. */
  readonly telling: readonly string[];
  readonly makers: ReadonlySet<string>;
  readonly lines: ReadonlySet<string>;
}

/** A name's words, "iphone11" and "11promax" taken apart and "A 14" put together. */
function wordsOf(name: string): Words {
  const plain = name
    .normalize('NFKC')
    .toLowerCase()
    // One of a thing says nothing; a pack of ten is another thing to buy.
    .replace(/\b1\s*(?:pcs|pc|buah|unit|set|lembar)\b/g, ' ')
    .replace(/\bip(?=\s?(?:\d|x[rs]?\b))/g, 'iphone ')
    .replace(/(\p{L}{4,})(\d)/gu, '$1 $2')
    .replace(/(\d)(pro|plus|max|ultra|lite|mini|fe|neo|prime)/g, '$1 $2')
    .replace(/\bx([rs])?max\b/g, 'x$1 max')
    .replace(/\b(?:promax|pm)\b/g, 'pro max')
    .replace(/\b(?:original|orisinil|orisinal)\b/g, 'ori')
    .replace(/(\d)\s+(gb|tb|mah|w|mm|inch)\b/g, '$1$2')
    .split(/[^\p{L}\d+]+/u)
    .map((word) => word.replace(/\++$/, (plus) => (plus === '' ? '' : ' plus')).split(' '))
    .flat()
    .filter((word) => word !== '');
  // "A 14" is "A14" and "A15 S" is "A15S": a lone letter belongs to the number beside it.
  const joined: string[] = [];
  for (const word of plain) {
    const before = joined.at(-1);
    if (
      before !== undefined &&
      ((/^\p{L}$/u.test(before) && before !== 'x' && /^\d/.test(word)) ||
        (/\d$/.test(before) && /^\p{L}$/u.test(word) && word !== 'x'))
    ) {
      joined[joined.length - 1] = before + word;
    } else joined.push(word);
  }
  return {
    text: joined.join(' '),
    all: new Set(joined),
    telling: joined.filter((word) => /\d/.test(word) || VARIANTS.has(word)),
    makers: new Set(joined.flatMap((word) => MAKERS.get(word) ?? [])),
    lines: new Set(joined.filter((word) => LINES.has(word))),
  };
}

const documentOf = (text: string) => ({ id: '', text: [text], rank: 0 });

/** Whether a text holds a word, a typo or another word for it included. */
const holds = (text: string, word: string): boolean => {
  const query = compileQuery(word, DEFAULT_SYNONYMS);
  return query !== null && scoreDocument(query, documentOf(text)) >= SURE_MATCH;
};

/** Whether `of` names a thing, a part or a condition, that the other name does not. */
const addsThing = (of: Words, other: Words): boolean =>
  [...of.all].some(
    (word) =>
      !other.all.has(word) &&
      !/\d/.test(word) &&
      !VARIANTS.has(word) &&
      !MAKERS.has(word) &&
      !ASIDE.has(word) &&
      !holds(other.text, word),
  );

/** Whether two sets each hold something, and nothing in common. */
const apart = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean =>
  one.size > 0 && other.size > 0 && ![...one].some((each) => other.has(each));

/** How one of our goods stands to a row by its words: another product, plainly the same, or between. */
function alike(ours: Words, row: Words): 'no' | 'maybe' | 'sure' {
  if (apart(ours.makers, row.makers) || apart(ours.lines, row.lines)) return 'no';
  const lacks = ours.telling.some((word) => !row.all.has(word));
  const adds = row.telling.some((word) => !ours.all.has(word));
  const oursAdds = addsThing(ours, row);
  const rowAdds = addsThing(row, ours);
  // Each names something the other does not: two models, or two kinds of goods.
  if ((lacks && adds) || (oursAdds && rowAdds)) return 'no';
  const sameMaker = [...ours.makers].every((maker) => row.makers.has(maker));
  const sameLine = ours.lines.size === row.lines.size;
  return lacks || adds || oursAdds || rowAdds || !sameMaker || !sameLine ? 'maybe' : 'sure';
}

/** Finds what a row of a price list is among the goods; null when it is none of them. */
export function goodsMatcher(goods: readonly OwnGoods[]): (name: string) => GoodsMatch | null {
  const known = goods.map((one) => {
    const words = wordsOf(one.name);
    return { ...one, ...words, query: compileQuery(words.text, DEFAULT_SYNONYMS) };
  });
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
    const query = compileQuery(row.text, DEFAULT_SYNONYMS);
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
        const like = alike(one, row);
        if (like === 'no') return [];
        const missing =
          one.telling.filter((word) => !row.all.has(word)).length +
          row.telling.filter((word) => !one.all.has(word)).length;
        const words = Math.max(
          scoreDocument(query, documentOf(one.text)),
          one.query === null ? 0 : scoreDocument(one.query, documentOf(row.text)),
        );
        if (words < MIN_SCORE) return [];
        return [
          {
            id: one.id,
            sure: words >= SURE_MATCH && like === 'sure',
            score: words - missing * 0.1,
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
  /^@?\s*(?:rp\.?|idr)?\s*(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?\s*(?:[.,]?-+)?\s*(?:\/\s*\p{L}+|nett?)?\s*[*;]*$/iu;

/**
 * The rupiah a cell of a price column says: "Rp 1.250.000,-", "450rb", "185000", "12500.5"; null when
 * it says none. `inThousands`: the column leaves the last three zeros out.
 */
export function rupiahIn(cell: string, inThousands = false): number | null {
  const said = MONEY.exec(cell.normalize('NFKC').trim());
  if (said === null) return null;
  const digits = said[1]!.replaceAll(' ', '');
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
