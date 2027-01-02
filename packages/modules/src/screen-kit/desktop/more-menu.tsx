import { t } from '@bolusi/i18n';
import { Button, Menu, type MenuItem } from '@bolusi/ui-web';
import { Ellipsis, type LucideIcon } from 'lucide-react';

/** A move behind "Lainnya": each is told by its icon as well as its words. */
export interface MoreItem extends MenuItem {
  readonly icon: LucideIcon;
}

/** The final, red moves stand last, under a line of their own, in every "Lainnya". */
function redLast(items: readonly MoreItem[]): readonly MenuItem[] {
  const plain = items.filter((item) => item.tone !== 'danger');
  const red = items.filter((item) => item.tone === 'danger');
  return [
    ...plain,
    ...red.map((item, at) => (at === 0 && plain.length > 0 ? { ...item, separated: true } : item)),
  ];
}

/** The rarer moves of a page or of the record open beside its list, behind "Lainnya". */
export function MoreMenu({
  items,
  size,
  disabled = false,
  testId,
}: {
  readonly items: readonly MoreItem[];
  /** Small beside an open record's close button, a field's height beside a search. */
  readonly size?: 'sm' | 'field';
  readonly disabled?: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <Menu
      trigger={
        <Button
          size={size}
          icon={Ellipsis}
          label={t('core.action.more')}
          disabled={disabled}
          data-testid={testId}
        />
      }
      items={redLast(items)}
    />
  );
}
