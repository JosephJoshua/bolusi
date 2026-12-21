import { describe, expect, it } from 'vitest';

import { demoChatState } from './demo.js';
import { packChatState, unpackChatState } from './pack.js';

describe("a person's chats passed between the core and its window", () => {
  it('come back as they were', () => {
    const state = demoChatState(Date.UTC(2026, 11, 16, 3));
    const back = unpackChatState(JSON.parse(JSON.stringify(packChatState(state))));
    expect(back).toEqual(state);
  });

  it('keep the outbox and the names when the conversations are left out', () => {
    const state = demoChatState(Date.UTC(2026, 11, 16, 3));
    const back = unpackChatState({ ...packChatState(state), conversations: [] });
    expect(back.outbox).toEqual(state.outbox);
    expect(back.people).toEqual(state.people);
    expect(back.conversations.size).toBe(0);
    expect(back.messages.size).toBe(0);
  });
});
