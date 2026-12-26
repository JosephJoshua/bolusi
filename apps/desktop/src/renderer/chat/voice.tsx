/**
 * A voice note on the PC and the web: one round button that plays or pauses it, a line that fills as
 * it plays and is clicked or dragged to skip, its length, and once begun the speed. The file is
 * fetched and checked only once the person asks to hear it. A recording heard before it is sent is
 * drawn the same, in place of the message field.
 */
import { voiceLength, voiceRate } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  useHeldPlayback,
  useStaffChatVoice,
  type HeldVoice,
  type StaffChatVoices,
  type UseVoicePlayback,
} from '@bolusi/modules/screen-kit';
import type { ChatVoice } from '@bolusi/schemas';
import { Button, Spinner } from '@bolusi/ui-web';
import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { Pause, Play, Send, Trash2 } from 'lucide-react';

const HELD = 'desktop.chat.held';

export function MessageVoice({
  voice,
  voices,
  wide = false,
  saysHeard = false,
  testId,
}: {
  readonly voice: ChatVoice;
  readonly voices: Pick<StaffChatVoices, 'load' | 'usePlayback'>;
  /** As wide as what holds it, instead of a bubble's one width. */
  readonly wide?: boolean | undefined;
  /** Says "Sudah didengar" once it has been played to its end. */
  readonly saysHeard?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const player = useStaffChatVoice(voices.load, voice, voices.usePlayback);
  const playing = player.stage === 'playing';
  const failed = player.stage === 'unavailable' || player.stage === 'mismatch';
  const active = playing || player.progress > 0;
  const length = voiceLength(active ? player.progress * voice.durationMs : voice.durationMs);
  const percent = `${String(Math.round(player.progress * 100))}%`;
  const { speed } = player;
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (playing) setPlayed(true);
  }, [playing]);
  const heard = saysHeard && played && !active;
  return (
    <span
      className={clsx('flex items-center gap-3', wide ? 'min-w-0 flex-1' : 'w-64')}
      data-testid={testId}
      data-stage={player.stage}
    >
      <button
        type="button"
        aria-label={t(playing ? 'auth.chat.voice.pause' : 'auth.chat.voice.play')}
        aria-busy={player.stage === 'loading'}
        onClick={player.press}
        className={clsx(
          'inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border bg-surface text-primary transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          playing ? 'border-2 border-primary' : 'border-text-muted',
        )}
        data-testid={`${testId}.${playing ? 'pause' : 'play'}`}
      >
        {player.stage === 'loading' ? (
          <Spinner size={16} />
        ) : playing ? (
          <Pause size={16} fill="currentColor" aria-hidden />
        ) : (
          <Play size={16} fill="currentColor" aria-hidden />
        )}
      </button>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="relative mr-1.5 flex h-6 items-center">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(player.progress * 100)}
            aria-label={t('auth.chat.voice.seek')}
            aria-valuetext={length}
            onChange={(event) => player.seek(Number(event.target.value) / 100)}
            className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
            data-testid={`${testId}.track`}
          />
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-text-muted peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-primary">
            <span className="block h-1 bg-primary" style={{ width: percent }} />
          </span>
          {active ? (
            <span
              className="absolute -ml-1.5 size-3 rounded-full bg-primary"
              style={{ left: percent }}
            />
          ) : null}
        </span>
        <span className={clsx('text-body', failed ? 'text-danger' : 'text-text')}>
          {player.stage === 'unavailable'
            ? t('auth.chat.voice.unavailable')
            : player.stage === 'mismatch'
              ? t('auth.chat.voice.mismatch')
              : heard
                ? `${length} · ${t('auth.chat.voice.heard')}`
                : length}
        </span>
      </span>
      {speed !== undefined ? (
        <button
          type="button"
          aria-label={t('auth.chat.voice.speed', { rate: voiceRate(speed.rate) })}
          onClick={speed.next}
          // Its room is kept while it is hidden, so the line does not change length as a note starts.
          className={clsx(
            !active && 'invisible',
            'h-7 min-w-12 shrink-0 cursor-pointer rounded-full border border-text-muted bg-surface px-2 text-small font-semibold text-primary transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          )}
          data-testid={`${testId}.speed`}
        >
          {voiceRate(speed.rate)}
        </button>
      ) : null}
    </span>
  );
}

/** A finished recording heard before it goes out: play it, throw it away, or send it. */
export function HeldVoiceBar({
  held,
  usePlayback,
}: {
  readonly held: HeldVoice;
  readonly usePlayback: UseVoicePlayback;
}): React.JSX.Element {
  const playback = useHeldPlayback(usePlayback);
  return (
    <div
      className="flex min-h-[4.25rem] items-center gap-4 rounded-md bg-surface-alt px-4 py-3"
      data-testid={HELD}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <MessageVoice
          voice={held.voice}
          voices={{ load: held.load, usePlayback: playback }}
          wide
          saysHeard
          testId={`${HELD}.note`}
        />
        {held.notKept ? (
          <span className="text-small text-danger" role="alert">
            {t('auth.chat.voice.notKept')}
          </span>
        ) : null}
      </span>
      <Button
        type="button"
        variant="dangerText"
        icon={Trash2}
        label={t('auth.chat.voice.cancel')}
        onClick={held.discard}
        data-testid={`${HELD}.discard`}
      />
      <Button
        type="button"
        variant="primary"
        icon={Send}
        label={t('auth.chat.composer.send')}
        onClick={held.send}
        disabled={held.sending}
        data-testid={`${HELD}.send`}
      />
    </div>
  );
}
