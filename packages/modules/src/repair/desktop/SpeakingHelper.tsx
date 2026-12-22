/** The helper of Latihan on the PC, who says the sentence aloud: pressed to hear it again, or to be quiet. */
import { LessonHelper } from '@bolusi/ui-web';
import { Volume2, VolumeX } from 'lucide-react';

import { useSpeakerButton } from '../lesson-speaker.js';

export function SpeakingHelper({
  size,
  calm,
}: {
  readonly size: number;
  /** Not smiling, where the job is to be done over. */
  readonly calm?: boolean | undefined;
}): React.JSX.Element {
  const voice = useSpeakerButton();
  if (voice.state === 'none') return <LessonHelper size={size} calm={calm} />;
  const Speaker = voice.state === 'quiet' ? VolumeX : Volume2;
  return (
    <button
      type="button"
      aria-label={voice.label}
      title={voice.label}
      onClick={voice.press}
      // Pressed without taking the focus, which a dialog under a lesson would take straight back.
      onMouseDown={(event) => event.preventDefault()}
      className="pointer-events-auto relative shrink-0 cursor-pointer rounded-full [-webkit-app-region:no-drag]"
      data-testid="repair.desk.practice.voice"
    >
      {voice.state === 'speaking' ? (
        <span
          aria-hidden
          className="absolute inset-0 animate-speaking rounded-full border-3 border-warning"
        />
      ) : null}
      <LessonHelper size={size} calm={calm} />
      <span className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full border-2 border-surface bg-primary text-on-primary">
        <Speaker size={14} aria-hidden />
      </span>
    </button>
  );
}
