import { PAPER_PRESETS } from '@bolusi/core';
import { describe, expect, it } from 'vitest';

import {
  PC_PAPERS,
  PHONE_PAPERS,
  customPaper,
  deskPapers,
  paperFor,
  paperSettingsFor,
} from '../src/repair/paper.js';

describe('the paper a device prints on', () => {
  it('is the saved one when this kind of device can print it', () => {
    expect(paperFor(PAPER_PRESETS.a5, PHONE_PAPERS)).toBe('a5');
    expect(paperFor(PAPER_PRESETS.continuous_full, PC_PAPERS)).toBe('continuous_full');
  });

  it('falls back to the first size before anything is saved or for a size it cannot print', () => {
    expect(paperFor(null, PHONE_PAPERS)).toBe('a4');
    expect(paperFor(null, PC_PAPERS)).toBe('continuous_half');
    // A phone restored from a PC's settings cannot feed a dot-matrix form.
    expect(paperFor(PAPER_PRESETS.continuous_half, PHONE_PAPERS)).toBe('a4');
    expect(paperFor(PAPER_PRESETS.a4_landscape, PC_PAPERS)).toBe('continuous_half');
  });
});

describe('the papers a PC screen offers', () => {
  const printing = { output: () => Promise.resolve('done' as const) };

  it('are the counter PC’s forms and office papers where it has its own printers', () => {
    const pc = { ...printing, printers: { list: () => Promise.resolve([]) } };
    expect(deskPapers(pc as never)).toBe(PC_PAPERS);
  });

  it('are office paper only in a browser, which prints through its own window', () => {
    expect(deskPapers(printing as never)).toEqual(['a4', 'a5']);
    // A browser holding a PC's dot-matrix choice prints on A4.
    expect(paperFor(PAPER_PRESETS.continuous_half, deskPapers(printing as never))).toBe('a4');
  });
});

describe('a size the store types', () => {
  it('prints at the saved size, on a phone or a PC', () => {
    const typed = customPaper({ widthMm: 216, heightMm: 140, continuous: true })!;
    expect(paperFor(typed, PHONE_PAPERS)).toBe('custom');
    expect(paperSettingsFor(typed, PC_PAPERS)).toEqual({
      preset: 'custom',
      widthMm: 216,
      heightMm: 140,
      continuous: true,
      carbonless: true,
    });
  });

  it('is refused outside what a printer can take', () => {
    expect(customPaper({ widthMm: 40, heightMm: 140, continuous: false })).toBeNull();
    expect(customPaper({ widthMm: 210, heightMm: 900, continuous: false })).toBeNull();
    expect(customPaper({ widthMm: Number.NaN, heightMm: 140, continuous: false })).toBeNull();
  });
});
