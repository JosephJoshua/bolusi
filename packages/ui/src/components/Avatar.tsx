/**
 * Avatar (design-system §3.12, §8.2) — identity, recognised rather than read.
 *
 * PRD-011 §6.1 is the brief: these users identify themselves by FACE far faster than by reading a
 * name, and "a wall of names in an unfamiliar script — for an employee whose literacy may be
 * limited — is a barrier where a face is not." So identity is a visual object here, not a text
 * label with a decorative disc next to it.
 *
 * A person may set a photo of their own (`person-photo.tsx`). Most never do, and with no connection
 * one may not be here, so the initials are designed to be good, not to apologise for a missing photo:
 *
 *   - EVERY USER GETS A STABLE, DISTINCT HUE, derived deterministically from their `userId`. That
 *     turns a name into a two-channel object — colour + letterform — which is recognisable in
 *     peripheral vision, at arm's length, without reading. On a shared counter device the whole job
 *     is "is that me?" answered in under a second (NFR-1003 budget: whole switch ≤ 5 s).
 *   - The hue is derived from the ID, not the name: it must not change when someone is renamed, and
 *     two people with the same initials must still differ.
 *   - Initials are TEXT, so colour is never the only signal (§6.3). The hue is an accelerator, not
 *     the information.
 *   - Every identity hue is contrast-validated against `onIdentity` in `tokens.ts`, so no user can
 *     be dealt an unreadable disc.
 *
 * A photo fills this exact geometry with zero layout change (§8.2), which is why `size` is a
 * token-backed diameter rather than something callers invent.
 */
import { Text } from '../text.js';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { usePersonPhoto } from '../person-photo.js';
import { color, identityColor, radius, size, type } from '../tokens.js';

export type AvatarSize = 'row' | 'header' | 'hero' | 'switcher';

export interface AvatarProps {
  /** Stable user id — the hue seed. NOT the name: renaming must not repaint a person. */
  readonly userId: string;
  /**
   * Caller-computed initials, 1–2 characters. Name→initials is locale-sensitive and Indonesian
   * mononyms are common ("Yosia"), so the design system does not guess at it.
   */
  readonly initials: string;
  readonly size?: AvatarSize | undefined;
  readonly testID?: string | undefined;
}

const DIAMETER: Record<AvatarSize, number> = {
  /** §3.4 ListRow leading slot. */
  row: size.avatarRow,
  /** §8.1 header. */
  header: size.avatar,
  /** The person a PIN screen or staff page is about. */
  hero: size.avatarHero,
  /** §8.2 User Switcher grid — big enough to be a face, not a bullet point. */
  switcher: size.avatarSwitcher,
};

const TYPE: Record<AvatarSize, object> = {
  row: type.bodySm,
  header: { ...type.bodySm, fontWeight: '600' },
  hero: type.title,
  switcher: type.display,
};

export { identityColor };

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
  initials: { color: color.onIdentity },
  // Over the initials, which stay there for a screen reader and until the photo is drawn.
  photo: { position: 'absolute', top: 0, left: 0 },
});

export function Avatar({
  userId,
  initials,
  size: avatarSize = 'header',
  testID = 'ui.avatar',
}: AvatarProps): React.JSX.Element {
  const diameter = DIAMETER[avatarSize];
  const uri = usePersonPhoto(userId);
  const [broken, setBroken] = useState<string | null>(null);

  return (
    <View
      testID={testID}
      style={[
        styles.base,
        { width: diameter, height: diameter, backgroundColor: identityColor(userId) },
      ]}
    >
      <Text
        testID={`${testID}.initials`}
        // Never scale the initials down to fit: 2 characters always fit, and a shrinking letterform
        // would break the recognise-don't-read contract above.
        allowFontScaling={false}
        style={[TYPE[avatarSize], styles.initials]}
      >
        {initials}
      </Text>
      {uri === null || uri === broken ? null : (
        <Image
          testID={`${testID}.photo`}
          source={{ uri }}
          // The name beside it says who this is.
          accessibilityElementsHidden
          importantForAccessibility="no"
          onError={() => setBroken(uri)}
          style={[styles.photo, { width: diameter, height: diameter, borderRadius: radius.full }]}
        />
      )}
    </View>
  );
}
