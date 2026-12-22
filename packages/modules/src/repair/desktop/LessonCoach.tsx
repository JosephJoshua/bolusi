// Runs a lesson over the PC's screens: rings the next thing to do, and says it in a bubble beside it.
import { Button, CoachPointer } from '@bolusi/ui-web';
import { useCallback, useMemo, useState } from 'react';

import { tn, type RepairKey } from '../i18n.js';
import type { Lesson } from '../lesson.js';
import { useSpoken } from '../lesson-speaker.js';
import { sentenceLines } from '../lesson-lines.js';
import { LESSON_READ_ID, useLessonWalk, type LessonSaid } from '../lesson-walk.js';
import { DESK_SCREENS } from '../lessons-desk.js';
import { SpeakingHelper } from './SpeakingHelper.js';
import { lessonControls, pictureOf } from './lesson-dom.js';

export function LessonCoach({
  lesson,
  onRead,
}: {
  readonly lesson: Lesson;
  /** Told each sentence read that asked only for that. */
  readonly onRead: (say: RepairKey) => void;
}): React.JSX.Element | null {
  const screens = DESK_SCREENS[lesson.id];
  const controls = useMemo(() => lessonControls(screens), [screens]);
  const [said, setSaid] = useState<LessonSaid | null>(null);
  const say = useCallback(
    (next: LessonSaid) => setSaid((before) => (before?.say === next.say ? before : next)),
    [],
  );
  const pointing = useLessonWalk(screens, controls, say, onRead);
  useSpoken(said === null ? [] : [[said.say]]);
  if (said === null || pointing === null || pointing.ring === null) return null;
  const picture = pictureOf(pointing.id);
  return (
    <CoachPointer
      ring={pointing.ring}
      plain={pointing.plain}
      hand={pointing.hand}
      helper={<SpeakingHelper size={48} />}
      say={sentenceLines(tn(said.say))}
      picture={
        picture === null ? undefined : (
          <span
            aria-hidden
            key={pointing.id}
            ref={(box) => box?.replaceChildren(picture)}
            className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-surface-alt text-text-muted"
          />
        )
      }
      action={
        said.onRead === undefined ? undefined : (
          <Button
            label={tn('repair.practice.oke')}
            variant="secondary"
            onClick={said.onRead}
            data-testid={LESSON_READ_ID}
          />
        )
      }
    />
  );
}
