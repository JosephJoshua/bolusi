// What the search in Pengaturan found, in place of the list of pages: each page with what it is for
// under its name, so a page found by what it holds ("batas") shows the words that matched.
import clsx from 'clsx';

export interface FoundGroup<T extends string> {
  readonly key: string;
  readonly title: string | null;
  readonly items: readonly {
    readonly value: T;
    readonly label: string;
    /** What the page is for; empty when its name says it all. */
    readonly about: string;
  }[];
}

export function SettingsFound<T extends string>({
  groups,
  value,
  onOpen,
  label,
  testId,
}: {
  readonly groups: readonly FoundGroup<T>[];
  /** The page that is open. */
  readonly value: T | null;
  readonly onOpen: (page: T) => void;
  /** The list's accessible name. */
  readonly label: string;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <nav aria-label={label} data-testid={testId} className="flex flex-col gap-5">
      {groups.map((group) => (
        <div key={group.key} className="flex flex-col gap-1">
          {group.title === null ? null : (
            <p className="px-3 pb-1 text-small font-semibold text-text-muted">{group.title}</p>
          )}
          {group.items.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-current={item.value === value ? 'page' : undefined}
              onClick={() => onOpen(item.value)}
              data-testid={`${testId}.${item.value}`}
              className={clsx(
                'flex min-h-9 cursor-pointer flex-col justify-center gap-0.5 rounded-sm px-3 py-1.5 text-left leading-snug transition-colors',
                item.value === value ? 'bg-info-bg text-info' : 'text-text hover:bg-surface-alt',
              )}
            >
              <span className="break-words text-body font-semibold">{item.label}</span>
              {item.about === '' ? null : (
                <span
                  className={clsx(
                    'break-words text-small',
                    item.value === value ? 'text-info' : 'text-text-muted',
                  )}
                >
                  {item.about}
                </span>
              )}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}
