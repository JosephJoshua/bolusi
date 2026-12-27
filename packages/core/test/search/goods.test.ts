// Two written names as the same goods: alike as search sees it, every number and grade agreeing.
import { describe, expect, test } from 'vitest';

import { goodsRanker, likeliestGoods, namesOtherGoods } from '../../src/search/index.js';

const find = (written: string, ...names: string[]) => {
  const best = likeliestGoods(goodsRanker(names.map((name) => ({ id: name, name })))(written));
  return best === null ? null : [best.id, best.sure];
};

describe('a written name among the goods', () => {
  test('another model, grade or make is none of them, however alike the words', () => {
    expect(find('lcd samsung a15', 'LCD Samsung A14')).toBeNull();
    expect(find('baterai redmi 9', 'Baterai Realme 9')).toBeNull();
    expect(find('lcd redmi note 11', 'LCD Redmi Note 10')).toBeNull();
    expect(find('lcd iphone 11 original', 'LCD iPhone 11 Incell')).toBeNull();
    expect(find('lcd vivo y21', 'LCD iPhone 11 Incell', 'LCD Vivo Y12')).toBeNull();
    expect(namesOtherGoods('lcd samsung a15', 'LCD Samsung A14')).toBe(true);
    expect(namesOtherGoods('kd-7781', 'LCD Samsung A14')).toBe(false);
  });

  test('one that says more or less than the goods is only the likeliest', () => {
    expect(find('lcd iphone 11', 'LCD iPhone 11 Pro Max')).toEqual([
      'LCD iPhone 11 Pro Max',
      false,
    ]);
    expect(find('lcd oppo a5s', 'LCD Oppo A5')).not.toEqual(['LCD Oppo A5', true]);
    expect(find('lcd iphone 11 putih', 'LCD iPhone 11 Hitam')).toEqual([
      'LCD iPhone 11 Hitam',
      false,
    ]);
  });

  test('shorthand, spacing, grades and typos are the same goods', () => {
    expect(find('lcd ip 11 inc hitam', 'LCD iPhone 11 Incell Hitam', 'LCD iPhone 11 Ori')).toEqual([
      'LCD iPhone 11 Incell Hitam',
      true,
    ]);
    expect(find('tg a 14', 'Tempered glass Samsung A14')).toEqual([
      'Tempered glass Samsung A14',
      true,
    ]);
    // No maker said, and two makers have an A5.
    expect(find('lcd a5', 'LCD Oppo A5', 'LCD Samsung A5')?.[1]).toBe(false);
  });
});
