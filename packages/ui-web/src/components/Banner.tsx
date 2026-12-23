import { holdLastWord } from '@bolusi/i18n';
import { clsx } from 'clsx';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Tooltip } from './Tooltip.js';

export type BannerTone = 'info' | 'success' | 'warning' | 'danger';

const TONE: Readonly<Record<BannerTone, string>> = {
  info: 'bg-info-bg text-info',
  success: 'bg-success-bg text-on-success-bg',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-on-danger-bg',
};
const ICON = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert };

/** A message about the page: what an action did, a refusal, or something to check. */
export function Banner({
  tone,
  icon,
  message,
  action,
  footer,
  onDismiss,
  dismissLabel,
  className,
}: {
  readonly tone: BannerTone;
  /** Replaces the tone's icon (a clock for something waiting). */
  readonly icon?: LucideIcon | undefined;
  readonly message: string;
  readonly action?: ReactNode;
  /** A quieter move about the message (taking a request back), on its own line under the words. */
  readonly footer?: ReactNode;
  readonly onDismiss?: (() => void) | undefined;
  readonly dismissLabel?: string | undefined;
  readonly className?: string | undefined;
}): React.JSX.Element {
  const Icon = icon ?? ICON[tone];
  // The button goes under the words where beside them it would squeeze them into a narrow column.
  const words = (
    <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-3">
      <p className={clsx('min-w-0', message.length > 60 ? 'flex-[1_1_18rem]' : 'flex-[1_1_12rem]')}>
        {holdLastWord(message)}
      </p>
      {action === undefined || action === null ? null : (
        // A compact button is taller than a line: the padding takes the rest, so the icon, the first
        // line and the button stand level.
        <div className="-my-1">{action}</div>
      )}
    </div>
  );
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={clsx(
        'flex items-start gap-3 rounded-sm px-4 py-3 text-body',
        TONE[tone],
        className,
      )}
    >
      <Icon size={20} aria-hidden className="mt-px shrink-0" />
      {footer === undefined || footer === null ? (
        words
      ) : (
        <div className="min-w-0 flex-1">
          {words}
          <div className="mt-1 flex">{footer}</div>
        </div>
      )}
      {onDismiss === undefined ? null : (
        <Tooltip label={dismissLabel ?? ''} disabled={dismissLabel === undefined}>
          <button
            type="button"
            aria-label={dismissLabel}
            onClick={onDismiss}
            className="-my-1 -mr-2 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-black/5"
          >
            <X size={16} aria-hidden />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
