import { describe, expect, it } from 'vitest';

import { demoChatState } from './demo.js';
import { withRetry } from './state.js';

describe('sending a refused message again', () => {
  it('drops the answer when the message it answered is gone', () => {
    const state = demoChatState(Date.UTC(2026, 11, 16, 3));
    const refused = state.outbox.find((item) => item.refused === 'notFound');
    expect(refused?.change.type).toBe('message.send');
    const again = withRetry(state, refused!.change.changeId).outbox.find(
      (item) => item.change.changeId === refused!.change.changeId,
    );
    expect(again?.refused).toBeNull();
    expect(again?.change).toMatchObject({ type: 'message.send', replyTo: null });
  });
});
