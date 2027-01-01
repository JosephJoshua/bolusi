import type { ReactNode } from 'react';

/**
 * The steps of a record open beside its list, in one row under its name: the filled one first, the
 * others after it, each as wide as its words. `browser-window.spec.ts` refuses a filled button
 * anywhere else in a pane.
 */
export function PaneActions({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <div data-pane-actions="" className="flex flex-wrap items-center gap-2 empty:hidden">
      {children}
    </div>
  );
}
