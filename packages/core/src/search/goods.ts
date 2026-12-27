// Whether two written names are the same goods, for everything read off paper, a price list or a
// buyer's message (docs/ai.md). The words are compared the way the search boxes do, both ways round;
// the numbers and grades in a name ("A14", "128GB", "Pro", "OEM") must agree, since "LCD A14" is
// never "LCD A15" however alike they look. Search itself stays lenient: this decides what may be
// filled in for a person, and what they must look at.
import { compileQuery, foldWord, MIN_SCORE, scoreDocument } from './fuzzy.js';
import { DEFAULT_SYNONYMS } from './synonyms.js';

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

/** A search score this good says the words agree. */
const SURE_MATCH = 0.75;
/** The goods scored for one row, those sharing its rarest words first. */
const SCORED_MAX = 12;
/** A list this short is scored whole when a row shares no word with it as written. */
const SCORED_WHOLE_MAX = 500;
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
/** Each colour by the words for it: two that differ are two goods, one unsaid says nothing. */
const COLOURS: ReadonlyMap<string, string> = new Map(
  'hitam black|putih white|biru blue|merah red|hijau green|kuning yellow|ungu purple|pink|abu gray grey|silver|emas gold'
    .split('|')
    .flatMap((words) => words.split(' ').map((word, _, all) => [word, all[0]!] as const)),
);
/** Words that say nothing of which product it is: the unit it is priced by. */
const ASIDE: ReadonlySet<string> = new Set('pcs pc buah unit hp'.split(' '));
/** Shorthand for the grades a supplier writes. */
const GRADES: ReadonlyMap<string, string> = new Map([
  ['original', 'ori'],
  ['orisinil', 'ori'],
  ['orisinal', 'ori'],
  ['inc', 'incell'],
  ['incel', 'incell'],
  ['incl', 'incell'],
]);

interface Words {
  /** The name in the words both sides are compared by. */
  readonly text: string;
  readonly all: ReadonlySet<string>;
  /** Those that tell one model or grade from another. */
  readonly telling: readonly string[];
  readonly makers: ReadonlySet<string>;
  readonly lines: ReadonlySet<string>;
  readonly colours: ReadonlySet<string>;
}

/** A phone's name in lower case with its shorthand written out: "ip11", "rn13", "11promax" and "xsmax". */
export function spellOutPhone(text: string): string {
  return text
    .replace(/\bip(?=\s?(?:\d|x[rs]?\b))/g, 'iphone ')
    .replace(/\brn(?=\s?\d)/g, 'redmi note ')
    .replace(/(\d)(pro|plus|max|ultra|lite|mini|fe|neo|prime)/g, '$1 $2')
    .replace(/\bx([rs])?max\b/g, 'x$1 max')
    .replace(/\b(?:promax|pm)\b/g, 'pro max');
}

/** A name's words, "iphone11" and "11promax" taken apart and "A 14" put together. */
function wordsOf(name: string): Words {
  const plain = spellOutPhone(
    name
      .normalize('NFKC')
      .toLowerCase()
      // One of a thing says nothing; a pack of ten is another thing to buy.
      .replace(/\b1\s*(?:pcs|pc|buah|unit|set|lembar)\b/g, ' '),
  )
    .replace(/(\p{L}{4,})(\d)/gu, '$1 $2')
    .replace(/(\d)\s+(gb|tb|mah|w|mm|inch)\b/g, '$1$2')
    .split(/[^\p{L}\d+]+/u)
    .map((word) => word.replace(/\++$/, (plus) => (plus === '' ? '' : ' plus')).split(' '))
    .flat()
    .filter((word) => word !== '')
    .map((word) => GRADES.get(word) ?? word);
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
    colours: new Set(joined.flatMap((word) => COLOURS.get(word) ?? [])),
  };
}

const documentOf = (text: string) => ({ id: '', text: [text], rank: 0 });

/** Whether a text holds a word, a typo or another word for it included. */
const holds = (text: string, word: string): boolean => {
  const query = compileQuery(word, DEFAULT_SYNONYMS);
  return query !== null && scoreDocument(query, documentOf(text)) >= SURE_MATCH;
};

/** Phrases of this name the other writes as one word: "tempered glass" for "tg", folded and joined. */
const shortened = (of: Words, other: Words): string => {
  const compact = [...of.all].map(foldWord).join('');
  return [...other.all]
    .flatMap((word) => DEFAULT_SYNONYMS.alternatives(foldWord(word)).phrases)
    .filter((phrase) => compact.includes(phrase))
    .join(' ');
};

/** Whether `of` names a thing, a part or a condition, that the other name does not. */
function addsThing(of: Words, other: Words): boolean {
  const written = shortened(of, other);
  return [...of.all].some(
    (word) =>
      !other.all.has(word) &&
      !/\d/.test(word) &&
      !VARIANTS.has(word) &&
      !MAKERS.has(word) &&
      !ASIDE.has(word) &&
      !COLOURS.has(word) &&
      !written.includes(foldWord(word)) &&
      !holds(other.text, word),
  );
}

/** Whether two sets each hold something, and nothing in common. */
const apart = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean =>
  one.size > 0 && other.size > 0 && ![...one].some((each) => other.has(each));

/** How one of our goods stands to a row by its words. */
export type GoodsAlike =
  /** Everything one says the other says too. */
  | 'sure'
  /** The same, but the row names no maker and the goods do: sure only where no other fits so. */
  | 'makerUnsaid'
  /** One of them says something the other does not. */
  | 'maybe';

interface Alike {
  readonly like: GoodsAlike | 'no';
  /** The row says something the goods do not: a model, a grade, a kind, another colour. */
  readonly rowMore: boolean;
}

