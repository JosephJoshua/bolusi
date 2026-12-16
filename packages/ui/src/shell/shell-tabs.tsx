/**
 * The app's place tabs, handed from the app shell to the screen that shows them.
 *
 * The tab bar belongs inside the screen's `AppShell`, not under it: there it shares one bottom
 * dock with the screen's action, and a sheet or confirm in the shell's overlay covers it like the
 * rest of the screen. The app decides WHEN tabs show (only on a place's top level); the shell only
 * draws what it is given. One shell draws them: the shell that takes them hands nothing further down.
 */
import { createContext, useContext, useEffect, type ReactNode } from 'react';

const ShellTabsContext = createContext<ReactNode>(null);

/** Puts `tabs` (a `<TabBar />`, or null for none) at the bottom of the screen inside. */
export function ShellTabsProvider({
  tabs,
  children,
}: {
  readonly tabs: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <ShellTabsContext.Provider value={tabs}>{children}</ShellTabsContext.Provider>;
}

export function useShellTabs(): ReactNode {
  return useContext(ShellTabsContext);
}

const ShellToastContext = createContext<ReactNode>(null);

/**
 * Puts `toast` (a short-lived note with one action, such as Batalkan) in the bottom dock of the
 * screen inside, above its action, where it covers nothing. Like the tabs, one shell draws it.
 */
export function ShellToastProvider({
  toast,
  children,
}: {
  readonly toast: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <ShellToastContext.Provider value={toast}>{children}</ShellToastContext.Provider>;
}

export function useShellToast(): ReactNode {
  return useContext(ShellToastContext);
}

export interface OverlayToast {
  readonly toast: ReactNode;
  /** Called by a sheet while it is open: the dock stops drawing the toast until the returned undo. */
  readonly take: () => () => void;
}

const OverlayToastContext = createContext<OverlayToast | null>(null);

/**
 * Hands the shell's toast to a sheet in its `overlay` slot: the sheet covers the dock, so it shows
 * the toast itself, above its own action, where Batalkan can still be reached.
 */
export function OverlayToastProvider({
  value,
  children,
}: {
  readonly value: OverlayToast;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <OverlayToastContext.Provider value={value}>{children}</OverlayToastContext.Provider>;
}

/** The toast for the sheet calling it to draw; null outside a shell's overlay or with none showing. */
export function useOverlayToast(): ReactNode {
  const held = useContext(OverlayToastContext);
  const take = held?.take;
  useEffect(() => take?.(), [take]);
  return held?.toast ?? null;
}

const ShellSearchContext = createContext<ReactNode>(null);

/**
 * Puts `search` (the app's search button) in the header of the place screens inside, after the
 * sync chip. Only a place's top level shows it: a record or step keeps its title's room.
 */
export function ShellSearchProvider({
  search,
  children,
}: {
  readonly search: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <ShellSearchContext.Provider value={search}>{children}</ShellSearchContext.Provider>;
}

export function useShellSearch(): ReactNode {
  return useContext(ShellSearchContext);
}

const ShellBannerContext = createContext<ReactNode>(undefined);

/**
 * Puts a lasting `banner` (such as another store being open) on every screen inside that raises
 * none of its own: a screen's own banner is the one shown (§3.6, exactly one).
 */
export function ShellBannerProvider({
  banner,
  children,
}: {
  readonly banner: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <ShellBannerContext.Provider value={banner}>{children}</ShellBannerContext.Provider>;
}

export function useShellBanner(): ReactNode {
  return useContext(ShellBannerContext);
}
