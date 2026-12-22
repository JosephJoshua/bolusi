/** A new servisan Tanya AI filled in, shown in the chat and finished on the intake form (PC). */
import { ArrowRight } from 'lucide-react';

import { DraftCard } from '../../screen-kit/desktop/draft-card.js';
import { newServisanText, useNewServisanCard, type NewServisanCardProps } from '../ai-intake.js';
import { tn } from '../i18n.js';

export function NewServisanCard(props: NewServisanCardProps): React.JSX.Element | null {
  const { draft } = props;
  const card = useNewServisanCard(props);
  if (card.kind === 'reading') return null;
  return (
    <DraftCard
      title={tn(card.kind === 'open' ? 'repair.aiIntake.title' : 'repair.aiIntake.closedTitle')}
      {...newServisanText(draft)}
      place={draft.store?.name}
      warning={card.kind === 'closed' && card.tone === 'warning' ? card.said : null}
      primary={
        card.kind === 'open'
          ? { label: tn('repair.aiIntake.continue'), onPress: card.press, icon: ArrowRight }
          : undefined
      }
      outcome={
        card.kind === 'saved' || card.kind === 'earlier'
          ? {
              said: card.said,
              tone: card.kind === 'saved' ? card.tone : 'warning',
              open: { label: tn('repair.aiIntake.open'), onPress: card.press },
            }
          : card.kind === 'closed' && card.tone === 'muted'
            ? { said: card.said, tone: 'muted' }
            : undefined
      }
      testId="repair.desk.newServisan"
    />
  );
}
