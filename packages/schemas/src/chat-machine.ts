// A chat message's life as one machine (product-scope.md, "Internal chat"): the stage it is in,
// read from what is stored about it, and whether a step may be taken from there. The server
// decides with `chatMessageStep` (chat/service.ts) and the phone and the PC offer only what it
// allows (device models/chat/rules.ts), so the two never disagree about a message.
//
//   waiting ──server takes it──▶ sent ──delete──▶ deleted
//     │ ▲ │                       │ ▲
//     └─┘ │ edit                  └─┘ edit (its author, within the window)
//         └─server refuses─▶ refused
//           retry ─▶ waiting
import { CHAT_EDIT_WINDOW_MS, type ChatKind, type ChatRefusal } from './chat.js';

export const CHAT_MESSAGE_STAGES = ['note', 'waiting', 'refused', 'sent', 'deleted'] as const;
export type ChatMessageStage = (typeof CHAT_MESSAGE_STAGES)[number];

/** What decides a message's stage. A device knows all four; the server only holds taken ones. */
export interface ChatMessageFacts {
  /** A line the app wrote itself ("Budi menambahkan Ani"): nothing can be done with it. */
  readonly note: boolean;
  readonly deleted: boolean;
  /** The server has it. */
  readonly taken: boolean;
  /** The server turned it down. */
  readonly refused: boolean;
}

export function chatMessageStage(facts: ChatMessageFacts): ChatMessageStage {
  if (facts.note) return 'note';
  if (facts.deleted) return 'deleted';
  if (facts.taken) return 'sent';
  return facts.refused ? 'refused' : 'waiting';
}

/** Everything a person can do with a message, in the order a menu lists it. */
export const CHAT_MESSAGE_STEPS = [
  'retry',
  'ack',
  'react',
  'reply',
  'copy',
  'forward',
  'select',
  'star',
  'unstar',
  'pin',
  'unpin',
  'info',
  'edit',
  'history',
  'delete',
  'discard',
] as const;
export type ChatMessageStep = (typeof CHAT_MESSAGE_STEPS)[number];

export interface ChatMessageStepContext {
  /** The person taking the step wrote the message. */
  readonly mine: boolean;
  /** Its text was changed at least once. */
  readonly edited: boolean;
  /** How long ago it was sent, in ms. */
  readonly age: number;
  /** It is a voice note: said, not written, so it has no text to copy or to change. */
  readonly voice: boolean;
  /** It is an announcement, which its readers confirm. */
  readonly announcement?: boolean | undefined;
  /** It was sent on from another chat: nobody changes what it says. */
  readonly forwarded?: boolean | undefined;
  /** It is kept at the top of its conversation. */
  readonly pinned?: boolean | undefined;
  /** The person taking the step starred it, for themselves alone. */
  readonly starred?: boolean | undefined;
  /** Its conversation is a store's or a group's: several people read it. */
  readonly shared?: boolean | undefined;
}

/**
 * Why the step cannot be taken from this stage, or null when it can. `impossible` is a step the
 * stage does not have at all (a screen never offers it; the server answers `notAllowed`).
 */
export function chatMessageStep(
  stage: ChatMessageStage,
  step: ChatMessageStep,
  context: ChatMessageStepContext,
): ChatRefusal | 'impossible' | null {
  if (context.voice && (step === 'copy' || step === 'edit' || step === 'history')) {
    return 'impossible';
  }
  if (context.forwarded === true && step === 'edit') return 'impossible';
  // Only a reader confirms, and only an announcement.
  if (step === 'ack' && (context.mine || context.announcement !== true)) return 'impossible';
  if (step === (context.pinned === true ? 'pin' : 'unpin')) return 'impossible';
  if (step === (context.starred === true ? 'star' : 'unstar')) return 'impossible';
  // Who has read a message is its author's to see, where more than one person reads it.
  if (step === 'info' && !(context.mine && context.shared === true)) return 'impossible';
  switch (stage) {
    case 'note':
      return 'impossible';
    case 'deleted':
      if (!context.mine && (step === 'edit' || step === 'delete')) return 'notAllowed';
      return step === 'edit' ||
        step === 'ack' ||
        step === 'react' ||
        step === 'reply' ||
        step === 'forward' ||
        step === 'star' ||
        step === 'unstar' ||
        step === 'pin' ||
        step === 'unpin' ||
        step === 'history' ||
        step === 'delete'
        ? 'deleted'
        : 'impossible';
    case 'waiting':
      // Only its author holds it, so it is rewritten before anyone reads it, however long it waits.
      return step === 'copy' || step === 'edit' || step === 'discard' ? null : 'impossible';
    case 'refused':
      return step === 'retry' || step === 'copy' || step === 'discard' ? null : 'impossible';
    case 'sent':
      switch (step) {
        case 'ack':
        case 'react':
        case 'reply':
        case 'copy':
        case 'forward':
        case 'select':
        case 'star':
        case 'unstar':
        case 'pin':
        case 'unpin':
        case 'info':
          return null;
        case 'history':
          return context.edited ? null : 'impossible';
        case 'delete':
          return context.mine ? null : 'notAllowed';
        case 'edit':
          if (!context.mine) return 'notAllowed';
          return context.age > CHAT_EDIT_WINDOW_MS ? 'editWindowClosed' : null;
        case 'retry':
        case 'discard':
          return 'impossible';
      }
  }
}

