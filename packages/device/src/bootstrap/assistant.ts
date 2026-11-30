// Composes "Tanya AI" (docs/ai.md): a question asked on the server as the signed-in person, whose
// answer comes back with the figures it was worded from. Online only. NODE-SAFE.
import { assistantAnswer, type AssistantOutcome } from '../models/assistant/model.js';

import type { AssistantPort } from './ai-transport.js';
import type { AppSessionController } from './session.js';

export interface AssistantControls {
  /** Never rejects: a failure is an outcome the screen explains. */
  readonly ask: (question: string) => Promise<AssistantOutcome>;
}

export function createAssistantControls(deps: {
  readonly port: AssistantPort;
  readonly session: Pick<AppSessionController, 'staffContext'>;
}): AssistantControls {
  return {
    ask: async (question) => {
      const current = deps.session.staffContext();
      // Unreachable from the screen (it is behind a session), so never sent anonymously.
      if (current === null) return { kind: 'denied' };
      const outcome = await deps.port({ actingUserId: current.actingUserId, question });
      return outcome.kind === 'answered'
        ? { kind: 'answered', answer: assistantAnswer(outcome.res) }
        : outcome;
    },
  };
}
