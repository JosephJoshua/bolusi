// `pay:clock_far`: a clock in or out made far from the store's spot, by the place the device signed
// onto the op (owner decision 2026-12-10). A phone indoors may have only a rough fix, so a clock is
// never refused for its place; the owner looks at the photo and the distance in Perlu dicek.
import { PAY_CONFLICT_KEY, PAY_OP, clockFar } from '@bolusi/modules/pay';

import type { InvariantCheck } from './conflict-detection.js';

export const PAY_CLOCK_FAR: InvariantCheck = {
  name: 'pay:clock_far',
  appliesTo: [PAY_OP.clocked],
  conflictKey: PAY_CONFLICT_KEY.clockFar,
  severity: 'significant',
  // The tenant's database holds pay's tables, which the module's check reads by their own types.
  fires: (db, op) => clockFar(db as unknown as Parameters<typeof clockFar>[0], op),
};
