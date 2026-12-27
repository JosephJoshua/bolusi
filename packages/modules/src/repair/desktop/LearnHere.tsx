/** On a page few open often: its lesson, one press away, until it is done or put away. */
import { t } from '@bolusi/i18n';
import { Banner, Button } from '@bolusi/ui-web';
import { GraduationCap } from 'lucide-react';

import { tn } from '../i18n.js';
import { useLearnHere } from '../learn-here.js';
import type { LearnPage } from '../learn-pages.js';

export function LearnHere({ page }: { readonly page: LearnPage }): React.JSX.Element | null {
  const here = useLearnHere(page);
  if (here === null) return null;
  return (
    <div data-testid="repair.learnHere">
      <Banner
        tone="info"
        icon={GraduationCap}
        message={tn('repair.practice.learnHere', { title: tn(here.lesson.title) })}
        action={
          <Button
            label={tn('repair.practice.begin')}
            variant="secondary"
            size="sm"
            onClick={here.open}
            data-testid="repair.learnHere.open"
          />
        }
        onDismiss={here.putAway}
        dismissLabel={t('core.action.close')}
      />
    </div>
  );
}
