// What someone wrote in Chat with no connection goes out by itself while their phone is locked or
// the app is closed (product-scope.md, "Internal chat"): the background sync pass sends it.
// NODE-SAFE. Only on a phone that is one person's own: the server takes that phone's word for them
// (server auth/acting-user.ts). A shared device needs the person signed in, so there it waits.
import { syncRequestOf, waiting, withSyncResponse } from '../models/chat/state.js';

import type { KeptChatCache } from './chat-cache.js';
import type { ChatTransport } from './chat-transport.js';

export interface WaitingChatsDeps {
  /** Whose own phone this is; null for a shared or unenrolled device. */
  readonly personalUserId: () => Promise<string | null>;
  readonly cache: KeptChatCache;
  readonly transport: (userId: string) => ChatTransport;
  /** The person has the app unlocked: their open chats send by themselves and own what is kept. */
  readonly open: () => boolean;
}

/** How many calls one pass makes at most; the next pass carries on. */
const ROUNDS_MAX = 5;

/** Send what waits, as it was kept. A message sent twice is one message: it keeps its own id. */
export async function sendWaitingChats(deps: WaitingChatsDeps): Promise<void> {
  if (deps.open()) return;
  const userId = await deps.personalUserId();
  if (userId === null) return;
  let state = await deps.cache.load(userId);
  const transport = deps.transport(userId);
  for (let round = 0; round < ROUNDS_MAX; round += 1) {
    if (state === null || waiting(state).length === 0 || deps.open()) return;
    const request = syncRequestOf(state);
    const answer = await transport.sync(request);
    // Unlocked meanwhile: the open chats read the same outbox and send it again, harmlessly.
    if (!answer.ok || deps.open()) return;
    // Onto what is kept now: someone may have unlocked, written and locked again meanwhile.
    state = await deps.cache.change(userId, (kept) =>
      withSyncResponse(kept, request, answer.value),
    );
  }
}
