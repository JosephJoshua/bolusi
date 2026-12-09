// The PC's secret store refuses any name it does not list, so a secret the core starts keeping must be
// listed there too, or the PC cannot open its data at all.
import { CORE_SECRET_NAMES } from '@bolusi/device/ports/secret-keystores';
import { describe, expect, it } from 'vitest';

import { SECRET_NAMES } from '../src/main/secret-store.js';

describe('the PC secret store', () => {
  it('allows every secret the core keeps', () => {
    expect([...SECRET_NAMES].sort()).toEqual([...CORE_SECRET_NAMES].sort());
  });
});
