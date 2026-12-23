// Latihan offered to someone new on the PC, and what a colleague has done of it.
import { t } from '@bolusi/i18n';
import { Button, Chip, ConfirmDialog, Dialog, LessonScene } from '@bolusi/ui-web';
import { CircleCheck, GraduationCap, RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { tn } from '../i18n.js';
import { useSpoken } from '../lesson-speaker.js';
import { OFFER_LINE, OFFER_OWN_LINE } from '../lesson-voice.js';
import { usePracticeOffer, usePracticeProgress } from '../practice-marks.js';
import type { PracticeStart } from '../start.js';
import { SpeakingHelper } from './SpeakingHelper.js';

/** Asked once of each person at the store and once on their own phone, over the place they land on; "Nanti saja" leaves it to its button. */
export function PracticeOffer({
  start,
  onPractice,
}: {
  readonly start: PracticeStart;
  readonly onPractice: () => void;
}): React.JSX.Element | null {
  const { first, answered } = usePracticeOffer(start);
  useSpoken(first === null ? [] : [start.ownPhone ? OFFER_OWN_LINE : OFFER_LINE]);
  if (first === null) return null;
  return (
    <Dialog
      open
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
          <p className="text-body text-text">
            {tn(start.ownPhone ? 'repair.practice.offerHintOwn' : 'repair.practice.offerHint')}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

/** On a colleague's page in Karyawan: how many of their lessons are done, and which. */
export function PracticeProgress({
  userId,
  name,
}: {
  readonly userId: string;
  readonly name: string;
}): React.JSX.Element | null {
  const [asking, setAsking] = useState(false);
  const progress = usePracticeProgress(userId);
  const { note, say } = useDoneNote();
  if (progress === null) return null;
  const { done, left, restart, failed } = progress;
  return (
    <div className="flex flex-col gap-2" data-testid="repair.desk.practice.progress">
      <div className="flex items-center justify-between gap-3">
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
        {restart === null ? null : (
          <Button
            label={tn('repair.practice.restart')}
            icon={RotateCcw}
            size="sm"
            variant="secondary"
            onClick={() => setAsking(true)}
            data-testid="repair.desk.practice.restart"
          />
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {done.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon={CircleCheck} tone="success" />
        ))}
        {left.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon={GraduationCap} />
        ))}
      </div>
      {note === null ? null : <p className="text-small text-text-muted">{note}</p>}
      {failed ? (
        <p role="alert" className="text-small text-danger">
          {t('core.errors.UNEXPECTED')}
        </p>
      ) : null}
      <ConfirmDialog
        open={asking && restart !== null}
        title={tn('repair.practice.restartAsk', { name })}
        message={
          done.length === 0
            ? tn('repair.practice.restartHint', { name })
            : tn('repair.practice.restartClears', { name, done: String(done.length) })
        }
        confirmLabel={tn('repair.practice.restart')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          setAsking(false);
          restart?.(() => say(tn('repair.practice.restarted', { name })));
        }}
        onCancel={() => setAsking(false)}
        testId="repair.desk.practice.restart.ask"
      />
    </div>
  );
}
