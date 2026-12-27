import { playChatSound, takeChatSound } from '@desktop/renderer/chat-sound.js';
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { unreadMessages } from '@bolusi/device/models/chat/view';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { conversationShown } from '../app/conversation-shown.js';

const NO_CHAT = (): (() => void) => () => undefined;

/** The sound of a new chat message: softer while Bolusi is in front, none in the chat itself. */
export function useNewMessageSound(chat: ChatController | undefined): void {
  // Null until fetched: what waited before they signed in is not new.
  const unread = useSyncExternalStore(chat?.subscribe ?? NO_CHAT, () =>
    chat?.fetched() === true ? unreadMessages(chat.state()) : null,
  );
  const sounds = unread !== null;
  useEffect(() => (sounds ? takeChatSound() : undefined), [sounds]);
  const seen = useRef(unread);
  useEffect(() => {
    const before = seen.current;
    seen.current = unread;
    if (unread === null || before === null || unread <= before) return;
    const front = document.hasFocus();
    if (front && conversationShown() !== null) return;
    playChatSound(front);
  }, [unread]);
}
