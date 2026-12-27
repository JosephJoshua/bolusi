// The counter PC's Windows notifications: Bolusi stays open behind other programs, so when
// something new waits (a chat, a group they were added to, a request to decide, the answer to one, an order from a link, a booking) while its
// window is not in front, Windows says so. A message in Chat also has its own sound (chat-sound.tsx),
// quieter while the window is in front on another place, none while Chat is open. The words are the phone's, naming no customer or
// amount, since anyone at the counter sees them. In a browser the server's push does this instead.
import { t, type TranslationKey } from '@bolusi/i18n';
import { useEffect, useRef } from 'react';

import type { WindowBridge } from '../main/bridge.js';
import { browserPushBridge } from './browser-push.js';
import { playChatSound, takeChatSound } from './chat-sound.js';

/** What may wait for the person, in the order it is said when several come at once. */
export type WindowAlertKind = 'answer' | 'approval' | 'order' | 'booking' | 'added' | 'chat';

const WORDS: Readonly<
  Record<WindowAlertKind, { readonly title: TranslationKey; readonly body: TranslationKey }>
> = {
  answer: { title: 'push.answer.title', body: 'push.answer.desk' },
  approval: { title: 'push.approval.title', body: 'push.approval.desk' },
  order: { title: 'push.order.deskTitle', body: 'push.order.desk' },
  booking: { title: 'push.booking.title', body: 'push.booking.desk' },
  added: { title: 'push.chat.addedTitle', body: 'push.chat.addedBody' },
  chat: { title: 'push.chat.title', body: 'push.chat.desk' },
};
const KINDS = Object.keys(WORDS) as readonly WindowAlertKind[];

/** The desktop app's window; undefined in a browser, whose notifications come from the server. */
function deskWindow(): WindowBridge | undefined {
  if (browserPushBridge() !== undefined) return undefined;
  return (window as { bolusi?: { window?: WindowBridge } }).bolusi?.window;
}

/**
 * Notifies when one of `waiting` grows while the window is not in front; a click brings the window
 * forward and hands the kind to `onOpen`. `off` while practising: the made-up store alerts nobody.
 * `chatShown`: Chat is the place open now.
 */
export function useWindowAlerts(
  /** Null while it is not known yet: what waited before the person signed in is not new. */
  waiting: Readonly<Record<WindowAlertKind, number | null>>,
  onOpen: (kind: WindowAlertKind) => void,
  off: boolean,
  chatShown = false,
): void {
  const seen = useRef(waiting);
  const open = useRef(onOpen);
  open.current = onOpen;
  const inChat = useRef(chatShown);
  inChat.current = chatShown;
  const { answer, approval, order, booking, added, chat } = waiting;
  const sounds = !off && chat !== null;
  useEffect(() => (sounds ? takeChatSound() : undefined), [sounds]);
  useEffect(() => {
    const now = { answer, approval, order, booking, added, chat };
    const before = seen.current;
    seen.current = now;
    const grew = (kind: WindowAlertKind): boolean => {
      const [is, was] = [now[kind], before[kind]];
      return is !== null && was !== null && is > was;
    };
    const front = document.hasFocus();
    if (!off && grew('chat') && !(front && inChat.current)) playChatSound(front);
    const desk = deskWindow();
    if (off || desk === undefined || front) return;
    for (const kind of KINDS) {
      if (!grew(kind)) continue;
      // One per kind: the next replaces it instead of piling up in the corner.
      const note = new Notification(t(WORDS[kind].title), {
        body: t(WORDS[kind].body),
        tag: `bolusi.${kind}`,
        // Its own sound is played above.
        silent: kind === 'chat',
      });
      note.onclick = () => {
        note.close();
        desk.bringForward();
        open.current(kind);
      };
    }
  }, [answer, approval, order, booking, added, chat, off]);
}
