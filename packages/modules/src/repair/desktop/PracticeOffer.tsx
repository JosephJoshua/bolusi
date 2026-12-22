// Latihan offered to someone new on the PC, and what a colleague has done of it.
import { t } from '@bolusi/i18n';
import { Button, Chip, Dialog, LessonScene } from '@bolusi/ui-web';
import { CircleCheck, GraduationCap } from 'lucide-react';

import { tn } from '../i18n.js';
import { useSpoken } from '../lesson-speaker.js';
import { OFFER_LINE } from '../lesson-voice.js';
import { lessonsFor } from '../lessons.js';
import { usePracticeOffer, usePracticeProgress } from '../practice-marks.js';
import type { PracticeStart } from '../start.js';
import { SpeakingHelper } from './SpeakingHelper.js';

/** Asked once of each person, over the place they land on; "Nanti saja" leaves it to its button. */
export function PracticeOffer({
  start,
  onPractice,
}: {
  readonly start: PracticeStart;
  readonly onPractice: () => void;
}): React.JSX.Element | null {
  const { offered, answered } = usePracticeOffer();
  const first = lessonsFor(start)[0];
  useSpoken(offered && first !== undefined ? [OFFER_LINE] : []);
  if (first === undefined) return null;
  return (
    <Dialog
      open={offered}
      onRequestClose={answered}
      title={tn('repair.practice.offer')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="repair.desk.practice.offer"
      footer={
        <>
          <Button
            label={tn('repair.practice.offerLater')}
            variant="secondary"
            onClick={answered}
            data-testid="repair.desk.practice.offer.later"
          />
          <Button
            label={tn('repair.practice.offerYes')}
            variant="primary"
            autoFocus
            onClick={() => {
              answered();
              onPractice();
            }}
            data-testid="repair.desk.practice.offer.begin"
          />
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="mx-auto w-64 overflow-hidden rounded-md [@media(max-height:600px)]:w-48">
          <LessonScene scene={first.scene} />
        </div>
        <div className="flex items-center gap-3">
          <SpeakingHelper size={48} />
          <p className="text-body text-text">{tn('repair.practice.offerHint')}</p>
        </div>
      </div>
    </Dialog>
  );
}

/** On a colleague's page in Karyawan: how many of their lessons are done, and which. */
export function PracticeProgress({
  userId,
}: {
  readonly userId: string;
}): React.JSX.Element | null {
  const progress = usePracticeProgress(userId);
  if (progress === null) return null;
  const { done, left } = progress;
  return (
    <div className="flex flex-col gap-2" data-testid="repair.desk.practice.progress">
      <p className="flex flex-wrap items-baseline gap-x-2 text-small">
        <span className="font-semibold text-text">{tn('repair.practice.title')}</span>
        <span className="text-text-muted">
          {done.length === 0
            ? tn('repair.practice.progressNone')
            : tn('repair.practice.progress', {
                done: String(done.length),
                count: String(done.length + left.length),
              })}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {done.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon={CircleCheck} tone="success" />
        ))}
        {left.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon={GraduationCap} />
        ))}
      </div>
    </div>
  );
}
