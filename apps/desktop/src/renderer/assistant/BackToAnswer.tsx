// Over a page an answer of Tanya AI opened: the way back to its steps, for whoever has not kept them
// all in mind (docs/ai.md, "Help with Bolusi").
import { t } from '@bolusi/i18n';
import { ArrowLeft } from 'lucide-react';

export function BackToAnswer({ onBack }: { readonly onBack: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onBack}
      className="flex w-full items-center gap-2 bg-info-bg px-4 py-2 text-left text-body font-medium text-info hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      data-testid="desktop.assistant.backTo"
    >
      <ArrowLeft size={16} className="shrink-0" aria-hidden />
      {t('auth.assistant.backTo')}
    </button>
  );
}
