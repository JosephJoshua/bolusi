import { describe, expect, it } from 'vitest';

import { formatPhone, keepCodeWhole, joinFactsWhole, keepNumbersWhole } from '../src/index.js';

describe('formatPhone', () => {
  it('groups Indonesian mobile numbers in fours', () => {
    expect(formatPhone('081344556677')).toBe('0813-4455-6677');
    expect(formatPhone('08123456789')).toBe('0812-3456-789');
    expect(formatPhone('0812-3456-7890')).toBe('0812-3456-7890');
  });

  it('reads +62 and 62 as a leading 0', () => {
    expect(formatPhone('+62 813 4455 6677')).toBe('0813-4455-6677');
    expect(formatPhone('6281344556677')).toBe('0813-4455-6677');
  });

  it('shows anything else exactly as typed', () => {
    expect(formatPhone('(0951) 321456')).toBe('(0951) 321456');
    expect(formatPhone('0951321456')).toBe('0951321456');
    expect(formatPhone('+61 412 345 678')).toBe('+61 412 345 678');
    expect(formatPhone('0812')).toBe('0812');
    expect(formatPhone('')).toBe('');
  });
});

describe('keepNumbersWhole', () => {
  it('joins the digit groups of a number so it never wraps inside', () => {
    expect(keepNumbersWhole('0812-3456-7890')).toBe('0812-\u20603456-\u20607890');
    expect(keepNumbersWhole('0813 1111 2222')).toBe('0813\u00A01111\u00A02222');
  });

  it('keeps a servisan code whole but lets the words before it wrap', () => {
    expect(keepNumbersWhole('Harga diubah · Servisan K7Q-0039')).toBe(
      'Harga diubah · Servisan K7Q-\u20600039',
    );
    expect(keepNumbersWhole('Diterima dari PO-W4M-0002')).toBe(
      'Diterima dari PO-\u2060W4M-\u20600002',
    );
    expect(keepNumbersWhole('Wi-Fi rusak')).toBe('Wi-Fi rusak');
    expect(keepNumbersWhole('COD-ABC')).toBe('COD-ABC');
  });

  it('still lets the words around and between numbers wrap', () => {
    expect(keepNumbersWhole('0812-3456-7890 / 0813 1111 (istri)')).toBe(
      '0812-\u20603456-\u20607890 / 0813\u00A01111 (istri)',
    );
    expect(keepNumbersWhole('Kantor - 0951')).toBe('Kantor - 0951');
  });

  it('keeps a date and its time whole but lets the time move to the next line', () => {
    expect(keepNumbersWhole('20/07/2026 13.00')).toBe('20/\u206007/\u20602026 13.00');
    expect(keepNumbersWhole('20/07/2026 13.00 · 0813 1111')).toBe(
      '20/\u206007/\u20602026 13.00 · 0813\u00A01111',
    );
    // Only a whole date lets its time go: a typed reference keeps its numbers together.
    expect(keepNumbersWhole('INV/2026 0012')).toBe('INV/2026\u00A00012');
    expect(keepNumbersWhole('0812/3456 7890')).toBe('0812/\u20603456\u00A07890');
  });
});

describe('keepCodeWhole', () => {
  it('makes every hyphen in a code non-breaking', () => {
    expect(keepCodeWhole('PO-W4M-0002')).toBe('PO-\u2060W4M-\u20600002');
    // A slash is a break opportunity too; a word joiner after it holds the code together.
    expect(keepCodeWhole('INV/TSJ/2026')).toBe('INV/\u2060TSJ/\u20602026');
  });

  it('leaves a code that is already whole as it is', () => {
    const once = keepCodeWhole('SJ-0912');
    expect(keepCodeWhole(once)).toBe(once);
    expect(keepCodeWhole(keepCodeWhole('INV/2026'))).toBe('INV/\u20602026');
    expect(keepCodeWhole(keepNumbersWhole('Nota SJ-0912'))).toBe('Nota SJ-\u20600912');
  });
});

describe('joinFactsWhole', () => {
  it('wraps only between facts, the separator holding to the fact before it', () => {
    expect(joinFactsWhole(['Xiaomi Redmi Note 12', '', 'Yosua Wonda'])).toBe(
      'Xiaomi\u00A0Redmi\u00A0Note\u00A012\u00A0· Yosua\u00A0Wonda',
    );
  });

  it('lets a fact longer than `longest` wrap between its words', () => {
    expect(joinFactsWhole(['03.00', 'Uang kecil di laci belakang', 'Siti Rahayu'], 20)).toBe(
      '03.00\u00A0· Uang kecil di laci belakang\u00A0· Siti\u00A0Rahayu',
    );
  });

  it("lets a date's time move to the next line but keeps a name whole", () => {
    expect(joinFactsWhole(['20/07/2026 13.00', 'Siti Rahayu'])).toBe(
      '20/\u206007/\u20602026 13.00\u00A0· Siti\u00A0Rahayu',
    );
  });
});
