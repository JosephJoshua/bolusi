// The title bar's search over every place (Ctrl+K): the sources are the places this person sees
// here, and a hit opens where its record lives through the Counter's own openers. A code scanned on
// a page that takes no scans is searched here too: a barcode opens its item, a struk its sale,
// a slip its servisan.
import { t } from '@bolusi/i18n';
import { EverywhereDialog, overlayOpen, useScanner } from '@bolusi/modules/repair/desktop';
import { hitByCode, type SearchHit, type SearchSource } from '@bolusi/modules/screen-kit';
import { Tooltip } from '@bolusi/ui-web';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { BAR_CONTROL } from './TitleBar.js';

/** The title bar has no field of its own to scan into. */
const NOWHERE = { current: null };

export function EverywhereControl({
  sources,
  onOpen,
}: {
  readonly sources: readonly SearchSource[];
  readonly onOpen: (hit: SearchHit) => void;
}): React.JSX.Element | null {
  // What it opened with: nothing yet, or a scanned code. Null while closed.
  const [open, setOpen] = useState<{ readonly scanned?: string } | null>(null);
  const searches = sources.length > 0;
  useEffect(() => {
    if (!searches) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (overlayOpen()) return;
      event.preventDefault();
      setOpen({});
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [searches]);
  const scans = useRef(0);
  useScanner({
    fallback: true,
    page: NOWHERE,
    search: NOWHERE,
    onScan: (code) => {
      if (!searches) return;
      scans.current += 1;
      const scan = scans.current;
      void hitByCode(sources, code).then((hit) => {
        // Meanwhile another code was scanned, or a dialog opened over the page.
        if (scan !== scans.current || overlayOpen()) return;
        if (hit === null) setOpen({ scanned: code });
        else onOpen(hit);
      });
    },
  });
  if (!searches) return null;
  const label = t('core.everywhere.shortcut');
  return (
    <>
      <Tooltip label={label} side="bottom">
        <button
          type="button"
          aria-label={label}
          onClick={() => setOpen({})}
          data-testid="desktop.everywhere"
          className={BAR_CONTROL}
        >
          <Search size={16} aria-hidden className="shrink-0" />
        </button>
      </Tooltip>
      {open === null ? null : (
        <EverywhereDialog
          scanned={open.scanned}
          sources={sources}
          onClose={() => setOpen(null)}
          onOpen={(hit) => {
            setOpen(null);
            onOpen(hit);
          }}
        />
      )}
    </>
  );
}
