import { describe, expect, it } from 'vitest';

import { DEMO_CHAT_GROUP, DEMO_CHAT_ME, demoChatState } from './demo.js';
import { memberSteps } from './rules.js';
import { withChange, type ChatState } from './state.js';
import { conversationsOf } from './view.js';

const CHANGE = '018f0000-0000-7000-8000-0000000a0001';
const start = (): ChatState => demoChatState(Date.UTC(2026, 11, 14, 5));
const group = (state: ChatState) => conversationsOf(state).get(DEMO_CHAT_GROUP)!;
const admin = (state: ChatState, userId: string, on: boolean, changeId = CHANGE): ChatState =>
  withChange(state, {
    type: 'members.admin',
    changeId,
    conversationId: DEMO_CHAT_GROUP,
    userId,
    admin: on,
  });

describe('several admins of one group', () => {
  it('shows a choice at once, and the last one made about a person is the one that goes out', () => {
    const state = start();
    const eko = group(state).members.find((member) => !member.admin)!.userId;
    expect(memberSteps(group(state), DEMO_CHAT_ME, eko)).toEqual(['makeAdmin', 'remove']);
    const named = admin(state, eko, true);
    expect(memberSteps(group(named), DEMO_CHAT_ME, eko)).toEqual(['takeAdmin', 'remove']);
    const back = admin(named, eko, false, CHANGE.replace('0001', '0002'));
    expect(back.outbox.filter(({ change }) => change.type === 'members.admin')).toHaveLength(1);
    expect(memberSteps(group(back), DEMO_CHAT_ME, eko)).toEqual(['makeAdmin', 'remove']);
  });

  it('keeps the last admin, and offers a plain member nothing', () => {
    const state = start();
    const other = group(state).members.find(
      (member) => member.admin && member.userId !== DEMO_CHAT_ME,
    )!.userId;
    expect(memberSteps(group(state), DEMO_CHAT_ME, DEMO_CHAT_ME)).toEqual(['takeAdmin']);
    // One whose account is closed runs nothing: the server would refuse it.
    const members = group(state).members.map((member) =>
      member.userId === other ? { ...member, active: false } : member,
    );
    expect(memberSteps({ ...group(state), members }, DEMO_CHAT_ME, DEMO_CHAT_ME)).toEqual([]);
    const alone = admin(state, other, false);
    expect(memberSteps(group(alone), DEMO_CHAT_ME, DEMO_CHAT_ME)).toEqual([]);
    expect(memberSteps(group(alone), other, DEMO_CHAT_ME)).toEqual([]);
  });
});
