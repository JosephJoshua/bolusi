/** The hand of a lesson on the phone, over the controls the screens register. */
import { CoachPointer, type CoachRegistry } from '@bolusi/ui';
import { useCallback } from 'react';

import type { Lesson } from '../lesson.js';
import { useLessonWalk, type LessonSaid } from '../lesson-walk.js';

export function LessonCoach({
  lesson,
  registry,
  onSay,
}: {
  readonly lesson: Lesson;
  readonly registry: CoachRegistry;
  readonly onSay: (said: LessonSaid) => void;
}): React.JSX.Element | null {
  const controls = useCallback(() => registry.controls(), [registry]);
  const pointing = useLessonWalk(lesson.screens, controls, onSay);
  return pointing === null ? null : (
    <CoachPointer
      ring={pointing.ring}
      plain={pointing.plain}
      hand={pointing.hand}
      beside={pointing.beside}
    />
  );
}
