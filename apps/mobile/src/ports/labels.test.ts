// Labels reach the phone's print dialog as an A4 page, and what the dialog did comes back.
import { PrinterProblem } from '@bolusi/modules/repair/screens';
import { describe, expect, test, vi } from 'vitest';

import { labelSheets } from './labels.js';

describe('labels on the phone', () => {
  test('the sheet opens in the print dialog on A4', async () => {
    const print = vi.fn(() => Promise.resolve('unconfirmed' as const));
    expect(await labelSheets({ print }).print('<html>')).toBe('opened');
    expect(print).toHaveBeenCalledWith({
      html: '<html>',
      paper: { widthMm: 210, heightMm: 297 },
    });
  });

  test('a dialog closed without printing, one that never came up, and any other failure', async () => {
    const closed = labelSheets({ print: () => Promise.resolve('cancelled') });
    expect(await closed.print('')).toBe('cancelled');
    const stuck = labelSheets({ print: () => Promise.reject(new PrinterProblem('stuck')) });
    expect(await stuck.print('')).toBe('stuck');
    const broken = labelSheets({ print: () => Promise.reject(new Error('no printer service')) });
    await expect(broken.print('')).rejects.toThrow('no printer service');
  });
});
