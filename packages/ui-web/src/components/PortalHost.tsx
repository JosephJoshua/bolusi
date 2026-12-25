// Where the overlays of one part of the app are put: its dialogs, menus and tooltips. They are drawn
// straight under the page's body, out of the part that opened them, so hiding that part (the counter
// behind the idle lock) hides its overlays only when they share a host.
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';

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
    host.hidden = hidden;
  }, [host, hidden]);
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

/**
 * What the idle lock must not leave behind it (a PIN or a password being typed, own pay being
 * read): it starts over, empty, as the page around it is hidden.
 */
export function ForgottenWhenHidden({
  children,
}: {
  readonly children: ReactNode;
}): React.JSX.Element {
  const [times, setTimes] = useState(0);
  useEffect(() => () => setTimes((n) => n + 1), []);
  return <Fragment key={times}>{children}</Fragment>;
}
