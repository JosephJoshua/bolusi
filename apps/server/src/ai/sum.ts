// Arithmetic for Tanya AI: a model asks for a sum and the server works it out, so no figure in an
// answer was added up by a model. Numbers, + - * /, brackets, and round(x) or round(x, decimals).

const TOKEN = /\s*(round\b|\d+(?:\.\d+)?|[-+*/(),])/y;

/** The value of an expression like `(2790000 - 6190000) / 6190000 * 100`; throws saying what is wrong. */
export function workOut(expression: string): number {
  const tokens: string[] = [];
  const text = expression.trim();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const found = TOKEN.exec(text);
    if (found === null) throw new Error(`cannot read "${text.slice(at, at + 20)}"`);
    tokens.push(found[1]!);
  }
  let at = 0;
  const take = (token: string): boolean => {
    if (tokens[at] !== token) return false;
    at += 1;
    return true;
  };
  const need = (token: string): void => {
    if (!take(token)) throw new Error(`"${token}" is missing`);
  };
  const value = (): number => {
    if (take('-')) return -value();
    if (take('(')) {
      const inner = sum();
      need(')');
      return inner;
    }
    if (take('round')) {
      need('(');
      const inner = sum();
      const decimals = take(',') ? sum() : 0;
      need(')');
      const scale = 10 ** decimals;
      return Math.round(inner * scale) / scale;
    }
    const token = tokens[at];
    if (token === undefined || !/^\d/.test(token)) throw new Error('a number is missing');
    at += 1;
    return Number(token);
  };
  const product = (): number => {
    let total = value();
    for (;;) {
      if (take('*')) total *= value();
      else if (take('/')) {
        const by = value();
        if (by === 0) throw new Error('divided by zero');
        total /= by;
      } else return total;
    }
  };
  const sum = (): number => {
    let total = product();
    for (;;) {
      if (take('+')) total += product();
      else if (take('-')) total -= product();
      else return total;
    }
  };
  const result = sum();
  if (at < tokens.length) throw new Error(`"${tokens[at]!}" does not belong there`);
  if (!Number.isFinite(result)) throw new Error('the result is not a number');
  return Number(result.toPrecision(15));
}
