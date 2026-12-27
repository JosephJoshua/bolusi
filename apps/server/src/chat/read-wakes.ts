// Who read how far in a chat, told to the other people in it soon but not at once: a store's chat is
// read by everyone within seconds of a message, and each wake makes a phone fetch. Everyone who
// reads a conversation within a few seconds is told of together.
import type { HubScheduler } from '../realtime/hub.js';

/** How long the reads of one conversation are gathered before its people's devices are woken. */
export const READ_WAKE_MS = 3_000;

export interface ReadWakes {
  /** `deviceId` read the conversation; null from a browser session, which is no device. */
  read(tenantId: string, conversationId: string, deviceId: string | null): void;
}

export function createReadWakes(deps: {
  readonly scheduler: HubScheduler;
  readonly onDue: (
    tenantId: string,
    conversationId: string,
    /** The devices that read it meanwhile. */
    readers: ReadonlySet<string | null>,
  ) => void;
}): ReadWakes {
  const due = new Map<string, Set<string | null>>();
  return {
    read(tenantId, conversationId, deviceId) {
      const waiting = due.get(conversationId);
      if (waiting !== undefined) {
        waiting.add(deviceId);
        return;
      }
      const readers = new Set([deviceId]);
      due.set(conversationId, readers);
      deps.scheduler.setTimer(READ_WAKE_MS, () => {
        due.delete(conversationId);
        deps.onDue(tenantId, conversationId, readers);
      });
    },
  };
}
