// The sound of a new chat message on this PC or browser, with its on/off in Settings. The page plays
// it itself, so its notifications are shown without the system's own sound (window-alerts.ts, the
// back office's sw.js).
import { t } from '@bolusi/i18n';
import { Card, Switch } from '@bolusi/ui-web';
import { useState } from 'react';

import ting from '../../../mobile/assets/sounds/chat_ting.wav?url';

const OFF_KEY = 'bolusi.chat.soundOff';
/** Beside what the person is doing in the app, it stays in the background. */
const QUIET = 0.35;

export function chatSoundOn(): boolean {
  return window.localStorage.getItem(OFF_KEY) !== '1';
}

/** Turned on, it plays once, to be heard. */
export function setChatSoundOn(on: boolean): void {
  if (on) window.localStorage.removeItem(OFF_KEY);
  else window.localStorage.setItem(OFF_KEY, '1');
  if (on) playChatSound(false);
}

/** `quiet` while the app is in front, on another place than Chat. */
export function playChatSound(quiet: boolean): void {
  if (!chatSoundOn()) return;
  const sound = new Audio(ting);
  sound.volume = quiet ? QUIET : 1;
  // A browser nobody has clicked in yet refuses it; the notification still shows.
  void sound.play().catch(() => undefined);
}

let taken = 0;

/** Someone is signed in with their chats here, so new messages sound here; returns how it ends. */
export function takeChatSound(): () => void {
  taken += 1;
  return () => {
    taken -= 1;
  };
}

/**
 * Whether this page answers for a new message's sound, so the browser's notification is silent: it
 * plays it, or the person turned it off. Nobody signed in, or a page the browser has not let play
 * anything yet (no click in it), does not.
 */
export function minesChatSound(): boolean {
  return taken > 0 && (!chatSoundOn() || navigator.userActivation?.hasBeenActive !== false);
}

export function ChatSoundSwitch(): React.JSX.Element {
  const [on, setOn] = useState(chatSoundOn);
  return (
    <Card className="w-full text-left" testId="desktop.settings.chatSound">
      <Switch
        label={t('core.settings.chatSound')}
        checked={on}
        onChange={(next) => {
          setChatSoundOn(next);
          setOn(next);
        }}
        testId="desktop.settings.chatSound.switch"
      />
    </Card>
  );
}
