import { holdLastWord } from '@bolusi/i18n';
// One line of data that may not fit, such as a long complaint in a table cell: cut with an ellipsis,
// and the whole text in a tooltip, offered only when something was actually cut off.
import * as RadixTooltip from '@radix-ui/react-tooltip';
import { clsx } from 'clsx';
import { useRef, useState, type ReactNode } from 'react';

import { usePortalHost } from './PortalHost.js';

export function OverflowText({
  text,
  lines = 1,
  className,
  testId,
  children,
}: {
  readonly text: string;
  /** The same text drawn with parts of it marked; `text` stays what the tooltip reads. */
  readonly children?: ReactNode;
  /**
   * Two lets a longer value (a reason, a servisan with its customer) wrap once before it is cut;
   * three is for one that says what to do.
   */
  readonly lines?: 1 | 2 | 3 | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const portalHost = usePortalHost();
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <RadixTooltip.Root
      open={open}
      onOpenChange={(next) => {
        const el = ref.current;
        setOpen(
          next &&
            el !== null &&
            (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight),
        );
      }}
    >
      <RadixTooltip.Trigger asChild>
        <span
          ref={ref}
          data-testid={testId}
          data-ellipsis="value"
          className={clsx(
            lines === 1 ? 'block truncate' : 'break-words',
            lines === 2 && 'line-clamp-2',
            lines === 3 && 'line-clamp-3',
            className,
          )}
        >
          {children ?? (lines === 1 ? text : holdLastWord(text))}
        </span>
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal container={portalHost}>
        <RadixTooltip.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 max-w-96 rounded-sm bg-text px-2 py-1 text-small break-words text-surface shadow-md data-[state=delayed-open]:animate-fade-in data-[state=instant-open]:animate-fade-in data-[state=closed]:animate-fade-out"
        >
          {text}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
