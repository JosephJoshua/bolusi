// The line over a step's button takes the smaller size only where that keeps it on one line.
import { hintStepsDown } from '@bolusi/modules/screen-kit/screens/views';
import { describe, expect, test } from 'vitest';

describe('hintStepsDown', () => {
  const phone = (textScale: number) => ({ width: 360, textScale });
  test('a short line keeps its size at the normal font', () => {
    expect(hintStepsDown('Pilih metode pembayaran dulu.', phone(1), true)).toBe(false);
  });
  test('at a large font it steps down once to stay on one line', () => {
    expect(hintStepsDown('Pilih metode pembayaran dulu.', phone(1.3), true)).toBe(true);
  });
  test('a line that wraps either way keeps the size that reads best', () => {
    expect(
      hintStepsDown('Uang di laci kas tidak cukup. Pilih sumber lain.', phone(1.3), true),
    ).toBe(false);
  });
});
