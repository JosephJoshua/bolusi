import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';

import { Tooltip } from './Tooltip.js';
import { usePortalHost } from './PortalHost.js';

export interface MenuItem {
  readonly key: string;
  readonly label: string;
  /** A second, muted line under the label. */
  readonly detail?: string | undefined;
  /** How many are in it, at the end of its line. */
  readonly count?: number | undefined;
  readonly icon?: LucideIcon | undefined;
  /** Keeps the icon's room without one, so the labels of a menu with one ticked item line up. */
  readonly inset?: boolean | undefined;
  readonly tone?: 'plain' | 'danger';
  readonly onSelect: () => void;
  /** What opens beside it, for the choices seldom made; `onSelect` is then not used. */
  readonly items?: readonly MenuItem[] | undefined;
  /** The field the choice goes on in: it has the cursor once the menu is gone. */
  readonly thenFocus?: RefObject<HTMLElement | null> | undefined;
  readonly disabled?: boolean;
  /** Draws a separator above this item. */
  readonly separated?: boolean;
  /** Names the group this item starts, above it. */
  readonly heading?: string | undefined;
  readonly testId?: string | undefined;
}

const PANEL =
  'z-50 max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin) overflow-y-auto rounded-sm border border-border bg-surface p-1 shadow-lg data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out';

/** A dropdown of actions under a trigger, such as the user menu. */
export function Menu({
  trigger,
  items,
  header,
  align = 'end',
  side = 'bottom',
  tooltip,
  open: asked = false,
  onOpenChange,
}: {
  readonly trigger: ReactNode;
  /** Names a trigger that shows only an icon or a face. */
  readonly tooltip?:
    { readonly label: string; readonly side: 'top' | 'right' | 'bottom' } | undefined;
  readonly items: readonly MenuItem[];
  readonly header?: ReactNode;
  readonly align?: 'start' | 'end';
  /** Beside the trigger, where opening under it would leave no room for the last item. */
  readonly side?: 'left' | 'right' | 'bottom';
  /** Opens it from elsewhere too (a right click on the row it is for); goes with `onOpenChange`. */
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}): React.JSX.Element {
  const portalHost = usePortalHost();
  const [pressed, setPressed] = useState(false);
  const open = pressed || asked;
  const setOpen = (next: boolean): void => {
    setPressed(next);
    onOpenChange?.(next);
  };
  // The open menu holds the focus, so a field chosen to go on in is focused as it closes.
  const goesTo = useRef<RefObject<HTMLElement | null> | undefined>(undefined);
  const drawn = (item: MenuItem): React.JSX.Element => {
    const look = clsx(
      'flex min-h-9 cursor-pointer select-none items-center gap-3 rounded-xs px-3 text-body outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-text-disabled',
      item.tone === 'danger'
        ? 'text-danger data-[highlighted]:bg-danger-bg'
        : 'text-text data-[highlighted]:bg-surface-alt',
    );
    const inside = (
      <>
        {item.icon !== undefined ? (
          <item.icon size={16} aria-hidden className="shrink-0" />
        ) : item.inset === true ? (
          <span className="w-4 shrink-0" />
        ) : null}
        {item.detail === undefined ? (
          item.label
        ) : (
          <span className="flex flex-col py-1.5">
            <span>{item.label}</span>
            <span className="text-small text-text-muted">{item.detail}</span>
          </span>
        )}
        {item.count === undefined ? null : (
          <span className="tabular ml-auto pl-4 text-small font-semibold text-text-muted">
            {item.count}
          </span>
        )}
      </>
    );
    return (
      <div key={item.key}>
        {item.separated === true ? <RadixMenu.Separator className="my-1 h-px bg-border" /> : null}
        {item.heading === undefined ? null : (
          <RadixMenu.Label className="px-3 pb-0.5 pt-1.5 text-small text-text-muted">
            {item.heading}
          </RadixMenu.Label>
        )}
        {item.items === undefined ? (
          <RadixMenu.Item
            disabled={item.disabled === true}
            onSelect={() => {
              goesTo.current = item.thenFocus;
              item.onSelect();
            }}
            data-testid={item.testId}
            className={look}
          >
            {inside}
          </RadixMenu.Item>
        ) : (
          <RadixMenu.Sub>
            <RadixMenu.SubTrigger data-testid={item.testId} className={look}>
              {inside}
              <ChevronRight size={16} aria-hidden className="ml-auto shrink-0 text-text-muted" />
            </RadixMenu.SubTrigger>
            <RadixMenu.Portal container={portalHost}>
              <RadixMenu.SubContent collisionPadding={8} className={clsx(PANEL, 'min-w-40')}>
                {item.items.map(drawn)}
              </RadixMenu.SubContent>
            </RadixMenu.Portal>
          </RadixMenu.Sub>
        )}
      </div>
    );
  };
  return (
    <RadixMenu.Root open={open} onOpenChange={setOpen}>
      {tooltip === undefined ? (
        <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      ) : (
        // Over an open menu it would take the menu's Escape.
        <Tooltip label={tooltip.label} side={tooltip.side} disabled={open}>
          <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
        </Tooltip>
      )}
      <RadixMenu.Portal container={portalHost}>
        <RadixMenu.Content
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            const field = goesTo.current?.current;
            goesTo.current = undefined;
            if (field !== undefined && field !== null) {
              event.preventDefault();
              field.focus();
              return;
            }
            // It fades out first: by then the choice may have put the cursor in a field, which keeps it.
            const { activeElement } = document;
            if (activeElement !== null && activeElement !== document.body) event.preventDefault();
          }}
          // Narrower beside its trigger, so that it fits there on a small window.
          className={clsx(PANEL, side === 'bottom' ? 'min-w-56' : 'min-w-40')}
        >
          {header === undefined ? null : (
            <RadixMenu.Label className="px-3 py-2">{header}</RadixMenu.Label>
          )}
          {items.map(drawn)}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
