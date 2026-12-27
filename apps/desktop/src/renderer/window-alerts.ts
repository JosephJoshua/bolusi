// The counter PC's Windows notifications: Bolusi stays open behind other programs, so when
// something new waits (work or goods that reached them, a chat, a group they were added to, a
// request to decide, the answer to one, an order from a link, a booking) while its window is not in
// front, Windows says so. A message in Chat also has its own sound (chat-sound.tsx), quieter while
// the window is in front on another place, none while Chat is open. The words are the phone's,
// naming no customer or amount, since anyone at the counter sees them. In a browser the server's
// push does this instead.
import { t, type TranslationKey } from '@bolusi/i18n';
import { REACHED_WORDS, type Reached } from '@bolusi/modules/reached';
import { useEffect, useRef } from 'react';

import type { WindowBridge } from '../main/bridge.js';
import { browserPushBridge } from './browser-push.js';
import { playChatSound, takeChatSound } from './chat-sound.js';

/** What may wait for the person, in the order it is said when several come at once. */
export type WindowAlertKind =
  'answer' | 'approval' | 'reached' | 'order' | 'booking' | 'added' | 'chat';

interface AlertWords {
  readonly title: TranslationKey;
  readonly body: TranslationKey;
}

const WORDS: Readonly<Record<Exclude<WindowAlertKind, 'reached'>, AlertWords>> = {
  answer: { title: 'push.answer.title', body: 'push.answer.desk' },
  approval: { title: 'push.approval.title', body: 'push.approval.desk' },
  order: { title: 'push.order.deskTitle', body: 'push.order.desk' },
  booking: { title: 'push.booking.title', body: 'push.booking.desk' },
  added: { title: 'push.chat.addedTitle', body: 'push.chat.addedBody' },
  chat: { title: 'push.chat.title', body: 'push.chat.desk' },
};
const KINDS: readonly WindowAlertKind[] = [
  'answer',
  'approval',
  'reached',
  'order',
  'booking',
  'added',
  'chat',
];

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
  onOpen: (kind: Exclude<WindowAlertKind, 'reached'> | Reached) => void,
  off: boolean,
  chatShown = false,
  /** What reached the person last (`reached`): each is said on its own. */
  news: readonly Reached[] = [],
): void {
  const latest = useRef(news);
  latest.current = news;
  const seen = useRef(waiting);
  const open = useRef(onOpen);
  open.current = onOpen;
  const inChat = useRef(chatShown);
  inChat.current = chatShown;
  const { answer, approval, reached, order, booking, added, chat } = waiting;
  const sounds = !off && chat !== null;
  useEffect(() => (sounds ? takeChatSound() : undefined), [sounds]);
  useEffect(() => {
    const now = { answer, approval, reached, order, booking, added, chat };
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
    const say = (what: Exclude<WindowAlertKind, 'reached'> | Reached): void => {
      const [said, tag] =
        typeof what === 'string'
          ? [WORDS[what], what]
          : [REACHED_WORDS[what.kind], `reached.${what.kind}`];
      // One per kind: the next replaces it instead of piling up in the corner.
      const note = new Notification(t(said.title), {
        body: t(said.body),
        tag: `bolusi.${tag}`,
        // Its own sound is played above.
        silent: what === 'chat',
      });
      note.onclick = () => {
        note.close();
        desk.bringForward();
        open.current(what);
      };
    };
    for (const kind of KINDS) {
      if (!grew(kind)) continue;
      if (kind === 'reached') latest.current.forEach(say);
      else say(kind);
    }
  }, [answer, approval, reached, order, booking, added, chat, off]);
}
