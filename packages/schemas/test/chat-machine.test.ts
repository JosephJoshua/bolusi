import { describe, expect, it } from 'vitest';

import {
  CHAT_EDIT_WINDOW_MS,
  CHAT_GROUP_STEPS,
  chatGroupStep,
  chatMemberStage,
  CHAT_MESSAGE_STAGES,
  CHAT_MESSAGE_STEPS,
  chatMessageStage,
  chatMessageStep,
  chatMessageSteps,
} from '../src/index.js';

const fresh = { mine: true, edited: false, age: 1000, voice: false };

describe('a chat message as one machine', () => {
  it('reads the stage from what is stored', () => {
    const facts = { note: false, deleted: false, taken: false, refused: false };
    expect(chatMessageStage(facts)).toBe('waiting');
    expect(chatMessageStage({ ...facts, refused: true })).toBe('refused');
    expect(chatMessageStage({ ...facts, taken: true })).toBe('sent');
    expect(chatMessageStage({ ...facts, taken: true, deleted: true })).toBe('deleted');
    expect(chatMessageStage({ ...facts, taken: true, deleted: true, note: true })).toBe('note');
  });

  it('leaves a voice note nothing to copy or to change', () => {
    const voice = { ...fresh, voice: true };
    expect(chatMessageSteps('sent', voice)).toEqual(['react', 'reply', 'delete']);
    expect(chatMessageSteps('waiting', voice)).toEqual(['discard']);
    expect(chatMessageSteps('refused', voice)).toEqual(['retry', 'discard']);
    expect(chatMessageStep('sent', 'edit', voice)).toBe('impossible');
  });

  it('offers each stage its own steps, in menu order', () => {
    expect(chatMessageSteps('waiting', fresh)).toEqual(['copy', 'discard']);
    expect(chatMessageSteps('refused', fresh)).toEqual(['retry', 'copy', 'discard']);
    expect(chatMessageSteps('sent', fresh)).toEqual(['react', 'reply', 'copy', 'edit', 'delete']);
    expect(chatMessageSteps('sent', { ...fresh, edited: true })).toContain('history');
    expect(chatMessageSteps('sent', { ...fresh, mine: false })).toEqual(['react', 'reply', 'copy']);
    expect(chatMessageSteps('deleted', fresh)).toEqual([]);
    expect(chatMessageSteps('note', fresh)).toEqual([]);
  });

  it('closes the edit after the window and says why', () => {
    expect(chatMessageStep('sent', 'edit', { ...fresh, age: CHAT_EDIT_WINDOW_MS })).toBeNull();
    expect(chatMessageStep('sent', 'edit', { ...fresh, age: CHAT_EDIT_WINDOW_MS + 1 })).toBe(
      'editWindowClosed',
    );
    expect(
      chatMessageStep('sent', 'delete', { ...fresh, age: CHAT_EDIT_WINDOW_MS * 99 }),
    ).toBeNull();
  });

  it("refuses another person's message and a deleted one", () => {
    const other = { ...fresh, mine: false };
    expect(chatMessageStep('sent', 'edit', other)).toBe('notAllowed');
    expect(chatMessageStep('sent', 'delete', other)).toBe('notAllowed');
    expect(chatMessageStep('deleted', 'edit', other)).toBe('notAllowed');
    expect(chatMessageStep('deleted', 'edit', fresh)).toBe('deleted');
  });

  it('answers every stage and step', () => {
    for (const stage of CHAT_MESSAGE_STAGES) {
      for (const step of CHAT_MESSAGE_STEPS) {
        expect(chatMessageStep(stage, step, fresh)).not.toBeUndefined();
      }
    }
  });
});

describe("a person's place in a conversation as one machine", () => {
  it('reads the stage from the member row', () => {
    expect(chatMemberStage(null)).toBe('outside');
    expect(chatMemberStage({ admin: false })).toBe('member');
    expect(chatMemberStage({ admin: true })).toBe('admin');
  });

  it('lets any member add and leave, and only an admin rename and take out', () => {
    expect(CHAT_GROUP_STEPS.map((step) => chatGroupStep('group', 'member', step))).toEqual([
      'notAllowed',
      null,
      'notAllowed',
      null,
    ]);
    expect(CHAT_GROUP_STEPS.map((step) => chatGroupStep('group', 'admin', step))).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('refuses someone outside the group and any change to a store or one-to-one chat', () => {
    for (const step of CHAT_GROUP_STEPS) {
      expect(chatGroupStep('group', 'outside', step)).toBe('notMember');
      expect(chatGroupStep('store', 'admin', step)).toBe('notAllowed');
      expect(chatGroupStep('direct', 'member', step)).toBe('notAllowed');
    }
  });
});
