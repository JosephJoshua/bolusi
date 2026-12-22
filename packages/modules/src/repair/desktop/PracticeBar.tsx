/** The strip that stays over every page while practising: this is not the store, and the way back. */
import { Button } from '@bolusi/ui-web';
import { GraduationCap, LogOut, Volume2, VolumeX } from 'lucide-react';

import { tn } from '../i18n.js';
import { useSpeakerButton } from '../lesson-speaker.js';
import type { Practice } from '../practice.js';

export function PracticeBar({
  practice,
  onLeave,
}: {
  readonly practice: Pick<Practice, 'said'>;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const voice = useSpeakerButton();
  return (
    <div
      className="flex shrink-0 items-center gap-3 bg-warning-bg px-6 py-1 text-warning"
      data-testid="repair.desk.practice"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-warning text-white">
        <GraduationCap size={20} aria-hidden />
      </span>
      <p className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-body">
        <span className="font-semibold">{tn('repair.practice.title')}</span>
        {/* Keyed, so what was held back rises in as news. */}
        <span
          key={practice.said}
          role="status"
          className="animate-rise-in"
          data-testid="repair.desk.practice.said"
        >
          {tn(practice.said)}
        </span>
      </p>
      {voice.state === 'none' ? null : (
        <Button
          label={voice.label}
          variant="secondary"
          icon={voice.state === 'speaking' ? VolumeX : Volume2}
          onClick={voice.press}
          // As wide for either label, so the strip stands still as each sentence ends.
          className="w-44"
          data-testid="repair.desk.practice.voice"
        />
      )}
      <Button
        label={tn('repair.practice.leave')}
        variant="secondary"
        icon={LogOut}
        onClick={onLeave}
        data-testid="repair.desk.practice.leave"
      />
    </div>
  );
}
