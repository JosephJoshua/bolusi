import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';

import { Tooltip } from './Tooltip.js';
import { usePortalHost } from './PortalHost.js';

export interface MenuItem {
  readonly key: string;
  readonly label: string;
  /** A second, muted line under the label. */
  readonly detail?: string | undefined;
  readonly icon?: LucideIcon | undefined;
  /** Keeps the icon's room without one, so the labels of a menu with one ticked item line up. */
  readonly inset?: boolean | undefined;
  readonly tone?: 'plain' | 'danger';
  readonly onSelect: () => void;
  /** The field the choice goes on in: it has the cursor once the menu is gone. */
  readonly thenFocus?: RefObject<HTMLElement | null> | undefined;
  readonly disabled?: boolean;
  /** Draws a separator above this item. */
  readonly separated?: boolean;
  readonly testId?: string | undefined;
}

/** A dropdown of actions under a trigger, such as the user menu. */
export function Menu({
  trigger,
  items,
  header,
  align = 'end',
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
          className="z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-56 origin-(--radix-dropdown-menu-content-transform-origin) overflow-y-auto rounded-sm border border-border bg-surface p-1 shadow-lg data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
        >
          {header === undefined ? null : (
            <RadixMenu.Label className="px-3 py-2">{header}</RadixMenu.Label>
          )}
          {items.map((item) => (
            <div key={item.key}>
              {item.separated === true ? (
                <RadixMenu.Separator className="my-1 h-px bg-border" />
              ) : null}
              <RadixMenu.Item
                disabled={item.disabled === true}
                onSelect={() => {
                  goesTo.current = item.thenFocus;
                  item.onSelect();
                }}
                data-testid={item.testId}
                className={clsx(
                  'flex min-h-9 cursor-pointer select-none items-center gap-3 rounded-xs px-3 text-body outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-text-disabled',
                  item.tone === 'danger'
                    ? 'text-danger data-[highlighted]:bg-danger-bg'
                    : 'text-text data-[highlighted]:bg-surface-alt',
                )}
              >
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
              </RadixMenu.Item>
            </div>
          ))}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
