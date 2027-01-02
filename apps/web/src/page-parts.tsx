// What the customer's own pages are built from: one narrow column, one big button for the step that
// leads, and the states a page can be in.
import { t } from '@bolusi/i18n';
import { tn } from '@bolusi/modules/repair/customer-page';
import { BrandMark, Button, Skeleton, Spinner, StatePanel } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { CheckCircle2, CloudOff, TriangleAlert, WifiOff, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export function Column({
  children,
  grow = false,
}: {
  readonly children: ReactNode;
  /** Fill what a bar below it leaves (in a full-height column) rather than the screen. */
  readonly grow?: boolean;
}): React.JSX.Element {
  return (
    <main
      className={clsx(
        'mx-auto flex w-full max-w-[520px] flex-col gap-6 px-4 pb-6 pt-6',
        grow ? 'flex-1' : 'min-h-full',
      )}
    >
      {children}
    </main>
  );
}

/** Whose page this is, over everything else on it. */
export function StoreName({ name }: { readonly name: string }): React.JSX.Element {
  return <p className="break-words text-heading font-semibold text-text">{name}</p>;
}

/** Grey blocks where the page will stand, and a word for a slow line. */
export function Loading(): React.JSX.Element {
  return (
    <Column>
      <div aria-busy className="flex flex-col gap-2">
        <Skeleton className="h-7 w-52" />
        <p role="status" className="text-body text-text-muted">
          {t('core.status.loading')}
        </p>
      </div>
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-28 w-full" />
    </Column>
  );
}

export function Missing({
  icon,
  title,
  hint,
  action,
  storeName,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly hint: string;
  /** Set when the store is known though its page has nothing to offer now. */
  readonly storeName?: string;
  readonly action?: ReactNode;
}): React.JSX.Element {
  return (
    <Column>
      {storeName === undefined ? null : <StoreName name={storeName} />}
      <StatePanel icon={icon} title={title} hint={hint} action={action} />
      <footer className="mt-auto flex justify-center pt-6">
        <BrandMark variant="wordmark" size={16} />
      </footer>
    </Column>
  );
}

/** A page that did not come: the line to check, or a fault of ours to wait out, and a way to ask again. */
export function Failed({
  server,
  busy,
  onRetry,
}: {
  /** The server answered, but not with the page. */
  readonly server: boolean;
  readonly busy: boolean;
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <Missing
      icon={server ? CloudOff : WifiOff}
      title={tn('repair.customerPage.error.title')}
      hint={tn(server ? 'repair.customerPage.error.server' : 'repair.customerPage.error.hint')}
      action={
        <Button
          variant="primary"
          size="lg"
          label={tn('repair.customerPage.error.retry')}
          busy={busy}
          onClick={onRetry}
        />
      }
    />
  );
}

/** The mark over what was sent, the same on every page. */
export function SentMark(): React.JSX.Element {
  return (
    <span className="flex size-24 animate-pop-in items-center justify-center rounded-full bg-success-bg">
      <CheckCircle2 size={56} aria-hidden className="text-success" />
    </span>
  );
}

/** A big button for the one step that leads a view: filled, unless another leads there now. */
export function BigButton({
  label,
  icon: Icon,
  busy = false,
  quiet = false,
  trailing,
  className,
  ...rest
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly busy?: boolean;
  readonly quiet?: boolean;
  readonly trailing?: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      className={clsx(
        'flex min-h-14 w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-4 py-2 text-left',
        quiet
          ? 'border border-border bg-surface text-text hover:bg-surface-alt'
          : 'bg-primary text-on-primary shadow-sm hover:bg-primary-pressed active:bg-primary-pressed',
        'transition-[transform,background-color] duration-150 ease-out',
        'active:scale-[0.98]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        'disabled:opacity-60',
        className,
      )}
      {...rest}
    >
      <span
        className={clsx(
          'flex flex-1 items-center gap-3',
          // Words too long for one line with the amount put it under them, never over them.
          trailing === undefined ? 'min-w-0 justify-center' : 'min-w-max whitespace-nowrap',
        )}
      >
        {busy ? <Spinner size={22} /> : <Icon size={24} aria-hidden className="shrink-0" />}
        <span className="text-heading font-semibold">{label}</span>
      </span>
      {trailing === undefined ? null : <span className="ml-auto">{trailing}</span>}
    </button>
  );
}

/** What an answer or a send came to. It brings itself into sight, wherever the button pressed was. */
export function Notice({
  tone,
  message,
}: {
  readonly tone: 'success' | 'warning';
  readonly message: string;
}): React.JSX.Element {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  return (
    <p
      ref={box}
      role="status"
      className={clsx(
        'flex scroll-mb-24 scroll-mt-4 animate-rise-in items-start gap-2 rounded-md p-3 text-body font-semibold',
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
