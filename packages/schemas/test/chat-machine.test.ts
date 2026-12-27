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
  CHAT_TASK_STAGES,
  CHAT_TASK_STEPS,
  chatTaskStage,
  chatTaskStep,
  chatTaskSteps,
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
    expect(chatMessageSteps('sent', voice)).toEqual([
      'react',
      'reply',
      'forward',
      'select',
      'star',
      'pin',
      'delete',
    ]);
    expect(chatMessageSteps('waiting', voice)).toEqual(['discard']);
    expect(chatMessageSteps('refused', voice)).toEqual(['retry', 'discard']);
    expect(chatMessageStep('sent', 'edit', voice)).toBe('impossible');
  });

  it('offers each stage its own steps, in menu order', () => {
    expect(chatMessageSteps('waiting', fresh)).toEqual(['copy', 'edit', 'discard']);
    // However long it waits: nobody has read it.
    expect(chatMessageStep('waiting', 'edit', { ...fresh, age: 9e9 })).toBeNull();
    expect(chatMessageSteps('refused', fresh)).toEqual(['retry', 'copy', 'discard']);
    expect(chatMessageSteps('sent', fresh)).toEqual([
      'react',
      'reply',
      'copy',
      'forward',
      'select',
      'star',
      'pin',
      'edit',
      'delete',
    ]);
    expect(chatMessageSteps('sent', { ...fresh, edited: true })).toContain('history');
    expect(chatMessageSteps('sent', { ...fresh, mine: false })).toEqual([
      'react',
      'reply',
      'copy',
      'forward',
      'select',
      'star',
      'pin',
    ]);
    expect(chatMessageSteps('deleted', fresh)).toEqual([]);
    expect(chatMessageSteps('note', fresh)).toEqual([]);
  });

  it('lets nobody rewrite a message sent on from another chat', () => {
    const forwarded = { ...fresh, forwarded: true };
    expect(chatMessageStep('sent', 'edit', forwarded)).toBe('impossible');
    expect(chatMessageSteps('sent', forwarded)).toContain('delete');
  });

  it('takes a pinned message off the top, and tells only its author, in a shared chat, who read it', () => {
    const pinned = { ...fresh, pinned: true, shared: true };
    expect(chatMessageStep('sent', 'pin', pinned)).toBe('impossible');
    expect(chatMessageStep('sent', 'unpin', { ...pinned, mine: false })).toBeNull();
    expect(chatMessageStep('sent', 'info', pinned)).toBeNull();
    expect(chatMessageStep('sent', 'info', { ...pinned, mine: false })).toBe('impossible');
    expect(chatMessageStep('sent', 'info', fresh)).toBe('impossible');
    expect(chatMessageStep('deleted', 'pin', fresh)).toBe('deleted');
    expect(chatMessageStep('deleted', 'forward', fresh)).toBe('deleted');
    expect(chatMessageStep('waiting', 'forward', fresh)).toBe('impossible');
  });

  it('stars, and ticks among others, only a message everyone has, whoever wrote it', () => {
    const other = { ...fresh, mine: false };
    expect(chatMessageStep('sent', 'star', other)).toBeNull();
    expect(chatMessageStep('sent', 'unstar', other)).toBe('impossible');
    expect(chatMessageStep('sent', 'unstar', { ...other, starred: true })).toBeNull();
    expect(chatMessageStep('sent', 'star', { ...other, starred: true })).toBe('impossible');
    expect(chatMessageStep('deleted', 'star', other)).toBe('deleted');
    expect(chatMessageStep('waiting', 'star', fresh)).toBe('impossible');
    expect(chatMessageStep('sent', 'select', other)).toBeNull();
    for (const stage of ['note', 'waiting', 'refused', 'deleted'] as const) {
      expect(chatMessageStep(stage, 'select', fresh)).toBe('impossible');
    }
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

  it('lets any member add and leave, and only an admin rename, take out and name admins', () => {
    expect(CHAT_GROUP_STEPS.map((step) => chatGroupStep('group', 'member', step))).toEqual([
      'notAllowed',
      null,
      'notAllowed',
      null,
      'notAllowed',
    ]);
    expect(CHAT_GROUP_STEPS.map((step) => chatGroupStep('group', 'admin', step))).toEqual([
      null,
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

describe("a message's task as one machine", () => {
  const creator = { creator: true, assignee: false };
  const assignee = { creator: false, assignee: true };
  const other = { creator: false, assignee: false };

  it('reads the stage from the task', () => {
    expect(chatTaskStage(null)).toBe('none');
    expect(chatTaskStage({ doneAt: null })).toBe('open');
    expect(chatTaskStage({ doneAt: 5 })).toBe('done');
  });

  it('lets anyone make a task of a message that has none, and nothing else', () => {
    expect(chatTaskSteps('none', other)).toEqual(['set']);
  });

  it('lets the one it is for finish it and take that back, and only its maker change or remove it', () => {
    expect(chatTaskSteps('open', assignee)).toEqual(['done']);
    expect(chatTaskSteps('open', creator)).toEqual(['set', 'done', 'remove']);
    expect(chatTaskSteps('done', assignee)).toEqual(['reopen']);
    expect(chatTaskSteps('done', creator)).toEqual(['reopen', 'remove']);
  });

  it('refuses everyone else, and a step that makes no sense from the stage', () => {
    expect(chatTaskSteps('open', other)).toEqual([]);
    expect(chatTaskSteps('done', other)).toEqual([]);
    expect(chatTaskStep('open', 'done', other)).toBe('notAllowed');
    expect(chatTaskStep('open', 'reopen', creator)).toBe('impossible');
    expect(chatTaskStep('done', 'set', creator)).toBe('impossible');
    for (const stage of CHAT_TASK_STAGES) {
      for (const step of CHAT_TASK_STEPS) {
        expect(chatTaskStep(stage, step, creator)).not.toBeUndefined();
      }
    }
  });
});
