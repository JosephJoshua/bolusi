// What the chat's page and its dialogs both draw.
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import { Avatar } from '@bolusi/ui-web';
import { Store, Users } from 'lucide-react';

/** A conversation's picture: the person's letters, or a mark for a store or a group. */
export function ChatFaceMark({
  face,
  name,
  size = 40,
}: {
  readonly face: ChatFace;
  readonly name: string;
  readonly size?: 32 | 40;
}): React.JSX.Element {
  if (face.kind === 'person') return <Avatar userId={face.id} name={name} size={size} />;
  const Mark = face.kind === 'store' ? Store : Users;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-info-bg text-primary"
    >
      <Mark size={size === 40 ? 20 : 16} />
    </span>
  );
}
