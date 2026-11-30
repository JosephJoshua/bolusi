// What the search-words page says about a row's problem, and who is offered the page.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { t } from '@bolusi/i18n';

import type { WordsRowProblem } from './editor.js';

/** The page is the main owner's: only they hold the right to change the business's words. */
export function managesSearchWords(port: {
  hasPermission(permissionId: string): boolean;
}): boolean {
  return port.hasPermission(PLATFORM_PERMISSION.manageSearchWords);
}

export function wordsProblemText(problem: WordsRowProblem): string {
  switch (problem.kind) {
    case 'tooFew':
      return t('platform.searchWords.problem.tooFew');
    case 'tooManyWords':
      return t('platform.searchWords.problem.tooManyWords', { member: problem.member });
    case 'tooLong':
      return t('platform.searchWords.problem.tooLong', { member: problem.member });
    case 'tooManyMembers':
      return t('platform.searchWords.problem.tooManyMembers');
  }
}
