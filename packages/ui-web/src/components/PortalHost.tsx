// Where the overlays of one part of the app are put: its dialogs, menus and tooltips. They are drawn
// straight under the page's body, out of the part that opened them, so hiding that part (the counter
// behind the idle lock) hides its overlays only when they share a host.
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

const HostContext = createContext<HTMLElement | undefined>(undefined);

/** The element an overlay's portal goes in; undefined is the page's body. */
export function usePortalHost(): HTMLElement | undefined {
  return useContext(HostContext);
}

export function PortalHost({
  hidden,
  children,
}: {
  /** Takes every overlay of `children` off the screen, those they open meanwhile included. */
  readonly hidden: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    document.body.append(host);
    return () => host.remove();
  }, [host]);
  useLayoutEffect(() => {
    host.style.display = hidden ? 'none' : '';
  }, [host, hidden]);
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}
host.hidden = hidden;
