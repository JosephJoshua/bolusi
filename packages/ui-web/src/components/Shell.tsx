// The desktop frame: a sidebar of sections with the store and the signed-in person, and the page.
import { clsx } from 'clsx';
import {
  ArrowLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

import { IconButton } from './IconButton.js';
import { Tooltip } from './Tooltip.js';

export interface NavItem {
  readonly key: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly shortcut?: string | undefined;
  /** How many things wait there (unread chats), drawn as a count on the row. */
  readonly count?: number | undefined;
  /** The count in words, read aloud: required with `count`. */
  readonly countLabel?: string | undefined;
}

/**
 * A place with more than one section (Barang: Stok and Belanja). Only the place on show unfolds its
 * sections; any other is one row that opens its first section, so the sidebar lists places and
 * fits a short window without scrolling.
 */
export interface NavGroup {
  readonly key: string;
  readonly label: string;
  /** The place's own mark on its folded row; its first section's when left out. */
  readonly icon?: LucideIcon | undefined;
  readonly items: readonly NavItem[];
}

function isGroup(entry: NavItem | NavGroup): entry is NavGroup {
  return 'items' in entry;
}

/** What waits in any section of a folded place, so a count is never hidden by the fold. */
function foldedCount(items: readonly NavItem[]): Pick<NavItem, 'count' | 'countLabel'> {
  const waiting = items.filter((item) => item.count !== undefined);
  if (waiting.length === 0) return { count: undefined, countLabel: undefined };
  return {
    count: waiting.reduce((sum, item) => sum + (item.count ?? 0), 0),
    countLabel: waiting.flatMap((item) => item.countLabel ?? []).join(', '),
  };
}

export function AppShell({
  titleBar,
  sidebar,
  collapsed = false,
  pageKey,
  children,
  testId,
}: {
  /** The window's own title bar across the top, on the desktop app. */
  readonly titleBar?: ReactNode;
  readonly sidebar: ReactNode;
  /** The sidebar shows icons only, leaving the page the room. */
  readonly collapsed?: boolean;
  /** Names the page on show; a new page rises into place instead of snapping in. */
  readonly pageKey?: string | undefined;
  readonly children: ReactNode;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  // A double click whose first click opened something must not press the button that came up under
  // the pointer: in a narrow window an opened record covers the row with its own actions.
  const first = useRef<Element | null>(null);
  const onClickCapture = (event: MouseEvent<HTMLElement>): void => {
    const target = event.target as Element;
    const button = target.closest('button');
    if (event.detail <= 1) first.current = button ?? target;
    else if (button !== null && button !== first.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const shell = (
    <div
      onClickCapture={onClickCapture}
      data-testid={testId}
      data-sidebar={collapsed ? 'collapsed' : 'expanded'}
      className={clsx(
        'grid min-h-0 flex-1 bg-surface transition-[grid-template-columns] duration-200 ease-out motion-reduce:transition-none',
        titleBar === undefined && 'h-full',
        collapsed ? 'grid-cols-[64px_minmax(0,1fr)]' : 'grid-cols-[232px_minmax(0,1fr)]',
      )}
    >
      {sidebar}
      <main className="flex min-h-0 min-w-0 flex-col">
        {pageKey === undefined ? (
          children
        ) : (
          <div key={pageKey} className="flex min-h-0 min-w-0 flex-1 animate-rise-in flex-col">
            {children}
          </div>
        )}
      </main>
    </div>
  );
  if (titleBar === undefined) return shell;
  return (
    <div className="flex h-full flex-col">
      {titleBar}
      {shell}
    </div>
  );
}

/**
 * The app's sections down the left, optionally with the store at the top and the signed-in person at
 * the bottom. Collapsed, it keeps only icons, each named in a tooltip; Ctrl+B switches it, and so
 * does the toggle, drawn here when `toggleLabels` is given or wherever the app puts `SidebarToggle`.
 */
export function Sidebar({
  header,
  nav,
  footer,
  label,
  collapsed = false,
  onToggle,
  toggleLabels,
}: {
  /** The store as shown in each state: its name, or a mark that fits the icon rail. */
  readonly header?: ((collapsed: boolean) => ReactNode) | undefined;
  readonly nav: readonly (NavItem | NavGroup)[];
  readonly footer?: ((collapsed: boolean) => ReactNode) | undefined;
  readonly label: string;
  readonly collapsed?: boolean;
  readonly onToggle?: (() => void) | undefined;
  readonly toggleLabels?: SidebarToggleLabels | undefined;
}): React.JSX.Element {
  // Alt+1 to Alt+9 open the places in the order they are listed, so the counter moves from
  // Servisan to Jual without the mouse. Each place's tooltip names its key.
  const places = nav.map((entry) => (isGroup(entry) ? entry.items[0] : entry));
  const placeKey = (index: number): string | undefined =>
    index < 9 ? `Alt+${String(index + 1)}` : undefined;
  const openPlace = useRef(places);
  openPlace.current = places;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!/^Digit[1-9]$/.test(event.code)) return;
      const index = Number(event.code.slice('Digit'.length)) - 1;
      // A dialog owns the keyboard while it is up.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]') !== null) return;
      const place = openPlace.current[index];
      if (place === undefined) return;
      event.preventDefault();
      place.onSelect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (onToggle === undefined) return;
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onToggle]);

  // A folded place's row gives way to the place's sections; opened from the keyboard, the keyboard
  // stays on the section now open.
  const list = useRef<HTMLElement>(null);
  const unfolded = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (unfolded.current === null || unfolded.current.isConnected) return;
    unfolded.current = null;
    // A page that takes the keyboard itself, such as its search, keeps it.
    if (document.activeElement !== document.body) return;
    list.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  });

  const toggle =
    onToggle === undefined || toggleLabels === undefined ? null : (
      <SidebarToggle
        collapsed={collapsed}
        onToggle={onToggle}
        labels={toggleLabels}
        tooltipSide="right"
      />
    );
  return (
    <aside
      className="flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-border bg-surface-alt"
      data-testid="nav.sidebar"
    >
      {header === undefined && toggle === null ? null : (
        <div
          className={clsx(
            'flex pb-3 pt-4',
            collapsed ? 'flex-col items-center gap-2 px-2' : 'items-center gap-2 pl-4 pr-3',
          )}
        >
          <div className={clsx('min-w-0', !collapsed && 'flex-1')}>{header?.(collapsed)}</div>
          {toggle}
        </div>
      )}
      <nav
        ref={list}
        aria-label={label}
        className={clsx(
          // The icon rail is denser, so most places fit a short window (1024×520) as they are; when
          // more do not, the list scrolls rather than cutting the last ones off.
          // An item scrolled into sight (the active one, or focus) keeps the list's padding below.
          'flex min-h-0 flex-1 scroll-py-2 flex-col overflow-y-auto pb-2',
          collapsed ? 'gap-0.5 px-2' : 'gap-1 px-3',
          header === undefined && toggle === null && 'pt-3',
        )}
      >
        {nav.map((entry, index) => {
          if (!isGroup(entry)) {
            return (
              <SidebarItem
                key={entry.key}
                item={{ ...entry, shortcut: entry.shortcut ?? placeKey(index) }}
                collapsed={collapsed}
              />
            );
          }
          const first = entry.items[0];
          if (first === undefined) return null;
          const Icon = entry.icon ?? first.icon;
          // A folded place is one row that does what its first section does, so it answers to
          // that section's name in tests and opens the place where the phone's tab would.
          if (!entry.items.some((item) => item.active)) {
            return (
              <SidebarItem
                key={entry.key}
                item={{
                  ...first,
                  label: entry.label,
                  icon: Icon,
                  active: false,
                  shortcut: placeKey(index),
                  ...foldedCount(entry.items),
                }}
                collapsed={collapsed}
                expanded={false}
                onKeyOpen={(row) => {
                  unfolded.current = row;
                }}
              />
            );
          }
          // A place named after its first section ("Jual") is that section: its own row opens it and
          // is marked while it is on show, so no name stands twice.
          const home = !collapsed && first.label === entry.label;
          const sections = home ? entry.items.slice(1) : entry.items;
          return (
            <div
              key={entry.key}
              role="group"
              aria-label={entry.label}
              className="flex flex-col gap-0.5"
            >
              {collapsed ? (
                <hr className="mx-2 my-1 border-border" />
              ) : home ? (
                <SidebarItem item={{ ...first, icon: Icon, shortcut: placeKey(index) }} open />
              ) : (
                <p
                  className="flex min-h-10 items-center gap-3 px-3 py-2 text-body font-semibold text-text"
                  data-testid={`nav.place.${entry.key}`}
                >
                  <Icon size={18} aria-hidden className="shrink-0" />
                  <span className="flex-1 break-words leading-tight">{entry.label}</span>
                </p>
              )}
              <div
                className={clsx(
                  'flex flex-col gap-0.5',
                  // On the icon rail the open place's sections share a tint, so they read as one
                  // place apart from the single icons of the others.
                  collapsed
                    ? 'rounded-sm bg-black/5 py-0.5'
                    : 'ml-[21px] border-l border-border pl-2',
                )}
              >
                {sections.map((item) => (
                  <SidebarItem key={item.key} item={item} collapsed={collapsed} nested />
                ))}
              </div>
              {collapsed ? <hr className="mx-2 my-1 border-border" /> : null}
            </div>
          );
        })}
      </nav>
      {footer === undefined ? null : (
        <div className={clsx('border-t border-border', collapsed ? 'p-2' : 'p-3')}>
          {footer(collapsed)}
        </div>
      )}
    </aside>
  );
}

