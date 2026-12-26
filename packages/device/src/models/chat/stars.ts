// The messages a person starred for themselves (product-scope.md, "Internal chat"): what they
// starred here that the server has not answered yet.
import type { ChatState } from './state.js';

/** The stars the person set (true) or took back (false) here that still wait, by message. */
export function waitingStars(state: ChatState): ReadonlyMap<string, boolean> {
  const stars = new Map<string, boolean>();
  for (const { change, refused } of state.outbox) {
    if (refused === null && change.type === 'message.star') {
      stars.set(change.messageId, change.starred);
    }
  }
  return stars;
}
