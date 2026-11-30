import { DEFAULT_SYNONYMS } from '@bolusi/core';
import { describe, expect, it } from 'vitest';

import {
  INLINE_CHOICES,
  matchingOptions,
  picksInStep,
  type PickOption,
} from '../src/screen-kit/pick-options.js';

const suppliers: readonly PickOption[] = [
  { id: 's1', title: 'Toko Sparepart Makmur', detail: '0812 3456 7890' },
  { id: 's2', title: 'CV Sinar Jaya', detail: '0813 1111 2222' },
  { id: 's3', title: 'Global Cell Jayapura', detail: null },
  { id: 's4', title: 'Mitra Ponsel', detail: undefined },
];

describe('a pick on a form', () => {
  it('answers a short list in place and opens the step past a handful', () => {
    expect(picksInStep(0)).toBe(false);
    expect(picksInStep(INLINE_CHOICES)).toBe(false);
    expect(picksInStep(INLINE_CHOICES + 1)).toBe(true);
  });

  it('shows every option in order before anything is typed', () => {
    expect(matchingOptions(suppliers, '', DEFAULT_SYNONYMS)).toEqual(suppliers);
    expect(matchingOptions(suppliers, '   ', DEFAULT_SYNONYMS)).toEqual(suppliers);
  });

  it('finds a record by name despite a typo', () => {
    expect(matchingOptions(suppliers, 'sinar jaya', DEFAULT_SYNONYMS)[0]?.id).toBe('s2');
    expect(matchingOptions(suppliers, 'makmr', DEFAULT_SYNONYMS)[0]?.id).toBe('s1');
  });

  it('finds a record by its phone number', () => {
    expect(matchingOptions(suppliers, '081311112222', DEFAULT_SYNONYMS).map((o) => o.id)).toContain(
      's2',
    );
  });

  it('finds nothing for words no record has', () => {
    expect(matchingOptions(suppliers, 'zzqx', DEFAULT_SYNONYMS)).toEqual([]);
  });
});
