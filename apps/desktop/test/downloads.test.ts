import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { freeDownloadPath } from '../src/main/downloads.js';

describe('Unduh Excel saves into Downloads', () => {
  const folder = join('/home', 'kasir', 'Downloads');

  test('a new file keeps its own name', () => {
    expect(freeDownloadPath(folder, 'Barang 2026-12-09 14.05.xlsx', () => false)).toBe(
      join(folder, 'Barang 2026-12-09 14.05.xlsx'),
    );
  });

  test('a name already there gets the first free number, never overwriting', () => {
    const taken = new Set([join(folder, 'Kas.xlsx'), join(folder, 'Kas (2).xlsx')]);
    expect(freeDownloadPath(folder, 'Kas.xlsx', (path) => taken.has(path))).toBe(
      join(folder, 'Kas (3).xlsx'),
    );
  });

  test('a name cannot pick another folder', () => {
    expect(freeDownloadPath(folder, '..\\..\\Windows\\evil.xlsx', () => false)).toBe(
      join(folder, 'evil.xlsx'),
    );
    expect(freeDownloadPath(folder, '', () => false)).toBe(join(folder, 'Bolusi'));
  });
});
