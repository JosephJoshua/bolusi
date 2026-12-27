// One search over every place on the counter PC (Ctrl+K): servisan, customers, sales, items,
// orders and suppliers, grouped by where they live. Enter opens the first hit; a click opens any.
import { t } from '@bolusi/i18n';
import { Dialog, SearchField } from '@bolusi/ui-web';
import { LoaderCircle } from 'lucide-react';
import { useRef, useState } from 'react';

import { useEverywhereSearch, type SearchHit, type SearchSource } from '../everywhere.js';

export function EverywhereDialog({
  sources,
  onOpen,
  onClose,
  words,
  scanned,
}: {
  readonly sources: readonly SearchSource[];
  readonly onOpen: (hit: SearchHit) => void;
  readonly onClose: () => void;
  /** A scanned code that names no one record: searched at once. */
  readonly scanned?: string | undefined;
  /** Other words for a search that picks a record instead of opening it (a card in the chat). */
  readonly words?:
    { readonly title: string; readonly placeholder: string; readonly hint: string } | undefined;
}): React.JSX.Element {
  const [text, setText] = useState(scanned ?? '');
  const field = useRef<HTMLInputElement>(null);
  const found = useEverywhereSearch(sources, text);
  const first = found.status === 'ready' ? found.groups[0]?.hits[0] : undefined;
  const testId = 'everywhere';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={words?.title ?? t('core.everywhere.title')}
      closeLabel={t('core.action.close')}
      size="md"
      initialFocus={field}
      testId={testId}
    >
      <SearchField
        ref={field}
        value={text}
        onChange={setText}
        placeholder={words?.placeholder ?? t('core.everywhere.placeholder')}
        label={words?.title ?? t('core.everywhere.title')}
        clearLabel={t('core.action.clearSearch')}
        onPick={first === undefined ? undefined : () => onOpen(first)}
        autoFocus
        testId={`${testId}.field`}
      />
      <div className="mt-3 min-h-48">
        {found.status === 'idle' ? (
          <p className="py-4 text-body text-text-muted">
            {words?.hint ?? t('core.everywhere.hint')}
          </p>
        ) : found.status === 'searching' ? (
          <div className="flex justify-center py-6">
            <LoaderCircle aria-hidden className="size-5 animate-spin text-text-muted" />
          </div>
        ) : found.groups.length === 0 ? (
          <p className="py-4 text-body text-text-muted" data-testid={`${testId}.none`}>
            {t('core.everywhere.none', { text: text.trim() })}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {found.groups.map((group) => (
              <section key={group.key} data-testid={`${testId}.group.${group.key}`}>
                <h3 className="border-b border-border pb-1 text-small font-semibold text-text-muted">
                  {group.title}
                </h3>
                <ul className="divide-y divide-border">
                  {group.hits.map((hit) => (
                    <li key={`${hit.kind}:${hit.id}`}>
                      <button
                        type="button"
                        onClick={() => onOpen(hit)}
                        className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer flex-col rounded-md px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                        data-testid={`${testId}.hit.${hit.id}`}
                      >
                        <span className="text-body font-semibold text-text">{hit.title}</span>
                        {hit.detail === null ? null : (
                          <span className="text-small text-text-muted">{hit.detail}</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
