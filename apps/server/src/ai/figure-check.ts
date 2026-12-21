// Whether the figures an answer states are ones the server gave (docs/ai.md, "Answering a
// question"): every rupiah amount, percentage and large number must stand in what was looked up,
// worked out or said by the person, as written or rounded the way the answer writes it.

const UNIT: Readonly<Record<string, number>> = {
  rb: 1_000,
  ribu: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  m: 1_000_000_000,
  miliar: 1_000_000_000,
};
const NUMBER = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?`;
const FIGURE = new RegExp(
  String.raw`(rp\.?\s*)?(?<![\w.,-])(${NUMBER})(?![\w-]*\d)(?:\s*(rb|ribu|jt|juta|m|miliar)\b)?(\s*(?:%|persen\b))?`,
  'gi',
);

interface Figure {
  readonly said: string;
  readonly value: number;
  /** Half of the last digit written: how far the figure it stands for may be. */
  readonly within: number;
}

function valueOf(digits: string): { value: number; decimals: number } {
  const plain = /^\d{1,3}(?:\.\d{3})+/.test(digits)
    ? digits.replace(/\./g, '').replace(',', '.')
    : digits.replace(',', '.');
  return { value: Number(plain), decimals: plain.split('.')[1]?.length ?? 0 };
}

/** The figures of an answer worth checking; a small bare number (a day, a count) is not one. */
function figuresIn(answer: string): Figure[] {
  const text = answer.replace(/\u00a0/g, ' ').replace(/\[\[\w+\]\]/g, ' ');
  return [...text.matchAll(FIGURE)].flatMap((match) => {
    const [said, rp, digits, unit, percent] = match;
    const { value, decimals } = valueOf(digits!);
    const scale = unit === undefined ? 1 : UNIT[unit.toLowerCase()]!;
    // "rb" and "m" after a bare number are too loose to mean money ("5 m kabel").
    if (rp === undefined && percent === undefined && value * scale < 10_000) return [];
    return [{ said: said.trim(), value: value * scale, within: (scale / 10 ** decimals) * 0.5 }];
  });
}

/** Every number in what the model was given: tool results as JSON, and words as people write them. */
function numbersIn(given: readonly string[]): number[] {
  return given.flatMap((text) => [
    ...[...text.matchAll(/\d+(?:\.\d+)?/g)].map((one) => Number(one[0])),
    ...[...text.matchAll(FIGURE)].map(
      (one) => valueOf(one[2]!).value * (one[3] === undefined ? 1 : UNIT[one[3].toLowerCase()]!),
    ),
  ]);
}

/** The figures in `answer` that stand nowhere in what the model was given, as the answer says them. */
export function unknownFigures(answer: string, given: readonly string[]): string[] {
  const known = numbersIn(given);
  return figuresIn(answer)
    .filter((one) => !known.some((value) => Math.abs(value - one.value) <= one.within + 1e-6))
    .map((one) => one.said);
}

/** A word that says one figure is so many percent more or less than another. */
const CHANGE = /\b(?:naik|turun|lebih|bertambah|berkurang|menurun|meningkat)\b/i;

/**
 * Sentences that set two rupiah amounts side by side with a percentage that is not the change
 * between them ("Rp 25.090.000, turun 8,3% dibanding Rp 29.085.000"): each figure was looked up, but
 * the percentage belongs to another period.
 */
export function wrongChanges(answer: string): string[] {
  return answer
    .replace(/\*\*/g, '')
    .split(/(?<=[.;!?])\s+|\n+/)
    .filter((sentence) => {
      const figures = figuresIn(sentence);
      const percents = figures.filter((one) => /(?:%|persen)$/i.test(one.said));
      const amounts = figures.filter((one) => /^rp/i.test(one.said));
      if (!CHANGE.test(sentence) || percents.length !== 1 || amounts.length !== 2) return false;
      const [now, before] = amounts as [Figure, Figure];
      const { value, within } = percents[0]!;
      // Either may be the one it is counted from; amounts written rounded move it a little.
      const slack = within + (now.within / now.value + before.within / before.value) * 100 + 0.05;
      return ![now.value / before.value, before.value / now.value].some(
        (ratio) => Math.abs(Math.abs(ratio - 1) * 100 - value) <= slack,
      );
    })
    .map((sentence) => sentence.trim());
}
