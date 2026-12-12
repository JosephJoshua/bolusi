import { describe, expect, it } from 'vitest';

import { detailTitleTooLong } from '../src/shell/AppShell.js';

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
