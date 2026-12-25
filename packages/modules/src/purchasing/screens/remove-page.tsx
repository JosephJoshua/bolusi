/**
 * Taking a photographed nota page away on the phone: what was read off it, and what the person
 * checked there, goes with it, so it asks first.
 */
import { t } from '@bolusi/i18n';
import { ConfirmSheet } from '@bolusi/ui';
import { useState } from 'react';

import { removePageCopy, type NotaPageStage } from '../receive-form.js';

export interface RemovedPage {
  readonly mediaId: string;
  readonly number: number;
  readonly stage: NotaPageStage;
}

export function useRemovePage(
  remove: (mediaId: string) => void,
  testID: string,
): { readonly ask: (page: RemovedPage) => void; readonly sheet: React.JSX.Element | null } {
  const [page, setPage] = useState<RemovedPage | null>(null);
  const copy = page === null ? null : removePageCopy(page);
  return {
    ask: (asked) => (removePageCopy(asked) === null ? remove(asked.mediaId) : setPage(asked)),
    sheet:
      page === null || copy === null ? null : (
        <ConfirmSheet
          title={copy.title}
          message={copy.message}
          confirmLabel={copy.confirm}
          onConfirm={() => {
            remove(page.mediaId);
            setPage(null);
          }}
          cancelLabel={t('core.action.back')}
          onCancel={() => setPage(null)}
          testID={`${testID}.removePage`}
        />
      ),
  };
}
