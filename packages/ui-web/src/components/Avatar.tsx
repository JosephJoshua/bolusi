import { usePersonPhoto } from '@bolusi/ui/person-photo';
import { identityColor } from '@bolusi/ui/tokens';
import { clsx } from 'clsx';
import { useState } from 'react';

function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words;
  return letters.map((word) => word[0]!.toUpperCase()).join('');
}

/**
 * A person as the photo they set, or their initials on their own colour, the same colour on every
 * device.
 */
export function Avatar({
  userId,
  name,
  size = 32,
  className,
}: {
  readonly userId: string;
  readonly name: string;
  readonly size?: 28 | 32 | 40 | 56 | 96;
  readonly className?: string;
}): React.JSX.Element {
  const uri = usePersonPhoto(userId);
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span
      aria-hidden
      style={{ backgroundColor: identityColor(userId), width: size, height: size }}
      className={clsx(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white',
        size >= 56 ? 'text-title' : size === 40 ? 'text-body' : 'text-small',
        className,
      )}
    >
      {initials(name)}
      {uri === null || uri === broken ? null : (
        <img
          src={uri}
          alt=""
          draggable={false}
          onError={() => setBroken(uri)}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  );
}
