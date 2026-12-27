// Several messages ticked at once (product-scope.md, "Internal chat"): what can be done with them
// together. Each step is judged message by message by the one machine (`lineActions`), so a step
// some of them do not allow says how many it leaves out.
import { t } from '@bolusi/i18n';

import { lineActions } from './rules.js';
import type { ChatState } from './state.js';
import type { ChatLine } from './view.js';
import type { ChatNames } from './words.js';

/** What is done with several messages, in the order the bar shows it. */
export const CHAT_SELECTION_STEPS = ['forward', 'copy', 'star', 'unstar', 'delete'] as const;
export type ChatSelectionStep = (typeof CHAT_SELECTION_STEPS)[number];

export interface ChatSelectionOffer {
  readonly step: ChatSelectionStep;
  /** The messages it is done to, oldest first. */
  readonly ids: readonly string[];
  /** How many of the ticked ones it leaves out. */
  readonly skipped: number;
}

/** Whether a message can be ticked. */
export const lineSelects = (line: ChatLine): boolean =>
  lineActions(line, line.sentAt).includes('select');

/** What of a selection still stands: a message deleted meanwhile falls out of it. */
export function selectedLines(
  lines: readonly ChatLine[],
  chosen: ReadonlySet<string>,
): readonly ChatLine[] {
  return lines.filter((line) => chosen.has(line.id) && lineSelects(line));
}

/**
 * What the ticked messages offer together. A step none of them allows is not among them; the star
 * is taken back only once all of them have one, else it is given to those without.
 */
export function selectionOffers(picked: readonly ChatLine[]): readonly ChatSelectionOffer[] {
  return CHAT_SELECTION_STEPS.flatMap((step) => {
    const ids = picked
      .filter((line) => lineActions(line, line.sentAt).includes(step))
      .map((line) => line.id);
    if (ids.length === 0 || (step === 'unstar' && ids.length < picked.length)) return [];
    return {
      step,
      ids,
      // One that has its star already is not left out of being starred.
      skipped: step === 'star' ? 0 : picked.length - ids.length,
    };
  });
}

/**
 * The words of these messages for the clipboard, oldest first, a line each; who wrote each is said
 * where more than one person did.
 */
export function copiedText(
  state: ChatState,
  names: ChatNames,
  picked: readonly ChatLine[],
  ids: readonly string[],
): string {
  const lines = picked.filter((line) => ids.includes(line.id));
  const several = new Set(lines.map((line) => line.authorId)).size > 1;
  return lines
    .map((line) =>
      several
        ? t('auth.chat.preview.other', {
            name: names.person(line.authorId) ?? '…',
            text: line.body,
          })
        : line.body,
    )
    .join('\n');
}
