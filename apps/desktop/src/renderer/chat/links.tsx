// Web addresses and phone numbers in a message on the PC: an address opens in the browser, a number
// asks what to do with it.
import type { ChatBodyPart } from '@bolusi/device/models/chat/mentions';
import { formatPhone, t } from '@bolusi/i18n';
import { openLink, whatsAppUrl } from '@bolusi/modules/repair/desktop';
import { Menu } from '@bolusi/ui-web';
import { Copy, MessageCircle } from 'lucide-react';

// Its press area is taller than its words without moving the lines around it.
const LINK =
  'cursor-pointer rounded-xs py-1 text-left text-primary underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-primary';

export function MessageLink({
  part,
  copy,
  testId,
}: {
  readonly part: ChatBodyPart;
  readonly copy: (text: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const { link } = part;
  if (link === undefined) return <>{part.text}</>;
  if (link.kind === 'web') {
    return (
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          openLink(link.url);
        }}
        className={`${LINK} break-words`}
        data-testid={testId}
      >
        {part.text}
      </a>
    );
  }
  const local = `0${link.number.slice(2)}`;
  return (
    <Menu
      align="start"
      header={<span className="text-body font-semibold text-text">{formatPhone(local)}</span>}
      trigger={
        <button type="button" className={`${LINK} whitespace-nowrap`} data-testid={testId}>
          {part.text}
        </button>
      }
      items={[
        {
          key: 'whatsapp',
          label: t('auth.chat.link.whatsApp'),
          icon: MessageCircle,
          onSelect: () => openLink(whatsAppUrl(link.number, '')),
        },
        {
          key: 'copy',
          label: t('auth.chat.link.copyNumber'),
          icon: Copy,
          onSelect: () => copy(local),
        },
      ]}
    />
  );
}
