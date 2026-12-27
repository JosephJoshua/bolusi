// What the build needs to draw the phone app's screens (apps/mobile) in a browser: React Native's
// own web port in place of react-native, and small stand-ins for the few native packages they use.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ICON_GLYPHS } from '@bolusi/ui/icon-glyphs';
import subsetFont from 'subset-font';
import type { Alias, Plugin } from 'vite';

const { resolve } = createRequire(import.meta.url);
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export const PHONE_ALIASES: readonly Alias[] = [
  { find: '@mobile', replacement: here('../mobile') },
  { find: /^react-native$/, replacement: dirname(resolve('react-native-web/package.json')) },
  {
    find: '@expo/vector-icons/MaterialCommunityIcons.js',
    replacement: here('src/phone/shims/icons.tsx'),
  },
  { find: 'expo-image', replacement: here('src/phone/shims/image.tsx') },
  { find: 'expo-status-bar', replacement: here('src/phone/shims/status-bar.ts') },
];

/** A package's browser file before its native one, as React Native's own bundler picks them. */
export const PHONE_EXTENSIONS: readonly string[] = [
  '.web.js',
  '.web.ts',
  '.web.tsx',
  '.mjs',
  '.js',
  '.ts',
  '.tsx',
  '.json',
];

const ICONS = 'virtual:phone-icons';
const ICON_FONT = 'phone-icons.woff2';

/**
 * The icons the phone's screens use, and only those: the whole font is 1.3 MB, which a phone on a
 * poor connection would wait for. `ICON_GLYPHS` is the closed list of them.
 */
export function phoneIcons(): Plugin {
  const vendor = '@expo/vector-icons/build/vendor/react-native-vector-icons';
  const codes = JSON.parse(
    readFileSync(resolve(`${vendor}/glyphmaps/MaterialCommunityIcons.json`), 'utf8'),
  ) as Record<string, number>;
  const used = Object.fromEntries(
    Object.values(ICON_GLYPHS).map((name) => {
      const code = codes[name];
      if (code === undefined) throw new Error(`the icon font has no "${name}"`);
      return [name, String.fromCodePoint(code)] as const;
    }),
  );
  const font = (): Promise<Buffer> =>
    subsetFont(
      readFileSync(resolve(`${vendor}/Fonts/MaterialCommunityIcons.ttf`)),
      Object.values(used).join(''),
      { targetFormat: 'woff2' },
    );
  let building = false;
  return {
    name: 'bolusi-phone-icons',
    configResolved(config) {
      building = config.command === 'build';
    },
    resolveId: (id) => (id === ICONS ? `\0${ICONS}` : null),
    async load(id) {
      if (id !== `\0${ICONS}`) return null;
      const source = await font();
      const url = building
        ? `import.meta.ROLLUP_FILE_URL_${this.emitFile({ type: 'asset', name: ICON_FONT, source })}`
        : JSON.stringify(`data:font/woff2;base64,${source.toString('base64')}`);
      return `export const glyphs = ${JSON.stringify(used)};\nexport const fontUrl = ${url};`;
    },
  };
}
