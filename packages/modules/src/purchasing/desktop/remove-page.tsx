// Taking a photographed nota page away on the counter PC: what was read off it, and what the person
// checked there, goes with it, so it asks first.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { removePageCopy, type NotaPageStage } from '../receive-form.js';

interface Page {
  readonly mediaId: string;
  readonly number: number;
  readonly stage: NotaPageStage;
}

export function useRemovePage(
  remove: (mediaId: string) => void,
  testId: string,
): { readonly ask: (page: Page) => void; readonly dialog: React.JSX.Element | null } {
  const [page, setPage] = useState<Page | null>(null);
  const copy = page === null ? null : removePageCopy(page);
  return {
    ask: (asked) => (removePageCopy(asked) === null ? remove(asked.mediaId) : setPage(asked)),
    dialog:
      page === null || copy === null ? null : (
        <ConfirmDialog
          open
          destructive
          title={copy.title}
          message={copy.message}
          confirmLabel={copy.confirm}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          onConfirm={() => {
            remove(page.mediaId);
            setPage(null);
          }}
          onCancel={() => setPage(null)}
          testId={`${testId}.removePage`}
        />
      ),
  };
}
