import { describe, expect, it, vi } from 'vitest';

import { staffChatCardsOf } from '../src/screen-kit/staff-chat.js';
import type { SearchHit, SearchSource } from '../src/screen-kit/everywhere.js';

const hit = (kind: string, id: string): SearchHit => ({ kind, id, at: 1, title: id, detail: null });
const source = (key: string): SearchSource => ({
  key,
  title: key,
  find: () => Promise.resolve([]),
});

describe("the chat's cards, from the places a person has here", () => {
  const open = vi.fn();
  const cards = staffChatCardsOf(
    [
      {
        kind: 'repair.ticket',
        sources: [source('tickets')],
        lookup: (id) => Promise.resolve(hit('repair.ticket', id)),
      },
      {
        kind: 'sales.sale',
        sources: [source('sales')],
        // Another store's sale: the place's own read refuses it.
        lookup: () => Promise.reject(new Error('ENTITY_NOT_FOUND')),
      },
    ],
    open,
  );

  it('finds in every place given, in their order', () => {
    expect(cards.sources.map((one) => one.key)).toEqual(['tickets', 'sales']);
  });

  it('reads a card by its own place, and reads nothing where that read is refused', async () => {
    expect(await cards.lookup({ kind: 'repair.ticket', id: 't' })).toMatchObject({ id: 't' });
    expect(await cards.lookup({ kind: 'sales.sale', id: 's' })).toBeNull();
  });

  it('reads and opens nothing of a kind whose place the person does not have', async () => {
    expect(await cards.lookup({ kind: 'purchasing.bill', id: 'b' })).toBeNull();
    expect(cards.opener?.kinds).toEqual(['repair.ticket', 'sales.sale']);
  });
});
