// "Batas biaya AI" in the visual harnesses (PC demo, phone web gallery): one month of spending held
// in memory, read and changed through the same controls the apps use on a server. NODE-SAFE.
import type { AiUsageRes } from '@bolusi/schemas';

import type { AiLimitControls } from '../../bootstrap/ai-limits.js';

import { aiLimitChange, aiLimitsView } from './model.js';

const STORE = '01920000-0000-7000-8000-00000000d001';
const STORE_2 = '01920000-0000-7000-8000-00000000d002';
const person = (n: number) => `01920000-0000-7000-8000-00000000e00${String(n)}`;

/** The demo month; `storesOnly` for a store owner, who sees and sets only their own store. */
export function createDemoAiLimitControls(storesOnly: boolean): AiLimitControls {
  let usage: AiUsageRes = {
    month: '2026-11',
    business: { limitRp: 500_000, spentRp: 412_500 },
    stores: [
      { storeId: STORE, name: 'Toko Sorong Kota', limitRp: 300_000, spentRp: 298_000 },
      { storeId: STORE_2, name: 'Toko Abepura', limitRp: null, spentRp: 114_500 },
    ],
    features: [
      { feature: 'scan', limitRp: null, spentRp: 254_000 },
      { feature: 'scanReread', limitRp: null, spentRp: 31_000 },
      { feature: 'assistant', limitRp: 100_000, spentRp: 100_000 },
      { feature: 'router', limitRp: null, spentRp: 6_500 },
      { feature: 'writing', limitRp: null, spentRp: 12_000 },
      { feature: 'nightlyLook', limitRp: null, spentRp: 9_000 },
      { feature: 'weeklyCheck', limitRp: null, spentRp: 1_500 },
      { feature: 'learning', limitRp: null, spentRp: 1_500 },
    ],
    users: [
      { userId: person(1), name: 'Andi Pratama', limitRp: null, spentRp: 186_000 },
      { userId: person(2), name: 'Yosua Wonda', limitRp: 150_000, spentRp: 121_000 },
      { userId: person(3), name: 'Maria Kogoya', limitRp: 100_000, spentRp: 105_500 },
      { userId: person(4), name: 'Siti Rahayu', limitRp: null, spentRp: 0 },
      { userId: person(5), name: 'Budi Santoso', limitRp: null, spentRp: 0 },
    ],
  };
  const server = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));
  return {
    load: async () => {
      await server();
      return aiLimitsView(
        storesOnly ? { month: usage.month, stores: usage.stores.slice(0, 1) } : usage,
      );
    },
    set: async (target, monthlyRp) => {
      await server();
      const change = aiLimitChange(target, monthlyRp);
      const limitRp = change.scope === 'business' ? (monthlyRp ?? 500_000) : monthlyRp;
      const id = change.scope === 'business' ? '' : change.scopeId;
      usage = {
        ...usage,
        business:
          change.scope === 'business' && usage.business !== undefined
            ? { ...usage.business, limitRp }
            : usage.business,
        stores: usage.stores.map((one) =>
          change.scope === 'store' && one.storeId === id ? { ...one, limitRp } : one,
        ),
        features: usage.features?.map((one) =>
          change.scope === 'feature' && one.feature === id ? { ...one, limitRp } : one,
        ),
        users: usage.users?.map((one) =>
          change.scope === 'user' && one.userId === id ? { ...one, limitRp } : one,
        ),
      };
    },
  };
}
