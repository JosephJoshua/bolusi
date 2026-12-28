/**
 * The way to what still blocks a step's main button. The line over the button says what is missing
 * ("Pilih metode pembayaran."), which on a long page is often out of sight. `AskedPart` stands round
 * the part that line is about; while it is asked for, pressing the line, or the button that waits,
 * scrolls there and rings it for a moment.
 */
import { AskRing, useRevealBox } from '@bolusi/ui';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { View } from 'react-native';

interface AskedPartsValue {
  /** Shows the first part asked for; null while none is. */
  readonly show: (() => void) | null;
  readonly add: (show: () => void) => () => void;
}

const Context = createContext<AskedPartsValue | null>(null);

/** Around a step: its parts and its bottom button. */
export function AskedParts({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const [parts, setParts] = useState<readonly (() => void)[]>([]);
  const add = useCallback((show: () => void) => {
    setParts((all) => [...all, show]);
    return () => setParts((all) => all.filter((one) => one !== show));
  }, []);
  const show = parts[0] ?? null;
  const value = useMemo(() => ({ show, add }), [show, add]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Takes the person to the part asked for; null when the step marks none. */
export function useShowAsked(): (() => void) | null {
  return useContext(Context)?.show ?? null;
}

export function AskedPart({
  asked,
  section = false,
  children,
}: {
  /** The line over the main button is about this part now. */
  readonly asked: boolean;
  /** It holds a `Section` that is not `first`: the ring starts at its title, not at the gap above it. */
  readonly section?: boolean | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  const add = useContext(Context)?.add;
  const reveal = useRevealBox();
  const ref = useRef<View | null>(null);
  const [rung, setRung] = useState(0);
  useEffect(() => {
    if (!asked || add === undefined) return undefined;
    return add(() => {
      if (ref.current !== null) reveal(ref.current);
      setRung((n) => n + 1);
    });
  }, [asked, add, reveal]);
  return (
    <View ref={ref} collapsable={false}>
      {children}
      {asked && rung > 0 ? <AskRing key={rung} section={section} /> : null}
    </View>
  );
}
