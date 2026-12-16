/**
 * PricesSurface — the Harga section of the Servisan place: the price list and the form reached from
 * it, as local navigation like the parts list. While the form is open it publishes a `PlaceStep`, so
 * back closes it (through its discard confirm); on the list it publishes null and the tabs show.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { useDoneNote, type DiscardGuard, type PlaceStep } from '../../screen-kit/index.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import { usePriceGrades, usePriceTypes, type PriceStart } from '../price-list.js';
import { usePriceListReadOffered, usePriceReadList } from '../price-read-form.js';
import type { PriceAdjustFilter } from '../price-adjust.js';
import { PriceAdjustStep } from './PriceAdjustStep.js';
import { PriceForm } from './PriceForm.js';
import { PriceGapsStep } from './PriceGapsStep.js';
import { PriceMarginStep } from './PriceMarginStep.js';
import { PriceList } from './PriceList.js';
import { PriceReadStep } from './PriceReadStep.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'form'; readonly start: PriceStart }
  | { readonly kind: 'adjust'; readonly filter: PriceAdjustFilter }
  | { readonly kind: 'gaps' }
  | { readonly kind: 'read' }
  | { readonly kind: 'margin' };

export interface PricesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  /** The clock the margin check's half year of servisan is read back from. */
  readonly now: () => number;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function PricesSurface({
  chrome,
  place,
  now,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
}: PricesSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<View>({ kind: 'list' });
  // The list's search and repair type when it opened "Ubah harga", so it comes back to them.
  const [filter, setFilter] = useState<PriceAdjustFilter | undefined>(undefined);
  // A new form for each start: a copy is a new row, not the one it came from.
  const [formKey, setFormKey] = useState(0);
  // Said in a toast; kept on the list only where no toast host is drawn.
  const { note: notice, say: setNotice } = useDoneNote();
  // "Isi dari foto": what was read stays here while one line is completed in the form.
  const readOffered = usePriceListReadOffered();
  const readTypes = usePriceTypes('business');
  const readGrades = usePriceGrades();
  const read = usePriceReadList(readTypes, readGrades?.all ?? null);
  const [readKey, setReadKey] = useState<string | null>(null);
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  useEffect(() => {
    if (view.kind === 'list') {
      onRegisterPlaceStep?.(null);
      return;
    }
    const back = (): void => {
      const guard = guardRef.current;
      if (guard === null) setView({ kind: 'list' });
      else guard(() => setView({ kind: 'list' }));
    };
    onRegisterPlaceStep?.({ back, listBeside: false });
    return () => onRegisterPlaceStep?.(null);
  }, [view, onRegisterPlaceStep]);

  const openForm = (start: PriceStart): void => {
    setNotice(null);
    setFormKey((n) => n + 1);
    setView({ kind: 'form', start });
  };

  if (view.kind === 'adjust') {
    return (
      <PriceAdjustStep
        chrome={chrome}
        filter={view.filter}
        onDone={() => setView({ kind: 'list' })}
        onCancel={() => setView({ kind: 'list' })}
      />
    );
  }
  if (view.kind === 'margin') {
    return (
      <PriceMarginStep
        chrome={chrome}
        now={now}
        onDone={() => setView({ kind: 'list' })}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  }
  if (view.kind === 'gaps') {
    return (
      <PriceGapsStep
        chrome={chrome}
        onPick={(gap) => openForm({ kind: 'gap', gap })}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  }
  if (view.kind === 'read') {
    return (
      <PriceReadStep
        chrome={chrome}
        list={read}
        onOpen={(item) => {
          setReadKey(item.key);
          openForm({
            kind: 'read',
            draft: item.draft,
            note: item.note,
          });
        }}
        onSaved={(count, left) => {
          setNotice(tn('repair.prices.sheet.saved', { count }));
          if (left === 0) setView({ kind: 'list' });
        }}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  }
  if (view.kind === 'form') {
    return (
      <PriceForm
        key={formKey}
        chrome={chrome}
        start={view.start}
        onDone={(saved) => {
          setNotice(tn('repair.prices.saved', { price: saved }));
          // A price added from "Belum ada harga" goes back there for the next one.
          if (view.start.kind === 'read') {
            // The line completed by hand leaves the read list; the rest wait there.
            if (readKey !== null) read.drop(readKey);
            setView({ kind: 'read' });
          } else setView(view.start.kind === 'gap' ? { kind: 'gaps' } : { kind: 'list' });
        }}
        onRemoved={() => {
          setNotice(tn('repair.prices.removed'));
          setView({ kind: 'list' });
        }}
        onCopy={(row) => openForm({ kind: 'copy', row })}
        onCancel={() => setView(view.start.kind === 'read' ? { kind: 'read' } : { kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  return (
    <PriceList
      chrome={chrome}
      place={place}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      onOpenPrice={(row) => openForm({ kind: 'edit', row })}
      onAddPrice={() => openForm({ kind: 'new' })}
      onGaps={() => setView({ kind: 'gaps' })}
      onRead={readOffered ? () => setView({ kind: 'read' }) : undefined}
      readWaiting={read.waiting.length + read.ready.length}
      onMargin={() => setView({ kind: 'margin' })}
      onAdjust={(shown) => {
        setFilter(shown);
        setView({ kind: 'adjust', filter: shown });
      }}
      initialFilter={filter}
    />
  );
}
