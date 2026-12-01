// Composes "Tanya AI" (docs/ai.md): a question asked on the server as the signed-in person, whose
// answer comes back with the figures it was worded from, and the charts they keep on Beranda,
// counted there each time. Online only: no figure is kept on the device. NODE-SAFE.
import type { ChartSpec } from '@bolusi/schemas';

import { savedCharts, type SavedChart } from '../models/assistant/charts.js';
import { assistantAnswer, type AssistantOutcome } from '../models/assistant/model.js';

import type { AssistantPort, ChartsFailure, ChartsPort } from './ai-transport.js';
import type { AppSessionController } from './session.js';

export type SaveChartOutcome = 'saved' | 'full' | ChartsFailure;
export type RemoveChartOutcome = 'removed' | ChartsFailure;

export type ChartsOutcome =
  | { readonly kind: 'listed'; readonly charts: readonly SavedChart[] }
  | { readonly kind: ChartsFailure };

/** Why Beranda could not show its charts, or null while loading or once listed. */
export function chartsFailure(
  state: ChartsOutcome | { readonly kind: 'loading' },
): ChartsFailure | null {
  return state.kind === 'loading' || state.kind === 'listed' ? null : state.kind;
}

export interface AssistantControls {
  /** Never rejects: a failure is an outcome the screen explains. */
  readonly ask: (question: string) => Promise<AssistantOutcome>;
  /** Beranda's charts, each counted now. Never rejects. */
  readonly charts: () => Promise<ChartsOutcome>;
  /** Keeps a figure as a chart on Beranda. Never rejects. */
  readonly saveChart: (spec: ChartSpec) => Promise<SaveChartOutcome>;
  /** Takes a chart off Beranda. Never rejects. */
  readonly removeChart: (id: string) => Promise<RemoveChartOutcome>;
}

export function createAssistantControls(deps: {
  readonly port: AssistantPort;
  readonly charts: ChartsPort;
  readonly session: Pick<AppSessionController, 'staffContext'>;
}): AssistantControls {
  // Unreachable from the screens (they are behind a session), so never sent anonymously.
  const acting = (): string | null => deps.session.staffContext()?.actingUserId ?? null;
  return {
    ask: async (question) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.port({ actingUserId, question });
      return outcome.kind === 'answered'
        ? { kind: 'answered', answer: assistantAnswer(outcome.res) }
        : outcome;
    },
    charts: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.list({ actingUserId });
      return outcome.kind === 'listed'
        ? { kind: 'listed', charts: savedCharts(outcome.res) }
        : outcome;
    },
    saveChart: async (spec) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.charts.save({ actingUserId, spec });
    },
    removeChart: async (id) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.charts.remove({ actingUserId, id });
    },
  };
}
