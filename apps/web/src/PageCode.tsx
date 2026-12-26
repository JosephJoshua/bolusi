// A customer page whose own code loads when its link is opened: grey blocks while it loads, and when
// it cannot, or is slow, the reason with a button to try again rather than a white page.
import { tn } from '@bolusi/modules/repair/customer-page';
import { Button, Skeleton } from '@bolusi/ui-web';
import { WifiOff } from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';

import { ANSWER_LIMIT_MS } from './in-time.js';
import { Column, Missing } from './page-parts.js';

export function PageCode({
  load,
  code,
  onRetry = () => window.location.reload(),
}: {
  /** Brings the page; the same function on every render. */
  readonly load: () => Promise<ComponentType<{ readonly code: string }>>;
  readonly code: string;
  /** Opens the page anew, which asks for its files again; tests catch it. */
  readonly onRetry?: () => void;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState<{
    readonly Page: ComponentType<{ readonly code: string }>;
  } | null>(null);
  const [late, setLate] = useState(false);
  useEffect(() => {
    let open = true;
    const giveUp = (): void => {
      if (open) setLate(true);
    };
    const timer = setTimeout(giveUp, ANSWER_LIMIT_MS);
    load().then((Page) => {
      // A slow line may still bring it after the button is up: it opens then.
      if (open) setLoaded({ Page });
    }, giveUp);
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [load]);

  if (loaded !== null) return <loaded.Page code={code} />;
  if (!late) {
    return (
      <Column>
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-40 w-full" />
      </Column>
    );
  }
  return (
    <Missing
      icon={WifiOff}
      title={tn('repair.customerPage.error.title')}
      hint={tn('repair.customerPage.error.hint')}
      action={
        <Button
          variant="primary"
          size="lg"
          label={tn('repair.customerPage.error.retry')}
          onClick={onRetry}
        />
      }
    />
  );
}
