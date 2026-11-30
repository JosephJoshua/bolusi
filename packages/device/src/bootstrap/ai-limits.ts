// Composes "Batas biaya AI" (docs/ai.md): this month's AI spending and the owner's limits, read and
// set on the server as the signed-in owner. Online only, like "Karyawan". NODE-SAFE.
import { StaffAdminError } from '@bolusi/core';

import {
  aiLimitChange,
  aiLimitsView,
  type AiLimitRow,
  type AiLimitsView,
} from '../models/ai-limits/model.js';

import type { AiLimitsPort } from './ai-transport.js';
import type { AppSessionController } from './session.js';

export interface AiLimitControls {
  /** As the server has it now. REJECTS with a `StaffAdminError`. */
  readonly load: () => Promise<AiLimitsView>;
  /** Set or, with null, remove a row's own limit. REJECTS with a `StaffAdminError`. */
  readonly set: (target: AiLimitRow, monthlyRp: number | null) => Promise<void>;
}

export function createAiLimitControls(deps: {
  readonly port: AiLimitsPort;
  readonly session: Pick<AppSessionController, 'staffContext'>;
}): AiLimitControls {
  const actingUserId = (): string => {
    const current = deps.session.staffContext();
    // Unreachable from the screen (it is behind a session), so never sent anonymously.
    if (current === null) throw new StaffAdminError('denied');
    return current.actingUserId;
  };
  return {
    load: async () => aiLimitsView(await deps.port.usage({ actingUserId: actingUserId() })),
    set: async (target, monthlyRp) => {
      await deps.port.setLimit({
        actingUserId: actingUserId(),
        change: aiLimitChange(target, monthlyRp),
      });
    },
  };
}
