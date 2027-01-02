import { initI18n } from '@bolusi/i18n';
import { describe, expect, test } from 'vitest';

import { FINAL_ACTIONS, type TicketAction } from '../src/repair/flows.js';
import { isFinalMove, ticketMoveSections, type TicketMove } from '../src/repair/ticket-moves.js';

initI18n({ locale: 'id' });

const moves = (...keys: TicketMove[]) => keys.map((key) => ({ key }));
const listed = (...keys: TicketMove[]) =>
  ticketMoveSections(moves(...keys)).map(({ group, items }) => [group, items.map((i) => i.key)]);

describe('what "Lainnya" lists on a servisan', () => {
  test('the order is the same however the moves are offered', () => {
    const inOrder = [
      ['work', ['waitForParts', 'sendOut', 'markUnrepairable']],
      ['customer', ['message', 'logCall']],
      ['record', ['addNote', 'shopDamage', 'history']],
      ['final', ['cancel', 'markLost']],
    ];
    const keys = inOrder.flatMap(([, items]) => items as TicketMove[]);
    expect(listed(...keys)).toEqual(inOrder);
    expect(listed(...[...keys].reverse())).toEqual(inOrder);
  });

  test('a group with nothing to offer shows no heading, and the final ones never have one', () => {
    const sections = ticketMoveSections(moves('cancel', 'addNote'));
    expect(sections.map(({ group }) => group)).toEqual(['record', 'final']);
    expect(sections.at(-1)?.label).toBeNull();
    expect(sections[0]?.label).not.toBeNull();
  });

  test('every move that ends a servisan stands in the last group, and only those', () => {
    const finals = [...FINAL_ACTIONS] as TicketAction[];
    expect(finals.every(isFinalMove)).toBe(true);
    expect(listed(...finals).map(([group]) => group)).toEqual(['final']);
    expect(isFinalMove('markUnrepairable')).toBe(false);
  });
});
