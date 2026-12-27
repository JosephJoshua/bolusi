/**
 * Icon — the ONLY sanctioned path to `@expo/vector-icons` (design-system §7).
 *
 * Screens name a SEMANTIC role (`pending`, `rejected`, `back`), never a glyph. Two reasons this
 * indirection is load-bearing rather than ceremony:
 *   1. §1.1 fixes semantic meaning ("primary = act, danger = destructive/failed"). A glyph name at
 *      a call site lets a screen quietly pick an alarming icon for a calm state — the exact
 *      mistake §4.3 ("pending is a chip, not a warning") is written to prevent.
 *   2. It keeps the icon set closed and auditable: adding a role is a visible diff here, and
 *      direct glyph imports in screens fail review (§7).
 *
 * Every glyph below was verified to exist in the `@expo/vector-icons` 15.1.1
 * MaterialCommunityIcons glyphmap; a typo would otherwise render an invisible tofu box.
 */
import MaterialCommunityIconsModule from '@expo/vector-icons/MaterialCommunityIcons.js';
import type { ColorValue } from 'react-native';

import { ICON_GLYPHS, type IconName } from '../icon-glyphs.js';

export { ICON_GLYPHS, type IconName };

/**
 * Interop normalisation, and why it is not paranoia:
 *
 * `@expo/vector-icons` ships bundler-only ESM inside `.js` files while declaring no
 * `"type": "module"` and no `exports` map. tsc (NodeNext) therefore models this subpath as CJS and
 * types the default import as the module NAMESPACE, whereas Metro — the only bundler this
 * Hermes-only package ever runs through — unwraps it to the component. Normalising once here keeps
 * both the compiler and the device correct.
 *
 * The single-family subpath is deliberate. The barrel (`@expo/vector-icons`) resolves to
 * `IconsLazy.js`, whose "lazy" applies only to its property getters: it eagerly `require`s all 19
 * families at module scope, pulling ~1.6 MB of glyphmaps into the bundle versus 216 KB for
 * MaterialCommunityIcons alone (measured against 15.1.1). §0's dependency-weight constraint does
 * not carry 1.4 MB for one icon set.
 */
const MaterialCommunityIcons = ('default' in MaterialCommunityIconsModule
  ? MaterialCommunityIconsModule.default
  : MaterialCommunityIconsModule) as unknown as (props: {
  name: (typeof ICON_GLYPHS)[IconName];
  size: number;
  color: ColorValue;
  testID?: string | undefined;
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: 'no';
}) => React.JSX.Element;

export interface IconProps {
  readonly name: IconName;
  readonly size: number;
  readonly color: ColorValue;
  readonly testID?: string | undefined;
}

/**
 * Icons are decorative here: they always accompany a text sibling (§6.3 forbids color-only — and
 * icon-only — signalling), so they are hidden from the screen reader to avoid double-announcing
 * what the adjacent label already says.
 */
export function Icon({ name, size, color, testID }: IconProps): React.JSX.Element {
  return (
    <MaterialCommunityIcons
      testID={testID}
      name={ICON_GLYPHS[name]}
      size={size}
      color={color}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