const OTHER: Alike = { like: 'no', rowMore: true };

function alike(ours: Words, row: Words): Alike {
  if (apart(ours.makers, row.makers) || apart(ours.lines, row.lines)) return OTHER;
  const lacks = ours.telling.some((word) => !row.all.has(word));
  const adds = row.telling.some((word) => !ours.all.has(word));
  const oursAdds = addsThing(ours, row);
  const rowAdds = addsThing(row, ours);
  // Each names something the other does not: two models, or two kinds of goods.
  if ((lacks && adds) || (oursAdds && rowAdds)) return OTHER;
  const colours = apart(ours.colours, row.colours);
  const rowMore = adds || rowAdds || colours;
  if (lacks || oursAdds || rowMore) return { like: 'maybe', rowMore };
  const sameMaker = [...ours.makers].every((maker) => row.makers.has(maker));
  if (sameMaker && ours.lines.size === row.lines.size) return { like: 'sure', rowMore };
  return { like: row.makers.size === 0 ? 'makerUnsaid' : 'maybe', rowMore };
}

export interface GoodsCandidate {
  readonly id: string;
  readonly like: GoodsAlike;
  readonly rowMore: boolean;
  readonly score: number;
}

/**
 * The goods a written name may be, the likeliest first. Goods whose numbers, grades, maker or kind
 * contradict it are never among them.
 */
export function goodsRanker(
  goods: readonly Pick<OwnGoods, 'id' | 'name'>[],
): (name: string) => readonly GoodsCandidate[] {
  const known = goods.map((one) => {
    const words = wordsOf(one.name);
    return { ...words, id: one.id, query: compileQuery(words.text, DEFAULT_SYNONYMS) };
  });
  const holding = new Map<string, number[]>();
  known.forEach((one, i) => {
    for (const word of one.all) holding.set(word, [...(holding.get(word) ?? []), i]);
  });

  return (name) => {
    const row = wordsOf(name);
    const query = compileQuery(row.text, DEFAULT_SYNONYMS);
    if (query === null) return [];
    const shared = new Map<number, number>();
    for (const word of row.all) {
      const holders = holding.get(word) ?? [];
      for (const i of holders) {
        shared.set(i, (shared.get(i) ?? 0) + Math.log(1 + known.length / holders.length));
      }
    }
    const looked =
      shared.size === 0 && known.length <= SCORED_WHOLE_MAX
        ? known.keys()
        : [...shared]
            .sort((a, b) => b[1] - a[1] || a[0] - b[0])
            .slice(0, SCORED_MAX)
            .map(([i]) => i);
    const found: GoodsCandidate[] = [];
    for (const i of looked) {
      const one = known[i]!;
      const words = Math.max(
        scoreDocument(query, documentOf(one.text)),
        one.query === null ? 0 : scoreDocument(one.query, documentOf(row.text)),
      );
      if (words < MIN_SCORE) continue;
      const { like, rowMore } = alike(one, row);
      if (like === 'no') continue;
      const missing =
        one.telling.filter((word) => !row.all.has(word)).length +
        row.telling.filter((word) => !one.all.has(word)).length;
      found.push({
        id: one.id,
        like: words >= SURE_MATCH ? like : 'maybe',
        rowMore,
        score: words - missing * 0.1,
      });
    }
    const rank = (like: GoodsAlike): number =>
      like === 'sure' ? 0 : like === 'makerUnsaid' ? 1 : 2;
    return found.sort((a, b) => rank(a.like) - rank(b.like) || b.score - a.score);
  };
}

/** Whether the first of the ranked goods is no better than the next. */
const tied = ([best, next]: readonly GoodsCandidate[]): boolean =>
  best !== undefined &&
  next !== undefined &&
  next.like === best.like &&
  best.score - next.score < TIE;

/**
 * The likeliest of ranked goods, and whether it is plainly that one: a name that leaves the maker
 * out ("lcd a14") is sure only when no other goods fit it so.
 */
export function likeliestGoods(ranked: readonly GoodsCandidate[]): GoodsMatch | null {
  const best = ranked[0];
  if (best === undefined) return null;
  const sure =
    best.like === 'sure'
      ? !tied(ranked)
      : best.like === 'makerUnsaid' && ranked[1]?.like !== 'makerUnsaid';
  return { id: best.id, sure };
}

/** Finds what a row of a price list is among the goods; null when it is none of them. */
export function goodsMatcher(goods: readonly OwnGoods[]): (name: string) => GoodsMatch | null {
  const ranked = goodsRanker(goods);
  const byCode = new Map<string, string>();
  for (const one of goods) {
    for (const code of one.codes) if (code.length >= 5) byCode.set(code.toLowerCase(), one.id);
  }
  return (name) => {
    for (const word of name.toLowerCase().split(/\s+/)) {
      const coded = byCode.get(word);
      if (coded !== undefined) return { id: coded, sure: true };
    }
    const found = ranked(name);
    const best = found[0];
    if (best === undefined) return null;
    return { id: best.id, sure: best.like === 'sure' && !tied(found) };
  };
}

/** Whether a name says other goods than these, though the two look alike ("LCD A14", "LCD A15"). */
export function namesOtherGoods(name: string, goods: string): boolean {
  const row = wordsOf(name);
  const ours = wordsOf(goods);
  const query = compileQuery(row.text, DEFAULT_SYNONYMS);
  return (
    query !== null &&
    scoreDocument(query, documentOf(ours.text)) >= MIN_SCORE &&
    alike(ours, row).like === 'no'
  );
}
