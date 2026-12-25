// Over a page another one opened (a record from Perlu dicek, a screen from an answer of Tanya AI): the
// way back there, for whoever has not kept the steps in mind.
import { useBackGesture } from '@bolusi/ui-web';
import { ArrowLeft } from 'lucide-react';

export function BackBar({
  label,
  onBack,
  testId,
}: {
  readonly label: string;
  readonly onBack: () => void;
  readonly testId: string;
}): React.JSX.Element {
  useBackGesture(onBack);
  return (
    <button
      type="button"
      onClick={onBack}
      className="flex w-full items-center gap-2 bg-info-bg px-4 py-2 text-left text-body font-medium text-info hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      data-testid={testId}
    >
      <ArrowLeft size={16} className="shrink-0" aria-hidden />
      {label}
    </button>
  );
}
