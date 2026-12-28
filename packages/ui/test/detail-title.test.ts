import { describe, expect, it } from 'vitest';

import { detailTitleStep, rootTitleBreaksWord } from '../src/shell/AppShell.js';

describe('a detail title steps down to stay on one line', () => {
  const room = 280;
  it('keeps heading size while the name fits', () => {
    expect(detailTitleStep('Backdoor Redmi Note 8', room, 1)).toBe(0);
  });
  it('takes the first smaller size that holds it on one line', () => {
    expect(detailTitleStep('Softcase Apple iPhone 13 Biru', room, 1)).toBe(1);
    expect(detailTitleStep('Softcase Apple iPhone 13 Hitam', room, 1)).toBe(2);
  });
  it('keeps the middle size for a name that needs two lines anyway', () => {
    expect(detailTitleStep('Baterai Samsung Galaxy A10s/A20s Original', room, 1)).toBe(1);
  });
});

describe('a list root title steps down rather than break inside a word', () => {
  const phone = 360;
  it('keeps title size at the normal font', () => {
    expect(rootTitleBreaksWord('Beranda', phone, 1)).toBe(false);
    expect(rootTitleBreaksWord('Perlu dicek', phone, 1.3)).toBe(false);
  });
  it('steps down at the largest font, where "Beranda" split as "Berand / a"', () => {
    expect(rootTitleBreaksWord('Beranda', phone, 2)).toBe(true);
  });
});
