// The title bar's search over every place (Ctrl+K): the sources are the places this person sees
// here, and a hit opens where its record lives through the Counter's own openers.
import { t } from '@bolusi/i18n';
import { EverywhereDialog, overlayOpen } from '@bolusi/modules/repair/desktop';
import type { SearchHit, SearchSource } from '@bolusi/modules/screen-kit';
import { Tooltip } from '@bolusi/ui-web';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';

import { BAR_CONTROL } from './TitleBar.js';

export function EverywhereControl({
  sources,
  onOpen,
}: {
  readonly sources: readonly SearchSource[];
  readonly onOpen: (hit: SearchHit) => void;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  const searches = sources.length > 0;
  useEffect(() => {
    if (!searches) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (overlayOpen()) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [searches]);
  if (!searches) return null;
  const label = t('core.everywhere.shortcut');
  return (
    <>
      <Tooltip label={label} side="bottom">
        <button
          type="button"
          aria-label={label}
          onClick={() => setOpen(true)}
          data-testid="desktop.everywhere"
          className={BAR_CONTROL}
        >
          <Search size={16} aria-hidden className="shrink-0" />
        </button>
      </Tooltip>
      {open ? (
        <EverywhereDialog
          sources={sources}
          onClose={() => setOpen(false)}
          onOpen={(hit) => {
            setOpen(false);
            onOpen(hit);
          }}
        />
      ) : null}
    </>
  );
}