/** The steps a person can take with a message now, in menu order. */
export function chatMessageSteps(
  stage: ChatMessageStage,
  context: ChatMessageStepContext,
): readonly ChatMessageStep[] {
  return CHAT_MESSAGE_STEPS.filter((step) => chatMessageStep(stage, step, context) === null);
}

// A task made from a message. Anyone in the conversation makes one; whoever asked changes or
// removes it; whoever asked or whose it is says it is done, or takes that back.
//
//   none ──set──▶ open ──done──▶ done
//     ▲             │ ▲            │
//     └──remove─────┘ └──reopen────┘        (remove also from done)

export const CHAT_TASK_STAGES = ['none', 'open', 'done'] as const;
export type ChatTaskStage = (typeof CHAT_TASK_STAGES)[number];

export function chatTaskStage(task: { readonly doneAt: number | null } | null): ChatTaskStage {
  if (task === null) return 'none';
  return task.doneAt === null ? 'open' : 'done';
}

export const CHAT_TASK_STEPS = ['set', 'done', 'reopen', 'remove'] as const;
export type ChatTaskStep = (typeof CHAT_TASK_STEPS)[number];

export interface ChatTaskStepContext {
  /** The person taking the step asked for the task. */
  readonly creator: boolean;
  /** The task is theirs to do. */
  readonly assignee: boolean;
}

/** Why the step cannot be taken from this stage, or null when it can. */
export function chatTaskStep(
  stage: ChatTaskStage,
  step: ChatTaskStep,
  context: ChatTaskStepContext,
): ChatRefusal | 'impossible' | null {
  switch (stage) {
    case 'none':
      return step === 'set' ? null : 'impossible';
    case 'open':
      if (step === 'reopen') return 'impossible';
      if (step === 'done') return context.creator || context.assignee ? null : 'notAllowed';
      return context.creator ? null : 'notAllowed';
    case 'done':
      if (step === 'done' || step === 'set') return 'impossible';
      if (step === 'reopen') return context.creator || context.assignee ? null : 'notAllowed';
      return context.creator ? null : 'notAllowed';
  }
}

/** The steps a person can take with a message's task now. */
export function chatTaskSteps(
  stage: ChatTaskStage,
  context: ChatTaskStepContext,
): readonly ChatTaskStep[] {
  return CHAT_TASK_STEPS.filter((step) => chatTaskStep(stage, step, context) === null);
}

// A person's place in a conversation, and what it lets them do to the conversation itself. A store
// chat and a one-to-one chat have nothing to change; a group is renamed and thinned out by its
// admins, who name other admins or take that back while one is left, and any member brings people in
// or leaves.
//
//   outside ──added──▶ member ──(an admin names them, or the last admin leaves: the longest-standing
//      ▲                  │ ▲     member)──▶ admin
//      │                  │ └──an admin takes it back, unless it is the last──┘
//      └──leaves, or is taken out──┘

export const CHAT_MEMBER_STAGES = ['outside', 'member', 'admin'] as const;
export type ChatMemberStage = (typeof CHAT_MEMBER_STAGES)[number];

/** `member` is the person's row among the conversation's present members, or null for none. */
export function chatMemberStage(member: { readonly admin: boolean } | null): ChatMemberStage {
  if (member === null) return 'outside';
  return member.admin ? 'admin' : 'member';
}

export const CHAT_GROUP_STEPS = ['rename', 'add', 'remove', 'leave', 'admin'] as const;
export type ChatGroupStep = (typeof CHAT_GROUP_STEPS)[number];

/** Why the person cannot take the step in a conversation of this kind, or null when they can. */
export function chatGroupStep(
  kind: ChatKind,
  stage: ChatMemberStage,
  step: ChatGroupStep,
): ChatRefusal | null {
  if (kind !== 'group') return 'notAllowed';
  if (stage === 'outside') return 'notMember';
  if (step === 'add' || step === 'leave') return null;
  return stage === 'admin' ? null : 'notAllowed';
}