function SidebarItem({
  item,
  collapsed = false,
  nested = false,
  open = false,
  expanded,
  onKeyOpen,
}: {
  readonly item: NavItem;
  readonly collapsed?: boolean;
  /** A section under its open place: no mark of its own when the sidebar is open. */
  readonly nested?: boolean;
  /** The row of the place on show, over its sections. */
  readonly open?: boolean;
  /** A place's folded row. */
  readonly expanded?: boolean | undefined;
  /** Runs before the item opens from the keyboard. */
  readonly onKeyOpen?: ((row: HTMLElement) => void) | undefined;
}): React.JSX.Element {
  return (
    <Tooltip
      label={item.label}
      shortcut={item.shortcut}
      side="right"
      disabled={!collapsed && item.shortcut === undefined}
    >
      <button
        type="button"
        aria-current={item.active ? 'page' : undefined}
        aria-label={
          collapsed
            ? item.countLabel === undefined
              ? item.label
              : `${item.label}, ${item.countLabel}`
            : undefined
        }
        aria-expanded={expanded}
        onClick={(event) => {
          // A click with no presses counted came from Enter or the space bar.
          if (event.detail === 0) onKeyOpen?.(event.currentTarget);
          item.onSelect();
        }}
        data-testid={`nav.${item.key}`}
        className={clsx(
          'relative flex cursor-pointer items-center gap-3 rounded-sm text-body font-semibold transition-colors',
          collapsed
            ? 'min-h-8 justify-center py-1'
            : nested
              ? 'min-h-9 px-3 py-1.5'
              : 'min-h-10 px-3 py-2',
          item.active
            ? 'bg-surface text-primary shadow-sm'
            : open
              ? 'text-text hover:bg-black/5'
              : 'text-text-muted hover:bg-black/5 hover:text-text',
        )}
      >
        {nested && !collapsed ? null : <item.icon size={18} aria-hidden className="shrink-0" />}
        {collapsed ? null : (
          <span className="flex-1 break-words text-left leading-tight">{item.label}</span>
        )}
        {item.count === undefined ? null : (
          <span
            aria-label={item.countLabel}
            data-testid={`nav.${item.key}.count`}
            className={clsx(
              'inline-flex shrink-0 items-center justify-center rounded-full bg-primary text-small font-semibold text-white',
              // Over an icon it is smaller and stays in its own row, so it covers neither this icon
              // nor the one above.
              collapsed
                ? 'absolute top-0 right-0.5 h-4 min-w-4 px-1 leading-none'
                : 'h-5 min-w-5 px-1.5',
            )}
          >
            {item.count > 99 ? '99+' : String(item.count)}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

export interface SidebarToggleLabels {
  readonly collapse: string;
  readonly expand: string;
}

/** Folds the sidebar to icons and back (Ctrl+B), wherever the app places it. */
export function SidebarToggle({
  collapsed,
  onToggle,
  labels,
  tooltipSide,
  tone,
}: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly labels: SidebarToggleLabels;
  readonly tooltipSide: 'right' | 'bottom';
  readonly tone?: 'plain' | 'inverse' | undefined;
}): React.JSX.Element {
  return (
    <IconButton
      icon={collapsed ? PanelLeftOpen : PanelLeftClose}
      label={collapsed ? labels.expand : labels.collapse}
      shortcut="Ctrl+B"
      tooltipSide={tooltipSide}
      tone={tone ?? 'plain'}
      size="sm"
      aria-expanded={!collapsed}
      onClick={onToggle}
      data-testid="nav.toggle"
    />
  );
}

/**
 * One step of the way to a page, from its place down: a link back to that level, or only its name
 * when that level is no page of its own (Barang, over its sections).
 */
export interface Crumb {
  readonly key: string;
  readonly label: string;
  readonly onSelect?: (() => void) | undefined;
}

/**
 * The top of a page: the way to it, its title, then the page's own controls, then its main action
 * on the right.
 *
 * - `trail` names the levels above this page, from its place down ("Barang › Belanja"); each is a
 *   link back to it. A place's own top page has none.
 * - `onBack` puts a back arrow first and takes the mouse's back button and Alt+Left too, so going
 *   back works the same from any page below a place. Unsaved work is the page's to ask about.
 */
export function PageHeader({
  title,
  trail,
  trailLabel,
  onBack,
  backLabel,
  leading,
  children,
  actions,
}: {
  readonly title: string;
  readonly trail?: readonly Crumb[] | undefined;
  /** Names the trail for screen readers ("Lokasi halaman"); required with `trail`. */
  readonly trailLabel?: string | undefined;
  readonly onBack?: (() => void) | undefined;
  /** Required with `onBack`: read aloud and shown as the arrow's tooltip. */
  readonly backLabel?: string | undefined;
  readonly leading?: ReactNode;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}): React.JSX.Element {
  useBackGesture(onBack);
  return (
    // One line when it fits; in a narrow window (a browser zoomed in) the page's own controls and
    // its actions wrap under the title instead of covering it.
    <header className="page-header flex min-h-16 shrink-0 flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
      {/* As tall as the controls beside it, so the title keeps its height when they wrap under it. */}
      <div className="flex min-h-10 min-w-0 shrink-0 items-center gap-2">
        {onBack === undefined ? null : (
          <IconButton
            icon={ArrowLeft}
            label={backLabel ?? ''}
            shortcut="Alt+←"
            tooltipSide="bottom"
            className="-ml-2"
            onClick={onBack}
            data-testid="page.back"
          />
        )}
        {leading}
        {trail === undefined || trail.length === 0 ? null : (
          <nav aria-label={trailLabel} className="flex min-w-0 items-center gap-1">
            <ol className="flex min-w-0 items-center gap-1">
              {trail.map((crumb) => (
                <li key={crumb.key} className="flex items-center gap-1">
                  {crumb.onSelect === undefined ? (
                    <span
                      data-testid={`page.crumb.${crumb.key}`}
                      className="whitespace-nowrap text-heading font-semibold text-text-muted"
                    >
                      {crumb.label}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={crumb.onSelect}
                      data-testid={`page.crumb.${crumb.key}`}
                      className="cursor-pointer whitespace-nowrap rounded-sm text-heading font-semibold text-text-muted hover:text-text hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      {crumb.label}
                    </button>
                  )}
                  <ChevronRight size={18} aria-hidden className="shrink-0 text-text-muted" />
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="whitespace-nowrap text-title font-bold text-text" aria-current="page">
          {title}
        </h1>
      </div>
      {/* Never narrower than what it holds, or that would lie under the actions. */}
      {children === undefined ? null : (
        <div data-page-tools="" className="flex min-w-min flex-1 basis-60 items-center">
          {children}
        </div>
      )}
      {actions === undefined ? null : (
        <div
          data-page-tools=""
          className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-3 text-button-end"
        >
          {actions}
        </div>
      )}
    </header>
  );
}

/**
 * The mouse's back button and Alt+Left run `onBack`, as in a browser, while a page that offers back
 * is showing. A dialog open over the page keeps them (it has its own way out).
 */
export function useBackGesture(onBack: (() => void) | undefined): void {
  useEffect(() => {
    if (onBack === undefined) return;
    const overDialog = (): boolean => document.querySelector('[role="dialog"]') !== null;
    const onKey = (event: KeyboardEvent): void => {
      if (event.altKey && event.key === 'ArrowLeft' && !overDialog()) {
        event.preventDefault();
        onBack();
      }
    };
    // Button 3 is the mouse's back button; stop the browser's own history step as well.
    const onMouse = (event: globalThis.MouseEvent): void => {
      if (event.button !== 3) return;
      event.preventDefault();
      if (event.type === 'mouseup' && !overDialog()) onBack();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouse);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouse);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [onBack]);
}
