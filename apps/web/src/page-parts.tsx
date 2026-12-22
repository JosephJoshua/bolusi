// What the customer's own pages are built from (a reseller's order page, a store's booking page): one
// narrow column, one big button for the step that leads, and the states a page can be in.
import { BrandMark, Spinner, StatePanel } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { CheckCircle2, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Column({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-[520px] flex-col gap-5 px-4 pb-6 pt-5">
      {children}
    </main>
  );
}

export function Missing({
  icon,
  title,
  hint,
  action,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly hint: string;
  readonly action?: ReactNode;
}): React.JSX.Element {
  return (
    <Column>
      <StatePanel icon={icon} title={title} hint={hint} action={action} />
      <footer className="mt-auto flex justify-center pt-6">
        <BrandMark variant="wordmark" size={16} />
      </footer>
    </Column>
  );
}

/** A big filled button for the one step that leads a view. */
export function BigButton({
  label,
  icon: Icon,
  busy = false,
  trailing,
  className,
  ...rest
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly busy?: boolean;
  readonly trailing?: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      className={clsx(
        'flex min-h-14 w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-primary px-4 py-2 text-left text-on-primary',
        'shadow-sm transition-[transform,background-color] duration-150 ease-out',
        'hover:bg-primary-pressed active:scale-[0.98] active:bg-primary-pressed',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        'disabled:opacity-60',
        className,
      )}
      {...rest}
    >
      <span
        className={clsx(
          'flex flex-1 items-center gap-3',
          trailing === undefined ? 'min-w-0' : 'min-w-[9rem] whitespace-nowrap',
        )}
      >
        {busy ? <Spinner size={22} /> : <Icon size={24} aria-hidden className="shrink-0" />}
        <span className="text-heading font-semibold">{label}</span>
      </span>
      {trailing === undefined ? null : <span className="ml-auto">{trailing}</span>}
    </button>
  );
}

/** A message the customer should see now: it rises in at the top of the view. */
export function Notice({
  tone,
  message,
}: {
  readonly tone: 'success' | 'warning';
  readonly message: string;
}): React.JSX.Element {
  return (
    <p
      role="status"
      className={clsx(
        'flex animate-rise-in items-start gap-2 rounded-md p-3 text-body font-semibold',
        tone === 'success' ? 'bg-success-bg text-on-success-bg' : 'bg-warning-bg text-text',
      )}
    >
      {tone === 'success' ? (
        <CheckCircle2 size={20} aria-hidden className="mt-0.5 shrink-0" />
      ) : (
        <TriangleAlert size={20} aria-hidden className="mt-0.5 shrink-0 text-warning" />
      )}
      {message}
    </p>
  );
}

/** 128 random bits as hex, naming one request so that sending it again makes nothing twice. */
export function newRequestKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
