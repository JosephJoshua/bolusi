// "Batas biaya AI" in the visual harnesses (PC demo, phone web gallery): one month of spending held
// in memory, read and changed through the same controls the apps use on a server. NODE-SAFE.
import type { AiUsageRes } from '@bolusi/schemas';

import type { AiLimitControls } from '../../bootstrap/ai-limits.js';

import { AI_DEFAULT_LIMIT_RP, aiLimitsView } from './model.js';

export function createDemoAiLimitControls(): AiLimitControls {
  let usage: AiUsageRes = {
    month: '2026-11',
    limitRp: 500_000,
    spentRp: 412_500,
    stores: [
      { name: 'Toko Sorong Kota', spentRp: 288_000 },
      { name: null, spentRp: 10_000 },
      { name: 'Toko Abepura', spentRp: 114_500 },
    ],
    features: [
      { feature: 'scan', spentRp: 254_000 },
      { feature: 'scanReread', spentRp: 31_000 },
      { feature: 'assistant', spentRp: 97_000 },
      { feature: 'router', spentRp: 6_500 },
      { feature: 'writing', spentRp: 12_000 },
      { feature: 'nightlyLook', spentRp: 9_000 },
      { feature: 'weeklyCheck', spentRp: 1_500 },
      { feature: 'learning', spentRp: 1_500 },
    ],
    users: [
      { name: 'Andi Pratama', spentRp: 176_000 },
      { name: null, spentRp: 10_000 },
      { name: 'Yosua Wonda', spentRp: 121_000 },
      { name: 'Maria Kogoya', spentRp: 105_500 },
    ],
  };
  const server = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));
  return {
    load: async () => {
      await server();
      return aiLimitsView(usage);
    },
    set: async (monthlyRp) => {
      await server();
      usage = { ...usage, limitRp: monthlyRp ?? AI_DEFAULT_LIMIT_RP };
    },
  };
}
