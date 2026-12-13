import { describe, expect, it } from 'vitest';

import { detailTitleTooLong, rootTitleBreaksWord } from '../src/shell/AppShell.js';

describe('a detail title steps down only when it would need a third line', () => {
  const phone = 360;
  it('keeps heading size while two lines hold the name', () => {
    expect(detailTitleTooLong('Backdoor Redmi Note 8', phone, 1)).toBe(false);
    expect(detailTitleTooLong('Softcase Apple iPhone 13 Hitam', phone, 1)).toBe(false);
  });
  it('steps down at large text, where the same name would take three lines', () => {
    expect(detailTitleTooLong('Softcase Apple iPhone 13 Hitam', phone, 1.3)).toBe(true);
    expect(detailTitleTooLong('Backdoor Redmi Note 8', phone, 1.3)).toBe(false);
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
