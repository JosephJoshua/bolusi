// A choice from a long list, made in place: a quiet button that shows what is picked and opens a
// search with the options under it, such as the ordered part a nota line is. Arrow keys move through
// the found options and Enter takes one, so a table can be gone through without the mouse.
import * as RadixPopover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { Check, ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';

import { SearchField } from './SearchField.js';
import { usePortalHost } from './PortalHost.js';

export interface PickButtonOption {
  readonly value: string;
  readonly label: string;
  /** A second, quieter line, such as where the option is already used. */
  readonly detail?: string | undefined;
}

export function PickButton({
  options,
  value,
  onChange,
  placeholder,
  label,
  searchPlaceholder,
  clearLabel,
  find,
  muted = false,
  attention = false,
  quiet = false,
  field = false,
  noMatches,
  testId,
}: {
  readonly options: readonly PickButtonOption[];
  readonly value: string | null;
  readonly onChange: (value: string) => void;
  /** Shown on the button while nothing is picked. */
  readonly placeholder: string;
  /** The accessible name of the button and its search. */
  readonly label: string;
  readonly searchPlaceholder: string;
  readonly clearLabel: string;
  /** The options a search finds, best first; by default the ones whose label holds the text. */
  readonly find?: ((text: string) => readonly PickButtonOption[]) | undefined;
  /** The pick is a quiet one, such as "none": drawn in the muted colour. */
  readonly muted?: boolean | undefined;
  /** Nothing is picked and something should be: the placeholder is drawn as the thing to do. */
  readonly attention?: boolean | undefined;
  /**
   * One of many down a table: its arrow shows only under the pointer or focus, so a column of
   * them reads as values, not as a form.
   */
  readonly quiet?: boolean | undefined;
  /** An answer of a form: drawn as its other fields are, and its list as wide as it. */
  readonly field?: boolean | undefined;
  /** What the list says when the search finds nothing. */
  readonly noMatches?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const portalHost = usePortalHost();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const found = useMemo(() => {
    const query = text.trim().toLowerCase();
    if (query === '') return options;
    return find?.(text) ?? options.filter((one) => one.label.toLowerCase().includes(query));
  }, [find, options, text]);
  const picked = options.find((one) => one.value === value);
  const take = (one: PickButtonOption | undefined): void => {
    if (one === undefined) return;
    onChange(one.value);
    setOpen(false);
  };

  return (
    <RadixPopover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setText('');
        setAt(0);
      }}
    >
      <RadixPopover.Trigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${picked?.label ?? placeholder}`}
          // A form's field says by its name whether it is answered.
          data-testid={
            testId !== undefined && field
              ? `${testId}.${picked === undefined ? 'open' : 'picked'}`
              : testId
          }
          className={clsx(
            'group flex w-full cursor-pointer items-center gap-2 rounded-sm text-left text-body',
            field
              ? 'min-h-10 border border-border bg-surface px-3 py-2 transition-colors hover:bg-surface-alt focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25'
              : 'min-h-9 px-2 py-1 hover:bg-surface hover:shadow-[inset_0_0_0_1px_var(--b-border)] focus-visible:shadow-[inset_0_0_0_2px_var(--b-primary)] focus-visible:outline-none',
            attention
              ? 'font-semibold text-warning'
              : picked === undefined || muted
                ? 'text-text-muted'
                : 'text-text',
          )}
        >
          {/* A long name wraps: it is compared with what stands beside it. */}
          <span className="min-w-0 flex-1 break-words">{picked?.label ?? placeholder}</span>
          <ChevronDown
            size={16}
            aria-hidden
            className={clsx(
              'shrink-0 text-text-muted',
              quiet && !open
                ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                : null,
            )}
          />
        </button>
      </RadixPopover.Trigger>
      <RadixPopover.Portal container={portalHost}>
        <RadixPopover.Content
          align="start"
          sideOffset={4}
          collisionPadding={16}
          className={clsx(
            'z-50 flex max-h-[min(420px,var(--radix-popover-content-available-height))] flex-col gap-1 rounded-sm border border-border bg-surface p-2 shadow-lg data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out',
            field ? 'w-(--radix-popover-trigger-width)' : 'w-[min(420px,calc(100vw-32px))]',
          )}
          data-testid={testId === undefined ? undefined : `${testId}.popover`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setAt((now) => Math.min(now + 1, found.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setAt((now) => Math.max(now - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              take(found[at]);
            }
          }}
        >
          <SearchField
            value={text}
            onChange={(next) => {
              setText(next);
              setAt(0);
            }}
            placeholder={searchPlaceholder}
            label={label}
            clearLabel={clearLabel}
            autoFocus
            testId={testId === undefined ? undefined : `${testId}.search`}
          />
          {found.length === 0 && noMatches !== undefined ? (
            <p
              className="px-2 py-1.5 text-body text-text-muted"
              data-testid={testId === undefined ? undefined : `${testId}.noMatches`}
            >
              {noMatches}
            </p>
          ) : null}
          <ul role="listbox" aria-label={label} className="min-h-0 overflow-y-auto">
            {found.map((one, index) => (
              <li key={one.value} role="option" aria-selected={one.value === value}>
                <button
                  type="button"
                  onClick={() => take(one)}
                  onMouseMove={() => setAt(index)}
                  data-testid={
                    testId === undefined
                      ? undefined
                      : field
                        ? `${testId}.${one.value}`
                        : `${testId}.option.${index}`
                  }
                  className={clsx(
                    'flex w-full cursor-pointer items-start gap-2 rounded-xs px-2 py-1.5 text-left',
                    index === at ? 'bg-surface-alt' : null,
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-body text-text">{one.label}</span>
                    {one.detail === undefined ? null : (
                      <span className="text-small text-text-muted">{one.detail}</span>
                    )}
                  </span>
                  {one.value === value ? (
                    <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
