// The photographed pages of a paper beside its form, over the page shown: one row however many there
// are, scrolled sideways (by the mouse wheel too) with the page shown brought into sight, and a way
// to photograph another that stays in view after it.
import { IconButton, Spinner } from '@bolusi/ui-web';
import { Camera, CircleAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { PaperPageStage } from '../paper-read.js';

export interface PageTab {
  readonly mediaId: string;
  readonly number: number;
  readonly stage: PaperPageStage;
}

export function PageTabs({
  pages,
  at,
  onAt,
  label,
  onTake,
  takeLabel,
  remove,
  testId,
}: {
  readonly pages: readonly PageTab[];
  /** The page shown, from 0. */
  readonly at: number;
  readonly onAt: (index: number) => void;
  readonly label: (number: number) => string;
  readonly onTake: () => void;
  readonly takeLabel: string;
  /** Taking the page shown away; absent where a page stays. */
  readonly remove?:
    | { readonly label: (number: number) => string; readonly onRemove: (index: number) => void }
    | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    if (el === null) return;
    // A mouse has no sideways wheel: its wheel scrolls the row while the pointer is over it.
    const onWheel = (event: WheelEvent): void => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        return;
      }
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useEffect(() => {
    row.current
      ?.querySelector('[aria-selected="true"]')
      ?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [at, pages.length]);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <div
        ref={row}
        role="tablist"
        data-scroll-x="row"
        className="flex min-w-0 items-center gap-1 overflow-x-auto pe-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)] [scrollbar-width:none]"
      >
        {pages.map((page, index) => {
          const on = index === at;
          const problem = page.stage !== 'read' && page.stage !== 'reading';
          return (
            <span key={page.mediaId} className="inline-flex shrink-0 items-center">
              <button
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onAt(index)}
                data-testid={`${testId}.page.${page.number}`}
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm px-2.5 text-small font-semibold ${
                  on
                    ? 'bg-surface-alt text-text shadow-[inset_0_0_0_1px_var(--b-border)]'
                    : 'text-text-muted hover:bg-surface-alt'
                }`}
              >
                {page.stage === 'reading' ? <Spinner size={14} /> : null}
                {problem ? <CircleAlert size={14} aria-hidden className="text-warning" /> : null}
                {label(page.number)}
              </button>
              {on && remove !== undefined ? (
                <IconButton
                  icon={X}
                  label={remove.label(page.number)}
                  size="sm"
                  onClick={() => remove.onRemove(index)}
                  data-testid={`${testId}.page.${page.number}.remove`}
                />
              ) : null}
            </span>
          );
        })}
      </div>
      <span className="shrink-0">
        <IconButton
          icon={Camera}
          label={takeLabel}
          size="sm"
          onClick={onTake}
          data-testid={`${testId}.add`}
        />
      </span>
    </div>
  );
}
